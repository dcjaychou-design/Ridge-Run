import type { AudioController } from "../audio/AudioController";
import {
  BARRIER_COINS,
  CRYSTAL_NITRO_TIME,
  GATE_COINS,
  GATE_NITRO_TIME,
  FLIP_REWARD,
  FLIP_TOLERANCE,
  FUEL_PICKUP_AMOUNT,
  JUMP_STAGES,
  LOW_FUEL_RATIO,
  MAGNET_DURATION,
  MAGNET_MAX_TIME,
  MAGNET_RADIUS,
  MAX_LINEAR_SPEED,
  MAX_VERTICAL_SPEED,
  NITRO_MAX_SPEED,
  NITRO_PERFECT_TIME,
  NITRO_PICKUP_TIME,
  PERFECT_MAX_COMBO,
  PERFECT_MIN_AIR,
  REFUEL_NOTICE_RATIO,
  ROCK_SPEED_FACTOR,
  WHEELIE_INTERVAL,
  WHEELIE_REWARD,
  WHEELIE_START,
} from "../constants";
import { updateWorldItems } from "../items";
import { contactSlope, contactY, heightBelow } from "../physics/crossings";
import { fuelAfterLanding } from "../physics/fuel";
import { isWheelie, pitchError } from "../physics/landing";
import { DEFAULT_MUTATORS, type RunMutators } from "../physics/mutators";
import { flipCharge, nitroCapacity, perfectAngleFor, perfectImpulseFor, stuntCharge } from "../physics/parts";
import type { TrackProp } from "../physics/trackProps";
import { cargoDelivery } from "../physics/trailer";
import type { ParticleSystem } from "../render/ParticleSystem";
import { persistSave } from "../storage";
import type {
  CarState,
  GameSave,
  ImpactMode,
  Item,
  JumpTier,
  StageInfo,
  VehicleId,
  VehicleStats,
} from "../types";
import type { HudController } from "../ui/HudController";
import { clamp, TAU } from "../utils";
import type { RunSession } from "./RunState";

export interface StuntDeps {
  save: GameSave;
  session: RunSession;
  car: CarState;
  getVehicleId: () => VehicleId;
  getStats: () => VehicleStats;
  getMutators?: () => Readonly<RunMutators>;
  onGatePass?: () => void;
  audio: AudioController;
  hud: HudController;
  particles: ParticleSystem;
  addShake: (amount: number) => void;
}

/**
 * Handles airborne jump tiers, flips, perfect landings, wheelie balance,
 * item pickups, and synchronized HUD/audio/particle feedback.
 */
export class StuntSystem {
  private readonly deps: StuntDeps;

  constructor(deps: StuntDeps) {
    this.deps = deps;
  }

  setFrameFx(
    mode: ImpactMode,
    tier: number,
    color: string,
    pulse: number,
  ): void {
    const { frameFx } = this.deps.session;
    frameFx.mode = mode;
    frameFx.airborne = mode === "air";
    frameFx.tier = tier;
    frameFx.color = color;
    frameFx.pulse = pulse;
    this.deps.hud.syncImpactFrame(frameFx);
  }

  grantCoins(amount: number): void {
    if (amount <= 0 || this.deps.session.workshop) return;
    const { save, session, hud } = this.deps;
    session.runCoins += amount;
    save.coins += amount;
    persistSave(save);
    hud.bumpCoins();
  }

  private mutators(): Readonly<RunMutators> {
    return this.deps.getMutators?.() ?? DEFAULT_MUTATORS;
  }

