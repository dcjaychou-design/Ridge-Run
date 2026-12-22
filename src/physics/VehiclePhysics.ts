import {
  AIR_CONTROL_FULL_HEIGHT,
  AIR_CONTROL_GAIN,
  AIR_DAMPING,
  BRAKE,
  BUMP_STOP,
  CAGE_MASS_FACTOR,
  CEILING_WARNING_GAP,
  CREST_REBOUND_ACCEL,
  DAMPER,
  DUAL_PEDAL_DAMPING,
  GEOTHERMAL_LAUNCH_SPEED,
  GLIDE_FALL_LIMIT,
  GLIDE_FULL_SPEED,
  GLIDE_MAX_LIFT,
  GLIDE_UPDRAFT_FACTOR,
  GROUND_DAMPING,
  HOP_COOLDOWN,
  HOP_SPEED,
  LOAD_BIAS,
  LOW_GEAR_GAIN,
  LUNAR_ROLL_FACTOR,
  LUNAR_THRUST_ACCEL,
  MAX_SOLVER_SPEED,
  MAX_VERTICAL_SPEED,
  MOTO_WHEELIE_DAMPING,
  MOTO_WHEELIE_DRIVE,
  NITRO_SPEED_MULT,
  NITRO_THRUST,
  REBOUND_DAMPING,
  REVERSE_DRAG,
  REVERSE_ENGAGE_SPEED,
  REVERSE_THRUST,
  SPRING,
  START_X,
  SUSPENSION_TRAVEL,
  TANK_CENTER_RISE,
  TANK_TURN_FACTOR,
  TRAILER_MASS,
  UPDRAFT_LIFT,
  WIND_GROUND_WEIGHT,
  WIND_PITCH_FACTOR,
  WING_DOWNFORCE,
  WING_TURN_FACTOR,
} from "../constants";
import type {
  BodyImpact,
  CarState,
  DriveInput,
  PhysicsEvents,
  PhysicsModifiers,
  VehicleConfig,
  VehicleStats,
  Vec2,
} from "../types";
import { clamp, lerp, smoothstep } from "../utils";
import { GROUND_SURFACE, surfaceAt, updraftAt } from "./biomes";
import {
  beginBridgeStep, bridgeSlope, bridgeY, contactSlope, deckContact, deckVelocity,
  heightBelow, newBridgeState, stepBridge, windAt, type Bridge, type BridgeState,
} from "./crossings";
import { effectiveGravityScale, isWheelie } from "./landing";
import { DEFAULT_MUTATORS } from "./mutators";
import { contactGrip, driveFactor, rollingFactor } from "./parts";
import { ceilingAt, getWorldMap, heightAt, slopeAt } from "./terrain";
import { geothermalLiftAt } from "./trackProps";
import { seatTrailer, stepTrailer, trailerOnDeck } from "./trailer";
import { getLiveTuning } from "./tuning";

const SPRING_FORCE_CAP = 62000;
const BODY_FORCE_CAP = 46000;
/**
 * Off-road tire rolling resistance in m/s^2 (~4.8° equivalent dirt grade),
 * smoothly tapered near standstill so vehicles settle cleanly on gentle spots
 * yet roll freely under gravity on real hills and stop cleanly when dry.
 */
const ROLLING_RESIST_DECEL = 0.85;
/** Gentle velocity-proportional off-throttle drivetrain drag (1/s). */
const COAST_DRAG_RATE = 0.065;
const MAX_ANGULAR_SPEED = 13;
const MIN_X = START_X - 4.5;

function createCarState(config: VehicleConfig): CarState {
  const wheels = config.wheelPositions.length;
  return {
    x: START_X,
    y: 0,
    angle: 0,
    vx: 0,
    vy: 0,
    omega: 0,
    wheelSpin: new Array<number>(wheels).fill(0),
    wheelCompression: new Array<number>(wheels).fill(0),
    contact: new Array<boolean>(wheels).fill(false),
    wheelWorld: Array.from({ length: wheels }, () => ({ x: 0, y: 0 })),
    contactCount: 0,
    maxX: START_X,
    crashed: false,
    crashTimer: 0,
  };
}

/**
 * Multi-wheel rigid-body solver for one car. The body is a single mass with
 * spring/damper suspension at each wheel hub, plus three soft chassis probes
 * that stop the belly punching through crests.
 */
