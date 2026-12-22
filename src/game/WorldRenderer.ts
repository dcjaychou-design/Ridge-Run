import type { ChaseState } from "../chase";
import { GHOST_RADAR_RANGE, START_X, VEHICLES } from "../constants";
import { biomePaletteAt, stageInfoAt } from "../physics/biomes";
import type { RunMutators } from "../physics/mutators";
import { AtmosphereRenderer } from "../render/AtmosphereRenderer";
import { HomeShowcase } from "../render/HomeShowcase";
import { ItemRenderer } from "../render/ItemRenderer";
import { JumpFxRenderer } from "../render/JumpFxRenderer";
import { MountainRenderer } from "../render/MountainRenderer";
import type { PropState } from "../physics/trackProps";
import { drawCavern, drawTrackProps } from "../render/PropRenderer";
import { ParticleSystem } from "../render/ParticleSystem";
import type { RenderQualityProfile } from "../render/RenderQuality";
import { SkyRenderer } from "../render/SkyRenderer";
import { StormRenderer } from "../render/StormRenderer";
import { TerrainRenderer } from "../render/TerrainRenderer";
import { TrackRenderer } from "../render/TrackRenderer";
import { VehicleRenderer, type GhostScreenPos, type VehicleVisual } from "../render/VehicleRenderer";
import type {
  CarState,
  GameState,
  Item,
  JumpState,
  RenderContext,
  VehicleConfig,
  ViewState,
} from "../types";
import type { ActiveGhostEntry } from "./RunState";
import { isSprintRecord } from "../workshop";

/** Never darken cached biome palettes in place: the next run may use the same map. */
export function runPaletteAt(distance: number, polarNight = false) {
  const palette = biomePaletteAt(distance);
  return polarNight ? { ...palette, nightFactor: 1 } : palette;
}

export interface WorldRenderParams {
  ctx: CanvasRenderingContext2D;
  dpr: number;
  width: number;
  height: number;
  time: number;
  state: GameState;
  view: ViewState;
  sceneryDistance: number;
  distance: number;
  freshRoute: boolean;
  mapSheet: boolean;
  quality: RenderQualityProfile;
  vehicle: VehicleConfig;
  visual: VehicleVisual;
  renderCar: CarState;
  items: Item[];
  props: PropState;
  runTime: number;
  sprintDistance: number;
  activeGhosts: readonly ActiveGhostEntry[];
  jump: JumpState;
  chase?: ChaseState;
  mutators?: Readonly<RunMutators>;
  reducedMotion: boolean;
  nitroActive: boolean;
}

/**
 * Owns all procedural Canvas 2D layer renderers and composes one frame in
 * back-to-front order (sky, mountains, terrain, hazards, markers, sprint arch,
 * pickups, multi-ghost pack, vehicle, particles, weather, radar, film grain).
 */
export class WorldRenderer {
  private readonly sky = new SkyRenderer();
  private readonly mountains = new MountainRenderer();
  private readonly terrain = new TerrainRenderer();
  private readonly itemRenderer = new ItemRenderer();
  private readonly vehicleRenderer = new VehicleRenderer();
  private readonly jumpFx = new JumpFxRenderer();
  private readonly atmosphere = new AtmosphereRenderer();
  private readonly storm = new StormRenderer();
  readonly showcase = new HomeShowcase();
  readonly track = new TrackRenderer();
  readonly particles = new ParticleSystem();

  init(ctx: CanvasRenderingContext2D): void {
    this.atmosphere.init(ctx);
  }

  drawItemKey(canvas: HTMLCanvasElement): void {
    this.itemRenderer.drawKey(canvas);
  }

  clearTransient(): void {
    this.particles.clear();
    this.track.clear();
  }