  readonly hitProp = (prop: TrackProp): void => {
    const { session, audio, particles, hud, addShake } = this.deps;
    const { x, y } = prop;
    const mut = this.mutators();
    if (prop.kind === "gate") {
      const { jump } = session;
      const { mod } = this.deps.getStats().parts;
      const cap = nitroCapacity(mod, mut);
      jump.nitroTime = mut.gateResetNitro
        ? cap
        : Math.min(cap, jump.nitroTime + stuntCharge(GATE_NITRO_TIME, mod, mut));
      jump.flash = Math.max(jump.flash, 0.45);
      jump.flashColor = "#86fff3";
      const gateReward = Math.max(1, Math.round((GATE_COINS + mut.gateCoinBonus) * mut.coinMult));
      this.grantCoins(gateReward);
      this.deps.onGatePass?.();
      particles.spawnShockwave(x, y, jump.flashColor, 4.6);
      particles.spawnShockwave(x, y, "#ffe6a4", 2.9);
      audio.aerialGate();
      hud.showToast(session.workshop ? "高空穿环" : `高空穿环 +${gateReward}`,
        mut.infiniteNitro ? "无限氮气" : `氮气充能 · ${jump.nitroTime.toFixed(1)}s`, "low");
    } else if (prop.kind === "pad") {
      particles.spawnShockwave(x, y, "#92f6ed", 2.8);
      audio.boostPad();
    } else if (prop.kind === "rock") {
      this.deps.car.vx *= ROCK_SPEED_FACTOR;
      particles.spawnDebris(x, y, "#ff8053");
      particles.spawnShockwave(x, y, "#ff623b", 3.8);
      addShake(1.2);
      audio.rockfall();
      hud.showToast("落石撞击", "车速下降 · 注意前方红圈");
    } else if (prop.kind === "crystal") {
      const { jump } = session;
      jump.nitroTime = Math.min(
        nitroCapacity(this.deps.getStats().parts.mod, mut),
        jump.nitroTime + CRYSTAL_NITRO_TIME * mut.nitroChargeMult,
      );
      particles.spawnPickup(x, y, "#b0eeff");
      particles.spawnShockwave(x, y, "#a5edff", 3.2);
      audio.crystal();
      hud.showToast("晶柱充能", mut.infiniteNitro ? "无限氮气" : `氮气储备 · ${jump.nitroTime.toFixed(1)}s`, "low");
    } else {
      const reward = Math.max(1, Math.round(BARRIER_COINS * mut.coinMult));
      this.grantCoins(reward);
      particles.spawnDebris(x, y - 0.6, prop.material === "ice" ? "#a5ebff" : "#efa763");
      if (!session.workshop) particles.spawnCoinReward(x, y - 1, reward);
      addShake(0.15);
      audio.breakBarrier(prop.material === "ice");
    }
  };

  /** Peak-distance stages survive a rescue or reversing across the same marker. */
  enterStage(stage: StageInfo): void {
    const { session, car, audio, particles, hud, getStats } = this.deps;
    if (stage.globalStage <= session.lastStageGlobal) return;
    session.lastStageGlobal = stage.globalStage;
    const title = stage.cycle > 0 ? `第 ${stage.cycle + 1} 周目 · ${stage.name}` : `进入赛段 · ${stage.name}`;
    let detail = stage.cycle > 0 ? `${stage.hint} · 地势起伏加剧` : stage.hint;
    if (car.trailer?.crates && !car.crashed && !session.workshop) {
      const { coins, fuel, multiplier } = cargoDelivery(car.trailer.crates);
      const before = session.fuel;
      this.refuel(fuel, getStats().fuelCapacity);
      this.grantCoins(coins);
      session.cargoEarnings += coins;
      particles.spawnCoinReward(car.trailer.x, car.trailer.y - 0.7, coins);
      audio.mission();
      const gained = Math.round(session.fuel - before);
      detail = `押运 ${car.trailer.crates} 箱 ×${multiplier} · +${coins} 金币 · ${gained ? `燃油 +${gained}` : "油箱已满"}`;
    }
    hud.showToast(title, detail, "high");
  }

  private refuel(amount: number, capacity: number): void {
    const { session } = this.deps;
    session.fuel = Math.min(capacity, session.fuel + amount);
    session.emptyTimer = 0;
    session.emptySlowTimer = 0;
    session.emptyWarned = false;
    if (session.fuel / capacity > LOW_FUEL_RATIO) session.lowFuelWarned = false;
  }

  beginJump(): void {
    const { session } = this.deps;
    const { jump } = session;
    jump.airborne = true;
    jump.duration = 0;
    jump.tier = 0;
    jump.airRotation = 0;
    jump.flipsCompleted = 0;
    jump.wheelieTime = 0;
    jump.wheelieTick = 0;
    jump.landing = 0;
    session.takeoffAnnounced = false;
  }

  announceTakeoff(): void {
    const { session, car, particles, audio } = this.deps;
    const { jump } = session;
    session.takeoffAnnounced = true;
    jump.calloutTime = 0;
    jump.stuntTitle = "";
    jump.stuntSubtitle = "";
    jump.flash = 0.12;
    jump.flashColor = "#f0b15e";
    this.setFrameFx("air", 0, "#f0b15e", 0.48);
    particles.spawnDust(car.x - 0.8, heightBelow(car.x - 0.8, car.y, session.props.bridges), -1, car.vx);
    particles.spawnDust(car.x + 0.8, heightBelow(car.x + 0.8, car.y, session.props.bridges), 1, car.vx);
    audio.takeoff();
  }