export class VehiclePhysics {
  readonly car: CarState;
  private config: VehicleConfig;
  private bodyGrounded = false;
  private reverseMode = false;
  private brakeWasHeld = false;
  private activeWasHeld = false;
  private ventLaunched = false;
  private carriedThrottle = false;
  private preload = 0;
  private bridges = newBridgeState();

  constructor(config: VehicleConfig) {
    this.config = config;
    this.car = createCarState(config);
    this.resetEquipment();
  }

  get vehicle(): VehicleConfig {
    return this.config;
  }

  get isReversing(): boolean {
    return this.reverseMode;
  }

  setVehicle(config: VehicleConfig): void {
    const wheelCountChanged =
      config.wheelPositions.length !== this.config.wheelPositions.length;
    this.config = config;
    this.resetDynamics();
    this.resetEquipment();
    if (wheelCountChanged) {
      this.car.wheelSpin = new Array<number>(config.wheelPositions.length).fill(0);
      this.car.wheelCompression = new Array<number>(config.wheelPositions.length).fill(0);
      this.car.contact = new Array<boolean>(config.wheelPositions.length).fill(
        false,
      );
      this.car.wheelWorld = Array.from(
        { length: config.wheelPositions.length },
        () => ({ x: 0, y: 0 }),
      );
    }
  }

  /** Park the car on the start line with every wheel resting on the slope. */
  reset(): void {
    this.car.maxX = START_X;
    this.bridges = newBridgeState();
    this.parkAt(START_X);
  }

  /** Fit a fresh rig to the road without the rescue drop (also used by the showcase). */
  parkAt(x: number): void {
    this.placeAt(x, 0);
    this.resetEquipment();
  }

  private resetEquipment(): void {
    this.activeWasHeld = false;
    if (this.config.id === "hopper") this.car.hopCooldown = 0;
    else delete this.car.hopCooldown;
    if (this.config.id === "cargo") this.car.trailer = seatTrailer(this.car, 0);
    else delete this.car.trailer;
  }

  /**
   * Flag a crash decided outside the solver (e.g. the car has settled on its
   * tail or side and can no longer recover). Returns false if already crashed.
   */
  forceCrash(): boolean {
    if (this.car.crashed) return false;
    this.car.crashed = true;
    this.car.crashTimer = 0;
    this.car.omega *= 0.55;
    return true;
  }

  /** Drop the car back onto the ridge (or an intact bridge deck) after a crash / soft-lock. */
  teleportTo(x: number, deck?: Bridge | null): void {
    this.placeAt(x, 0.32, deck);
  }

  /** Fit chassis pitch to the sampled surface under every wheel, then seat it. */
  private placeAt(x: number, lift: number, deck?: Bridge | null): void {
    const car = this.car;
    const config = this.config;
    const wheelCount = config.wheelPositions.length;
    const ly = config.wheelLocalY;
    const span = deck && !this.bridges.broken.has(deck.index) ? deck : null;
    // Seat above the unloaded (or rebounding) plank so a loaded bridge springing
    // back upward cannot catch up to the tires before deckContact arms `above`.
    const sag = span && this.bridges.active === span.index ? Math.min(0, this.bridges.sag) : 0;
    const surfaceY = (wx: number): number =>
      span && wx >= span.start && wx <= span.end ? bridgeY(span, wx, sag) : heightAt(wx);
    const surfaceSlope = (wx: number): number =>
      span && wx >= span.start && wx <= span.end ? bridgeSlope(span, wx, sag) : slopeAt(wx);
    let angle = Math.atan(surfaceSlope(x));

    for (let iter = 0; iter < 3; iter++) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      let sumX = 0;
      let sumY = 0;
      const worldX: number[] = [];
      const groundY: number[] = [];
      for (let i = 0; i < wheelCount; i++) {
        const lx = config.wheelPositions[i]!;
        const wx = x + lx * c - ly * s;
        const gy = surfaceY(wx);
        worldX.push(wx);
        groundY.push(gy);
        sumX += wx;
        sumY += gy;
      }
      const meanX = sumX / wheelCount;
      const meanY = sumY / wheelCount;
      let num = 0;
      let den = 0;
      for (let i = 0; i < wheelCount; i++) {
        const dx = worldX[i]! - meanX;
        num += dx * (groundY[i]! - meanY);
        den += dx * dx;
      }
      angle = Math.atan(den > 1e-9 ? num / den : surfaceSlope(x));
    }