  render(params: WorldRenderParams): void {
    const {
      ctx,
      dpr,
      width,
      height,
      time,
      state,
      view,
      sceneryDistance,
      distance,
      freshRoute,
      quality,
      vehicle,
      renderCar,
      items,
      sprintDistance,
      activeGhosts,
      jump,
      reducedMotion,
      nitroActive,
    } = params;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";

    const stage = stageInfoAt(sceneryDistance);
    const polarNight = state !== "intro" && params.mutators?.polarNight;
    const palette = runPaletteAt(sceneryDistance, polarNight);
    const baseContext: RenderContext = {
      ctx,
      width,
      height,
      view,
      time,
      stage,
      palette,
      still: freshRoute,
      mapSheet: params.mapSheet,
      quality,
    };
    const rc =
      state === "intro"
        ? this.showcase.compose(baseContext, vehicle)
        : baseContext;
    const displayedCar = state === "intro" ? this.showcase.car : renderCar;

    this.sky.draw(rc);
    this.mountains.draw(rc, rc.view.x, () => this.atmosphere.drawPass(rc));
    if (stage.id === "cavern") drawCavern(rc);
    this.terrain.draw(rc);
    this.track.draw(rc);
    this.terrain.drawVents(rc);
    if (polarNight) {
      // Tint the landscape before drawing illuminated markers and headlight beams.
      ctx.save();
      ctx.fillStyle = "rgba(5, 12, 40, 0.64)";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    if (state !== "intro") {
      drawTrackProps(rc, params.props, params.runTime, reducedMotion);
      this.terrain.drawMarkers(rc);
      if (sprintDistance > 0) {
        this.terrain.drawSprintFinish(rc, sprintDistance);
      }
      this.itemRenderer.draw(rc, items);
    }

    let radarTarget: {
      screen: GhostScreenPos;
      entry: ActiveGhostEntry;
    } | null = null;
    if (state !== "intro" && activeGhosts.length > 0) {
      for (const entry of activeGhosts) {
        const sprintMs =
          isSprintRecord(entry.record) && entry.record.duration
            ? Math.round(entry.record.duration * 1000)
            : undefined;
        this.vehicleRenderer.drawGhostMarker(
          rc,
          START_X + entry.record.distance,
          entry.kind,
          entry.record.distance,
          entry.color,
          entry.tag,
          sprintMs,
        );
        if (entry.playback && entry.pose) {
          const screen = this.vehicleRenderer.drawGhost(
            rc,
            VEHICLES[entry.record.vehicleId],
            entry.pose,
            entry.record,
            entry.kind,
            distance,
            entry.color,
            entry.tag,
            // Only fair races have a known shared build. RR2 poses do not
            // encode a rival's garage or the player's live wing position.
            entry.record.mode === "standard" || entry.record.mode === "chase" ? undefined : {
              upgrades: params.visual.upgrades, parts: params.visual.parts,
            },
          );
          if (
            screen.offscreen &&
            Math.abs(entry.delta) <= GHOST_RADAR_RANGE &&
            (!radarTarget ||
              Math.abs(entry.delta) < Math.abs(radarTarget.entry.delta))
          ) {
            radarTarget = { screen, entry };
          }
        }
      }
    }

    if (state === "intro" && !reducedMotion) {
      this.particles.drawIdle(rc, displayedCar, vehicle);
    }
    this.particles.draw(rc, false);
    if (state === "playing" || state === "paused") {
      if (!reducedMotion) this.track.drawWake(rc);
      this.jumpFx.drawLandingLine(rc, renderCar, jump, vehicle, params.props.bridges, params.mutators);
      this.jumpFx.drawMagnetAura(rc, renderCar, jump);
    }
    this.vehicleRenderer.draw(rc, displayedCar, vehicle, params.visual);
    this.particles.draw(rc, true);
    this.atmosphere.drawMotes(rc);
    if (state === "playing" && !reducedMotion) {
      this.atmosphere.drawMotion(rc, renderCar.vx, nitroActive);
    }
    if (state === "playing" || state === "paused") {
      if (!reducedMotion) this.jumpFx.drawFlash(rc, renderCar, jump);
      this.jumpFx.drawCallout(rc, renderCar, jump);
    }
    if (state === "playing" && radarTarget) {
      this.jumpFx.drawGhostRadar(
        rc,
        radarTarget.screen.sx,
        radarTarget.screen.sy,
        radarTarget.entry.delta,
        radarTarget.entry.kind,
        radarTarget.entry.color,
        radarTarget.entry.tag,
      );
    }
    if (state !== "intro" && params.chase?.active) {
      this.storm.draw(rc, params.chase, reducedMotion);
    }
    this.atmosphere.drawGrain(rc);
  }
}