  triggerJumpTier(tier: JumpTier): void {
    const { session, car, particles, audio, addShake } = this.deps;
    const { jump } = session;
    const stage = JUMP_STAGES[tier - 1]!;
    const scale = tier === 3 ? 1.6 : tier === 2 ? 1.25 : 1;
    jump.tier = tier;
    jump.flash = 0.25 + tier * 0.12;
    jump.flashColor = stage.color;
    jump.calloutTime = 1.05;
    jump.calloutTier = tier;
    jump.calloutReward = 0;
    jump.stuntTitle = "";
    jump.stuntSubtitle = "";
    this.setFrameFx("air", tier, stage.color, 0.58);
    if (tier > 1) {
      addShake(0.12 * scale);
      particles.spawnJumpBurst(car.x, car.y, tier - 1, stage.color);
    }
    audio.jump(tier);
  }

  triggerFlip(totalFlips: number): void {
    const { session, car, particles, audio, addShake } = this.deps;
    const { jump } = session;
    jump.flash = 0.24;
    jump.flashColor = "#ffe9a8";
    this.setFrameFx("air", Math.min(3, totalFlips + 1) as JumpTier, "#ffe9a8", 0.68);
    addShake(0.34);
    particles.spawnShockwave(car.x, car.y, "#ffe9a8", 3.8 + totalFlips * 1.4);
    particles.spawnJumpBurst(
      car.x,
      car.y,
      Math.min(3, totalFlips + 1),
      "#ffe9a8",
    );
    audio.flip();
  }