    const c = Math.cos(angle);
    const s = Math.sin(angle);
    // The wheel centre sits r / cos(pitch) above the surface along world Y.
    const radiusOffset = config.wheelRadius / Math.max(0.25, c);
    let desiredYSum = 0;
    for (let i = 0; i < wheelCount; i++) {
      const lx = config.wheelPositions[i]!;
      const wx = x + lx * c - ly * s;
      const gy = surfaceY(wx);
      desiredYSum += gy - radiusOffset - lx * s - ly * c;
    }

    car.x = x;
    car.y = desiredYSum / wheelCount - lift;
    car.angle = angle;
    car.vx = 0;
    car.vy = 0;
    car.omega = 0;
    car.wheelSpin.fill(0);
    car.contact.fill(false);
    car.contactCount = 0;
    car.crashed = false;
    car.crashTimer = 0;
    this.resetDynamics();
    this.updateWheelWorld(false);
    if (car.trailer && lift > 0) {
      car.trailer = seatTrailer(car, lift, surfaceY, surfaceSlope, car.trailer.crates);
    }
  }

  private resetDynamics(): void {
    this.bodyGrounded = false;
    this.reverseMode = false;
    this.brakeWasHeld = false;
    this.ventLaunched = false;
    this.carriedThrottle = false;
    this.preload = 0;
    // Reseating the car invalidates tyre history, not damage to the span.
    this.bridges.wheels = this.bridges.above = this.bridges.load = this.bridges.overload = 0;
    this.car.wheelCompression.fill(0);
  }

  private updateWheelWorld(seatTires: boolean, bridge?: Bridge | null, state?: BridgeState): void {
    const car = this.car;
    const config = this.config;
    const c = Math.cos(car.angle);
    const s = Math.sin(car.angle);
    for (let i = 0; i < config.wheelPositions.length; i++) {
      const lx = config.wheelPositions[i]!;
      const wx = car.x + lx * c - config.wheelLocalY * s;
      const wy = car.y + lx * s + config.wheelLocalY * c;
      let travel = 0;
      if (seatTires) {
        // Project the hub onto the contact plane along the local strut. Sample
        // after integration so wheel positions and the rendered pose agree.
        const deck = bridge && state && (state.wheels & (1 << i)) && wx >= bridge.start && wx <= bridge.end;
        const slope = deck ? bridgeSlope(bridge, wx, state.sag) : slopeAt(wx);
        const alignment = c + slope * s;
        if (alignment > 0) {
          const surfaceY = deck ? bridgeY(bridge, wx, state.sag) : heightAt(wx);
          const depth = wy - surfaceY + config.wheelRadius * Math.sqrt(1 + slope * slope);
          travel = clamp(depth / alignment, 0, config.suspensionTravel ?? SUSPENSION_TRAVEL);
        }
      }
      car.wheelCompression[i] = travel;
      car.wheelWorld[i]!.x = wx + travel * s;
      car.wheelWorld[i]!.y = wy - travel * c;
    }
  }

  /** There is deliberately no chassis collision on the upper route. Resolve
   * the hard end of strut travel here so a terminal-speed wheel impact cannot
   * punch the whole rig through a plank or wind up the spring without bound. */
  private stopAtDeck(bridge: Bridge, state: BridgeState): void {
    const { car, config } = this;
    const c = Math.cos(car.angle), s = Math.sin(car.angle);
    for (let i = 0; i < config.wheelPositions.length; i++) {
      if (!(state.wheels & (1 << i))) continue;
      const lx = config.wheelPositions[i]!, ly = config.wheelLocalY - (config.suspensionTravel ?? SUSPENSION_TRAVEL);
      const x = car.x + lx * c - ly * s;
      if (x < bridge.start || x > bridge.end) continue;
      const slope = bridgeSlope(bridge, x, state.sag);
      const bottom = car.y + lx * s + ly * c + config.wheelRadius * Math.hypot(1, slope);
      const excess = bottom - bridgeY(bridge, x, state.sag);
      if (excess > 0 && c + slope * s > 0) {
        car.y -= excess;
        car.vy = Math.min(car.vy, slope * car.vx + deckVelocity(bridge, state, x));
      }
    }
  }

  private nearestCeiling(): PhysicsEvents["ceiling"] {
    if (getWorldMap() !== "cavern") return;
    const c = Math.cos(this.car.angle), s = Math.sin(this.car.angle);
    let closest: PhysicsEvents["ceiling"];
    for (const point of this.config.roofPoints) {
      const x = this.worldX(point, c, s);
      const y = ceilingAt(x);
      const clearance = this.worldY(point, c, s) - y;
      if (clearance <= CEILING_WARNING_GAP && (!closest || clearance < closest.clearance)) {
        closest = { x, y, clearance };
      }
    }
    return closest;
  }

  private roofHitsGround(): boolean {
    const car = this.car;
    const c = Math.cos(car.angle);
    const s = Math.sin(car.angle);
    for (const point of this.config.roofPoints) {
      if (this.worldY(point, c, s) > heightAt(this.worldX(point, c, s)) - 0.02) {
        return true;
      }
    }
    return false;
  }

  private worldX(point: Vec2, c: number, s: number): number {
    return this.car.x + point.x * c - point.y * s;
  }

  private worldY(point: Vec2, c: number, s: number): number {
    return this.car.y + point.x * s + point.y * c;
  }

  solve(
    dt: number,
    input: DriveInput,
    stats: VehicleStats,
    modifiers: PhysicsModifiers,
  ): PhysicsEvents {
    const car = this.car;
    const config = this.config;
    const wasWheelGrounded = car.contactCount > 0;
    const wasGrounded = wasWheelGrounded || this.bodyGrounded;
    const impacts: BodyImpact[] = [];
    if (!(dt > 0)) {
      return {
        wasGrounded, grounded: wasGrounded, wasWheelGrounded, wheelGrounded: wasWheelGrounded,
        gliding: false, wheelieAssist: false,
        bodyContact: this.bodyGrounded, crashed: false, nitroActive: false, landingSpeed: 0, impacts,
      };
    }
    let landingSpeed = 0;
    let support = 0;

    // The brake pedal doubles as reverse: braking at speed only slows the car,
    // and a fresh press at a crawl engages reverse. Releasing the pedal, or
    // holding both pedals, clears the mode so "brake wins" still holds.
    const brakePressed = input.brake && !this.brakeWasHeld;
    this.brakeWasHeld = input.brake;
    if (!input.brake || input.gasHeld || !input.canDrive) {
      this.reverseMode = false;
    } else if (brakePressed && Math.abs(car.vx) < REVERSE_ENGAGE_SPEED) {
      this.reverseMode = true;
    }

    const tuning = getLiveTuning();
    const mut = modifiers.mutators ?? DEFAULT_MUTATORS;
    const { tire, mod } = stats.parts;
    const massFactor = mod === "cage" ? CAGE_MASS_FACTOR : 1;
    const mass = config.mass * massFactor;
    const inertia = config.inertia * massFactor;
    // Shift the moment arms, not the visible wheel/chassis anchors.
    const centerRise = mod === "tank" ? TANK_CENTER_RISE : 0;
    if (modifiers.bridges) this.bridges = modifiers.bridges;
    const bridges = this.bridges;
    const bridge = beginBridgeStep(bridges, car.x);
    let bridgeWheels = 0, bridgeLoad = 0;
    // As with drive bias, read the last settled contact set before overwriting it.
    const wheelieAssist = config.id === "moto" && wasWheelGrounded && isWheelie(car, contactSlope(car.x, bridges));
    const gravity = tuning.gravity * effectiveGravityScale(mut);
    let ax = 0;
    let ay = gravity;
    let alpha = 0;
    car.contactCount = 0;

    const cosA = Math.cos(car.angle);
    const sinA = Math.sin(car.angle);
    const wheelCount = config.wheelPositions.length;
    const wheelRadius = config.wheelRadius;
    const travelLimit = config.suspensionTravel ?? SUSPENSION_TRAVEL;
    const rollFactor = config.id === "lunar" ? LUNAR_ROLL_FACTOR : 1;
    const throttle = input.canDrive && input.throttle && !input.brake && !car.crashed;
    const boosting = throttle && modifiers.nitro;
    // Use the previous settled travel to bias some drive torque toward loaded
    // tires. Brake and coasting resistance retain their per-axle shares.
    let totalTravel = 0;
    for (const travel of car.wheelCompression) totalTravel += travel;

    for (let i = 0; i < wheelCount; i++) {
      const lx = config.wheelPositions[i]!;
      const ly = config.wheelLocalY;
      const wx = car.x + lx * cosA - ly * sinA;
      const wy = car.y + lx * sinA + ly * cosA;
      const rx = wx - car.x - centerRise * sinA;
      const ry = wy - car.y + centerRise * cosA;
      const pvx = car.vx - car.omega * ry;
      const wheelVy = car.vy + car.omega * rx;
      const onDeck = bridge && deckContact(bridge, bridges, i, wx, wy, pvx, wheelVy, wheelRadius, car.contact[i]!, dt);
      const gy = onDeck ? bridgeY(bridge, wx, bridges.sag) : heightAt(wx);
      const slope = onDeck ? bridgeSlope(bridge, wx, bridges.sag) : slopeAt(wx);
      const pvy = onDeck ? wheelVy - deckVelocity(bridge, bridges, wx) : wheelVy;
      const norm = 1 / Math.sqrt(1 + slope * slope);
      const nx = slope * norm;
      const ny = -norm;
      const tx = norm;
      const ty = slope * norm;
      const vn = pvx * nx + pvy * ny;
      const vt = pvx * tx + pvy * ty;
      const pen = (wy - gy) * norm + wheelRadius;

      // A freshly parked hopper can fire before gravity has compressed the
      // tyres. Accept tangent contact despite roundoff on the start apron.
      car.contact[i] = pen > 0 || (config.id === "hopper" && pen >= -1e-9);

      if (car.contact[i]) {
        car.contactCount++;
        if (!wasWheelGrounded) landingSpeed = Math.max(landingSpeed, -vn);
        const share = config.wheelShares[i] ?? 1 / wheelCount;
        if (onDeck) {
          bridgeWheels |= 1 << i;
          bridgeLoad += share;
        }
        const surface = onDeck && !mut.allIce ? GROUND_SURFACE : surfaceAt(wx, stats.gripFactor, mut.allIce);
        const rollingScale = rollingFactor(surface.kind, config.id, tire) * mut.rollingDragMult;
        const compression = clamp(pen, 0, travelLimit);
        const bump = Math.max(0, pen - travelLimit * 0.55);
        const spring = SPRING * stats.springFactor * tuning.springMult * mut.suspensionMult * compression + BUMP_STOP * bump;
        const damping = DAMPER * stats.damperFactor * tuning.damperMult * (vn > 0 ? REBOUND_DAMPING : 1);
        const fn = clamp(spring - damping * vn, 0, SPRING_FORCE_CAP);
        support += fn;
        ax += (nx * fn) / mass;
        ay += (ny * fn) / mass;
        alpha += (rx * ny * fn - ry * nx * fn) / inertia;

        let ft = 0;
        if (throttle) {
          // First gear pulls harder at low speed. Taper above rated cruise
          // without clamping downhill or nitro momentum.
          const driveLimit =
            config.topSpeed *
            stats.topSpeedFactor *
            tuning.topSpeedMult *
            mut.topSpeedMult *
            (boosting ? NITRO_SPEED_MULT : 1);
          const driveGain = clamp(
            (driveLimit * 1.08 - vt) / (driveLimit * 0.43),
            0,
            1,
          );
          const boost = boosting ? NITRO_THRUST * mut.nitroThrustMult : 1;
          const gear = 1 + LOW_GEAR_GAIN * (1 - smoothstep(4, 15, vt));
          const loadShare = totalTravel > 0 ? car.wheelCompression[i]! / totalTravel : share;
          const driveShare = share * (1 - LOAD_BIAS) + loadShare * LOAD_BIAS;
          ft +=
            config.engineBase *
            driveFactor(stats, surface.kind) *
            (wheelieAssist && i === 0 ? MOTO_WHEELIE_DRIVE : 1) *
            tuning.engineMult *
            mut.engineMult *
            driveShare *
            boost *
            driveGain *
            gear;
        }
        if (input.brake) {
          // Reverse gear is engine-driven: a dry tank leaves only the brakes.
          if (this.reverseMode && input.canDrive) {
            ft -= config.engineBase * REVERSE_THRUST * share;
          } else if (vt > 0.8) {
            ft -= BRAKE * share;
          } else if (vt < -0.8) {
            ft += BRAKE * share;
          } else {
            ft -= Math.sign(vt) * BRAKE * 0.35 * share;
          }
        }
        if (this.reverseMode && vt < 0) {
          // Low reverse-gear ratio adds drivetrain drag only while in reverse
          // gear, never impeding natural gravity rollback in neutral.
          ft += Math.min(-vt * REVERSE_DRAG, 900) * share;
        }
        if (surface.rollingResistance > 0 && Math.abs(vt) > 0.05) {
          ft -= Math.sign(vt) * surface.rollingResistance * rollingScale * share;
        }
        // Natural rolling resistance + gentle speed-proportional coasting drag
        // when the drivetrain is idle, shared across axles by `wheelShares`.
        if (!throttle && !input.brake) {
          const speed = Math.abs(vt);
          const rolling = ROLLING_RESIST_DECEL * rollFactor * rollingScale * Math.min(1, speed / 0.18);
          const decel = (rolling + speed * COAST_DRAG_RATE) * surface.dragMultiplier;
          const stopDecel = dt > 0 ? speed / dt : decel;
          ft -= Math.sign(vt) * mass * Math.min(decel, stopDecel) * share;
        }
        const grip = contactGrip(surface.grip, surface.kind, config.id, tire);
        const traction = fn * 1.32 * stats.gripFactor * grip * mut.gripMult;
        const slip = throttle && ft > 0 ? Math.max(0, 1 - traction / ft) : 0;
        ft = clamp(ft, -traction, traction);
        ax += (tx * ft) / mass;
        ay += (ty * ft) / mass;
        // Drive through the tire patch, producing rear squat and brake dive.
        const momentArm = rx * ty - ry * tx - wheelRadius + compression;
        alpha += (momentArm * ft * 0.34) / inertia;

        const brakingHard = input.brake && !this.reverseMode && Math.abs(vt) > 0.8;
        car.wheelSpin[i]! += ((vt * (brakingHard ? 0.35 : 1)) / wheelRadius + slip * 14) * dt;
      } else {
        const airSpin =
          input.canDrive && input.gasHeld && !input.brakeHeld
            ? 14
            : input.brakeHeld && !input.gasHeld
              ? -10
              : (car.vx / wheelRadius) * 0.45;
        car.wheelSpin[i]! += airSpin * dt;
      }
    }

    const trailerDeck = bridge && car.trailer && trailerOnDeck(car.trailer, bridge, bridges, wheelCount, dt);
    if (bridge) {
      // Bridge loading includes the independent trailer axle, but propulsion,
      // braking, airborne control and stunts still use only the tractor tyres.
      const rigMass = car.trailer ? mass + TRAILER_MASS : mass;
      if (trailerDeck) bridgeWheels |= 1 << wheelCount;
      if (car.trailer) bridgeLoad = (bridgeLoad * mass + (trailerDeck ? TRAILER_MASS : 0)) / rigMass;
      stepBridge(bridge, bridges, bridgeWheels, bridgeLoad, car.x, car.vx, rigMass, dt, mut.bridgeSafeLoad);
    }

    // Soft chassis probes: rear bumper, belly and front bumper are a second
    // line of defence so sharp crests cannot clip straight through the body.
    let bodyContact = false;
    let pushX = 0;
    let pushY = 0;
    for (const point of config.chassisPoints) {
      const wx = car.x + point.x * cosA - point.y * sinA;
      const wy = car.y + point.x * sinA + point.y * cosA;
      const gy = heightAt(wx);
      if (wy <= gy) continue;
      bodyContact = true;
      const slope = slopeAt(wx);
      const norm = 1 / Math.sqrt(1 + slope * slope);
      const nx = slope * norm;
      const ny = -norm;
      const tx = norm;
      const ty = slope * norm;
      const penetration = (wy - gy) * norm;
      pushX += nx * penetration * 0.45;
      pushY += ny * penetration * 0.45;
      const rx = wx - car.x - centerRise * sinA;
      const ry = wy - car.y + centerRise * cosA;
      const pvx = car.vx - car.omega * ry;
      const pvy = car.vy + car.omega * rx;
      const vn = pvx * nx + pvy * ny;
      if (vn < 0) {
        const fn = Math.min(
          BODY_FORCE_CAP,
          Math.max(0, penetration * 16000 - vn * 1200),
        );
        ax += (nx * fn) / mass;
        ay += (ny * fn) / mass;
        alpha += (rx * ny * fn - ry * nx * fn) / inertia;
        const vt = pvx * tx + pvy * ty;
        const scrape = Math.min(Math.abs(vt) * 1.6, 9);
        ax -= tx * Math.sign(vt) * scrape;
        ay -= ty * Math.sign(vt) * scrape;
        if (vn < -2.2) impacts.push({ x: wx, y: gy, strength: -vn });
      }
    }
    if (bodyContact) {
      car.x += pushX;
      car.y += pushY;
    }

    const wheelGrounded = car.contactCount > 0;
    const grounded = wheelGrounded || bodyContact;
    const ventLift = geothermalLiftAt(car.x, modifiers.runTime ?? 0);
    ay += ventLift;
    if (ventLift === 0) this.ventLaunched = false;
    else if (wheelGrounded && !this.ventLaunched) {
      // One kick per plume, including cars already resting over the vent.
      car.vy = Math.min(car.vy, -GEOTHERMAL_LAUNCH_SPEED);
      this.ventLaunched = true;
    }

    // Automatic boost can request ignition, but only a fresh physical button
    // press can fire the hydraulic struts. Never buffer a press made in air.
    let hopped = false;
    if (config.id === "hopper") {
      const remaining = (car.hopCooldown ?? 0) - dt;
      car.hopCooldown = remaining > 1e-9 ? remaining : 0;
      hopped = modifiers.active === true && !this.activeWasHeld && wheelGrounded &&
        car.hopCooldown === 0 && input.canDrive && !car.crashed;
      this.activeWasHeld = modifiers.active === true;
      if (hopped) {
        car.vy = Math.min(car.vy, -HOP_SPEED);
        car.hopCooldown = HOP_COOLDOWN;
      }
    }
    if (!grounded && mut.airGravityMult !== 1) {
      ay += gravity * (mut.airGravityMult - 1);
    }
    const wind = windAt(car.x, modifiers.runTime ?? 0, mut.headwind) * mut.windMult * (grounded ? WIND_GROUND_WEIGHT : 1);
    ax += wind;
    alpha += wind * WIND_PITCH_FACTOR;

    // A sustained compression loads the struts. Under power the unloaded
    // shoulder can then kick the chassis up through the remaining travel.
    // Require a planted approach so a landing cannot feed a second bounce.
    const load = support / (mass * gravity);
    if (!throttle || !wheelGrounded || bodyContact || !wasWheelGrounded || load > 3.5) {
      this.preload = 0;
    } else {
      const charge = smoothstep(1.25, 2, load) * smoothstep(9.5, 16.5, car.vx);
      this.preload += (charge - this.preload) * (1 - Math.exp(-dt * 6));
      if (load < 1 && this.preload > 0.1) {
        const speedGain = 1 - 0.8 * smoothstep(18, 25, car.vx);
        const rebound = CREST_REBOUND_ACCEL * smoothstep(0.1, 0.36, this.preload)
          * (1 - smoothstep(0, 1, load)) * speedGain;
        ax += sinA * rebound;
        ay -= cosA * rebound;
      }
    }

    if (!grounded && !car.crashed) {
      // Carrying gas over a lip gives a small nose lift on shallow hops. A
      // deliberate tap responds immediately. On a high jump there is room
      // for a full rotation, with counter-steer and both pedals to arrest it.
      if (!input.gasHeld || input.brakeHeld) this.carriedThrottle = false;
      const pitch = Number(input.brakeHeld) - Number(input.gasHeld);
      if (pitch) {
        const bottom = car.y + config.wheelLocalY + wheelRadius;
        const clearance = heightBelow(car.x, bottom, bridges) - car.y - config.wheelLocalY - wheelRadius;
        const highJump = smoothstep(0.45, AIR_CONTROL_FULL_HEIGHT, clearance);
        const counter = pitch * car.omega < 0;
        const gain = this.carriedThrottle
          ? lerp(0.15, 1.9, highJump)
          : lerp(AIR_CONTROL_GAIN, 1.9, counter ? 0 : highJump);
        const torque = input.canDrive
          ? config.rotTorque * tuning.airControlMult * mut.airTorqueMult * gain * (counter ? 1.25 : 1)
          : 0.95;
        const turnFactor = mod === "wing" ? WING_TURN_FACTOR : mod === "tank" ? TANK_TURN_FACTOR : 1;
        alpha += pitch * torque * turnFactor;
      }
      alpha -= car.omega * (input.gasHeld && input.brakeHeld ? DUAL_PEDAL_DAMPING : AIR_DAMPING);
    } else {
      this.carriedThrottle = throttle;
      alpha -= car.omega * GROUND_DAMPING;
      if (wheelieAssist) alpha -= car.omega * MOTO_WHEELIE_DAMPING;
      const downforce = (mod === "wing" ? WING_DOWNFORCE : 0) + mut.downforceBonus;
      if (downforce > 0) ay += downforce * smoothstep(8, 22, Math.abs(car.vx));
    }

    // The wing is mechanical: it needs neither nitro nor throttle, and folding it
    // restores the normal descent immediately. Assist alone never deploys it.
    const gliding = config.id === "glider" && !grounded && !car.crashed &&
      (modifiers.active === true || (input.gasHeld && input.brakeHeld));
    const thrustActive = config.id === "lunar" && !grounded && input.canDrive && !car.crashed &&
      modifiers.active === true && modifiers.thrustAvailable === true;
    if (thrustActive) {
      // The rover fires opposite its angled nozzle, so pitch steers the jet.
      const dir = config.exhaustDir;
      ax -= (dir.x * cosA - dir.y * sinA) * LUNAR_THRUST_ACCEL;
      ay -= (dir.x * sinA + dir.y * cosA) * LUNAR_THRUST_ACCEL;
    }
    if (!grounded) {
      if (gliding) ay -= GLIDE_MAX_LIFT * smoothstep(0, GLIDE_FULL_SPEED, Math.abs(car.vx));
      const lift = updraftAt(car.x);
      if (lift > 0) ay -= UPDRAFT_LIFT * lift * mut.updraftMult * (gliding ? GLIDE_UPDRAFT_FACTOR : 1);
    }

    // Real aerodynamic drag slows overspeed naturally on ground and in mid-air
    // without snapping or applying artificial air-brakes when nitro ends.
    ax -= car.vx * Math.abs(car.vx) * 0.0022;
    ay -= car.vy * Math.abs(car.vy) * 0.0017;
    ax -= car.vx * 0.025;

    car.vx = clamp(car.vx + ax * dt, -MAX_SOLVER_SPEED, MAX_SOLVER_SPEED);
    car.vy = clamp(car.vy + ay * dt, -MAX_VERTICAL_SPEED, gliding ? GLIDE_FALL_LIMIT : MAX_VERTICAL_SPEED);
    car.omega = clamp(
      car.omega + alpha * dt,
      -MAX_ANGULAR_SPEED,
      MAX_ANGULAR_SPEED,
    );
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.angle += car.omega * dt;
    if (bridge && bridges.wheels) this.stopAtDeck(bridge, bridges);

    if (car.x < MIN_X) {
      car.x = MIN_X;
      if (car.vx < 0) car.vx = -car.vx * 0.2;
    }

    const ceiling = car.crashed ? undefined : this.nearestCeiling();
    let crashed = false;
    if (!car.crashed) {
      const roll = Math.abs(Math.atan2(Math.sin(car.angle), Math.cos(car.angle)));
      if ((ceiling && ceiling.clearance <= 0) || this.roofHitsGround() || (roll > 2.25 && car.contactCount > 0)) {
        crashed = this.forceCrash();
        if (ceiling && ceiling.clearance <= 0) {
          car.y -= ceiling.clearance;
          car.vy = Math.max(0, car.vy);
        }
      }
    }

    this.updateWheelWorld(true, bridge, bridges);
    this.bodyGrounded = bodyContact;
    const cargo = car.trailer && stepTrailer(
      car.trailer, car, dt, gravity * (car.trailer.contact ? 1 : mut.airGravityMult),
      stats.springFactor * tuning.springMult * mut.suspensionMult, stats.damperFactor * tuning.damperMult,
      trailerDeck && bridges.wheels ? bridge : null, bridges,
    );

    return {
      wasGrounded,
      grounded,
      wasWheelGrounded,
      wheelGrounded,
      nitroActive: boosting && wheelGrounded,
      hopped,
      thrustActive,
      cargoLost: cargo?.cargoLost,
      cargoBump: cargo?.cargoBump,
      gliding: gliding && !car.crashed,
      wheelieAssist: wheelieAssist && wheelGrounded && !car.crashed,
      landingSpeed,
      bodyContact,
      ceiling,
      crashed,
      impacts,
    };
  }
}