  finishJump(throttle: boolean, impactSpeed: number): void {
    const { session, car, particles, audio, addShake, getStats } = this.deps;
    const { jump } = session;
    const stats = getStats();
    const mut = this.mutators();
    const vehicle = this.deps.getVehicleId();
    const { mod } = stats.parts;
    const cap = nitroCapacity(mod, mut);
    const tier = jump.tier;
    const stage = tier ? JUMP_STAGES[(tier - 1) as number]! : null;
    const baseColor = stage ? stage.color : "#f0b15e";
    const duration = jump.duration;
    const airRotation = jump.airRotation;
    const flips = Math.floor((Math.abs(airRotation) + FLIP_TOLERANCE) / TAU);
    const announced = session.takeoffAnnounced;
    session.takeoffAnnounced = false;

    if (!announced && !tier && flips === 0 && duration < PERFECT_MIN_AIR) {
      jump.airborne = false;
      jump.duration = 0;
      jump.tier = 0;
      jump.airRotation = 0;
      jump.flipsCompleted = 0;
      jump.wheelieTime = 0;
      jump.wheelieTick = 0;
      return;
    }

    jump.airborne = false;
    jump.landing = tier ? 0.86 : 0.34;
    jump.landingTier = tier;
    jump.flash = tier ? 0.24 : 0.1;
    jump.calloutTime = tier ? 1.2 : 0;
    jump.calloutTier = tier;
    jump.wheelieTime = 0;
    jump.wheelieTick = 0;

    let reward = 0;
    let flashColor = baseColor;
    let perfectLanded = false;
    let recovered = 0;
    const landingY = contactY(car.x, session.props.bridges);

    if (stage) reward += Math.max(1, Math.round(stage.reward * mut.coinMult));

    if (!car.crashed) {
      const jumpScore = tier * 2;
      if (jumpScore > session.highestStuntScore) {
        session.highestStuntScore = jumpScore;
        session.highestStunt = stage ? stage.title : "";
      }

      if (flips > 0 && !mut.disableFlipReward) {
        const flipReward = Math.max(1, Math.round(FLIP_REWARD * flips * mut.coinMult));
        reward += flipReward;
        session.runFlips += flips;
        jump.nitroTime = mut.multiFlipFullNitro && flips >= 2
          ? cap
          : Math.min(cap, jump.nitroTime + flipCharge(flips, vehicle, mod, mut));
        if (mut.flipFuelRebate > 0 && session.fuel > 0) {
          const nextFuel = Math.min(stats.fuelCapacity, session.fuel + mut.flipFuelRebate * flips);
          recovered += nextFuel - session.fuel;
          session.fuel = nextFuel;
          if (session.fuel / stats.fuelCapacity > LOW_FUEL_RATIO) {
            session.lowFuelWarned = false;
          }
        }
        const direction = airRotation > 0 ? "前空翻" : "后空翻";
        const stuntScore = flips * 8 + tier;
        if (stuntScore > session.highestStuntScore) {
          session.highestStuntScore = stuntScore;
          session.highestStunt = `${direction} ×${flips}`;
        }
        jump.stuntTitle = `${direction} ×${flips}`;
        jump.calloutTime = 1.25;
        jump.calloutTier = Math.max(1, tier) as JumpTier;
        audio.nitro();
        particles.spawnShockwave(car.x, car.y, "#ffe9a8", 4.8 + flips * 1.4);
      }

      const slope = contactSlope(car.x, session.props.bridges);
      const slopeAngle = Math.atan(slope);
      const angleDiff = Math.abs(pitchError(car.angle, slopeAngle));
      if (duration >= PERFECT_MIN_AIR) {
        if (angleDiff < perfectAngleFor(vehicle, mut)) {
          perfectLanded = true;
          jump.perfectCombo = Math.min(
            PERFECT_MAX_COMBO,
            jump.perfectCombo + 1,
          );
          session.perfectLandings += 1;
          session.bestCombo = Math.max(session.bestCombo, jump.perfectCombo);
          const perfectReward = Math.max(1, Math.round(5 * jump.perfectCombo * mut.coinMult));
          reward += perfectReward;
          jump.nitroTime = Math.min(
            cap,
            jump.nitroTime + NITRO_PERFECT_TIME * mut.nitroChargeMult,
          );
          const impulseX = perfectImpulseFor(vehicle, mut) / Math.sqrt(1 + slope * slope);
          if (session.fuel > 0) {
            const speedCap = throttle
              ? Math.max(NITRO_MAX_SPEED, car.vx)
              : Math.max(MAX_LINEAR_SPEED, car.vx);
            car.vx = Math.min(speedCap, car.vx + impulseX);
            car.vy = clamp(
              car.vy + slope * impulseX,
              -MAX_VERTICAL_SPEED,
              MAX_VERTICAL_SPEED,
            );
          }
          const nextFuel = fuelAfterLanding(
            session.fuel,
            stats.fuelCapacity,
            jump.perfectCombo,
            mut,
          );
          recovered += nextFuel - session.fuel;
          session.fuel = nextFuel;
          if (mut.oneDropFuel) {
            session.emptyTimer = session.emptySlowTimer = 0;
            session.emptyWarned = false;
          }
          if (session.fuel / stats.fuelCapacity > LOW_FUEL_RATIO) {
            session.lowFuelWarned = false;
          }
          jump.stuntTitle =
            (jump.stuntTitle ? `${jump.stuntTitle} · ` : "") +
            `完美落地 ×${jump.perfectCombo}`;
          jump.calloutTime = 1.25;
          jump.calloutTier = Math.max(1, tier) as JumpTier;
          flashColor = "#89d8c8";
          particles.spawnShockwave(
            car.x,
            landingY - 0.04,
            "#89d8c8",
            4.4 + jump.perfectCombo * 0.9,
          );
          audio.nitro();
        } else {
          jump.perfectCombo = 0;
        }
      }
    }

    jump.flashColor = flashColor;
    jump.calloutReward = session.workshop ? 0 : reward;
    this.setFrameFx(
      "impact",
      tier,
      flashColor,
      tier === 3 ? 1.3 : tier === 2 ? 1.05 : tier === 1 ? 0.72 : 0.34,
    );
    if (!perfectLanded) {
      particles.spawnShockwave(
        car.x,
        landingY - 0.04,
        flashColor,
        tier ? 4 + tier * 2.2 : 2.6,
      );
    }
    particles.spawnLandingBurst(car.x, landingY, tier, flashColor);
    addShake(clamp(impactSpeed * 0.09, 0.12, 0.95) * (perfectLanded ? 0.64 : 1));
    audio.landing(tier, impactSpeed);

    if (reward > 0) {
      const bonus: string[] = [];
      if (!session.workshop) {
        this.grantCoins(reward);
        particles.spawnCoinReward(car.x, car.y - 0.7, Math.min(20, reward));
        audio.coinPickup(session.runCoins);
        bonus.push(`+${reward} 金币`);
      }
      if ((perfectLanded || flips) && !mut.infiniteNitro) bonus.push("氮气充能");
      if (perfectLanded && mut.oneDropFuel) bonus.push("燃油续满");
      else if (recovered >= 0.05) bonus.push(`燃油 +${Number(recovered.toFixed(1))}`);
      jump.stuntSubtitle = bonus.join("  ·  ");
    }

    jump.duration = 0;
    jump.tier = 0;
    jump.airRotation = 0;
    jump.flipsCompleted = 0;
  }

  collectItem(item: Item): void {
    const { save, session, audio, particles, hud, addShake, getStats } = this.deps;
    const stats = getStats();
    const mut = this.mutators();
    const { jump } = session;
    item.alive = false;
    if (item.type === "coin") {
      if (session.workshop) {
        particles.spawnPickup(item.x, item.y, "#f4c76d");
        return;
      }
      let value = 1;
      if (mut.coinMult !== 1) {
        const exact = mut.coinMult + session.coinFraction;
        value = Math.max(1, Math.floor(exact + 1e-9));
        session.coinFraction = Math.max(0, exact - value);
      }
      this.grantCoins(value);
      session.coinsCollected++;
      if (mut.magnetCoinNitro > 0 && (jump.magnetTime > 0 || mut.passiveMagnetRadius > 0)) {
        jump.nitroTime = Math.min(
          nitroCapacity(stats.parts.mod, mut),
          jump.nitroTime + mut.magnetCoinNitro,
        );
      }
      audio.coinPickup(session.runCoins);
      particles.spawnPickup(item.x, item.y, "#f4c76d");
      return;
    }
    if (item.type === "fuel") {
      if (mut.oneDropFuel) return;
      const before = session.fuel;
      const amount = Math.max(10, FUEL_PICKUP_AMOUNT + mut.fuelPickupBonus);
      this.refuel(amount, stats.fuelCapacity);
      audio.fuelPickup();
      particles.spawnPickup(item.x, item.y, "#ffd08a");
      if (before / stats.fuelCapacity <= REFUEL_NOTICE_RATIO) {
        hud.showToast(`燃油 +${Math.round(session.fuel - before)}`, "继续向山脊深处");
      }
      return;
    }
    if (item.type === "nitro") {
      jump.nitroTime = Math.min(
        nitroCapacity(stats.parts.mod, mut),
        jump.nitroTime + NITRO_PICKUP_TIME * mut.nitroChargeMult,
      );
      audio.nitro();
      particles.spawnPickup(item.x, item.y, "#89d8c8");
      particles.spawnShockwave(item.x, item.y, "#89d8c8", 2.6);
      addShake(0.18);
      const hint = this.deps.getVehicleId() === "lunar" ? "空中按住推进键微调落点"
        : save.autoNitroAssist ? "接地踩油门自动释放" : "接地时按住油门和主动键";
      hud.showToast(mut.infiniteNitro ? "无限氮气" : "涡轮充能", mut.infiniteNitro ? hint : `${hint} · ${jump.nitroTime.toFixed(1)}s`);
      return;
    }
    jump.magnetTime = Math.min(
      MAGNET_MAX_TIME,
      jump.magnetTime + MAGNET_DURATION,
    );
    audio.magnet();
    particles.spawnPickup(item.x, item.y, "#f0b15e");
    particles.spawnShockwave(item.x, item.y, "#f0b15e", 3.2);
    addShake(0.22);
    hud.showToast("磁铁信标", `引力场展开 · ${MAGNET_DURATION.toFixed(0)}s`);
  }

  updateItems(dt: number): void {
    const { session, car } = this.deps;
    const mut = this.mutators();
    const active = (session.jump.magnetTime > 0 || mut.passiveMagnetRadius > 0) && !car.crashed;
    const radius = session.jump.magnetTime > 0
      ? Math.max(MAGNET_RADIUS, mut.passiveMagnetRadius)
      : mut.passiveMagnetRadius;
    updateWorldItems(
      session.items,
      car,
      active,
      dt,
      (item) => this.collectItem(item),
      radius,
    );
  }

  /** Front wheel up, rear wheel down, nose held above the local slope. */
  updateWheelie(dt: number): void {
    const { session, car, particles, audio, hud } = this.deps;
    const { jump } = session;
    const balancing = !jump.airborne && isWheelie(car, contactSlope(car.x, session.props.bridges));

    if (!balancing) {
      jump.wheelieTime = 0;
      jump.wheelieTick = 0;
      return;
    }

    jump.wheelieTime += dt;
    session.wheelieSteps++;
    if (jump.wheelieTime < WHEELIE_START) return;
    jump.wheelieTick += dt;
    if (jump.wheelieTick < WHEELIE_INTERVAL) return;
    jump.wheelieTick -= WHEELIE_INTERVAL;
    this.grantCoins(WHEELIE_REWARD);
    const rear = car.wheelWorld[0]!;
    particles.spawnWheelieSpark(rear.x, contactY(rear.x, session.props.bridges));
    if (!session.workshop) audio.coinPickup(session.runCoins);
    hud.showToast(session.workshop ? "单轮平衡" : `单轮平衡 +${WHEELIE_REWARD}`, "后轮着地摩擦火花", "low");
  }
}
