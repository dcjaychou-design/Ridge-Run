import test from "node:test";
import assert from "node:assert/strict";
import { GOAL_STEP, VEHICLES } from "../src/constants.ts";
import { MUTATOR_BOUNDS } from "../src/physics/mutators.ts";
import { deriveBuildStats } from "../src/physics/parts.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import {
  ROGUELITE_CARDS,
  compileRogueliteMutators,
  drawDraftChoices,
  getRogueliteCard,
  settleRogueliteBest,
} from "../src/roguelite.ts";
import { defaultSave } from "../src/storage.ts";

test("roguelite deck has 24 distinct cards balanced across 3 rarities and 3 archetypes", () => {
  assert.equal(ROGUELITE_CARDS.length, 24);
  const ids = new Set<string>();
  const rarityCounts = { common: 0, rare: 0, legendary: 0 };
  const archetypeCounts = { aerial: 0, speed: 0, survival: 0 };

  for (const card of ROGUELITE_CARDS) {
    assert.equal(ids.has(card.id), false, `Duplicate card id ${card.id}`);
    ids.add(card.id);
    assert.equal(getRogueliteCard(card.id), card);
    assert.ok(card.maxStacks >= 1 && card.maxStacks <= 3);
    rarityCounts[card.rarity]++;
    archetypeCounts[card.archetype]++;
  }

  assert.deepEqual(rarityCounts, { common: 12, rare: 8, legendary: 4 });
  assert.deepEqual(archetypeCounts, { aerial: 8, speed: 8, survival: 8 });
});

test("draft draws are deterministic, return 3 unique cards, and respect stack limits", () => {
  const first = drawDraftChoices([], 1, 0x2468ace);
  const repeat = drawDraftChoices([], 1, 0x2468ace);
  assert.equal(first.length, 3);
  assert.deepEqual(first.map((c) => c.id), repeat.map((c) => c.id));
  assert.equal(new Set(first.map((c) => c.id)).size, 3);

  const nextMilestone = drawDraftChoices([first[0]!.id], 2, 0x2468ace);
  assert.equal(nextMilestone.length, 3);
  assert.equal(new Set(nextMilestone.map((c) => c.id)).size, 3);

  // Exhaust all unique legendary cards; none of them may appear again.
  const uniqueIds = ROGUELITE_CARDS.filter((c) => c.maxStacks === 1).map((c) => c.id);
  for (let m = 1; m <= 10; m++) {
    const draw = drawDraftChoices(uniqueIds, m, 0x9999 + m);
    for (const card of draw) {
      assert.equal(uniqueIds.includes(card.id), false, `Exhausted unique card ${card.id} reappeared`);
    }
  }
});

test("extreme roguelite card stacking stays inside safe mutator bounds and simulates stably", () => {
  // Stack every card 4 times — far beyond any realistic run.
  const extreme: string[] = [];
  for (const card of ROGUELITE_CARDS) {
    for (let i = 0; i < 4; i++) extreme.push(card.id);
  }
  const mut = compileRogueliteMutators(extreme);

  for (const [key, [min, max]] of Object.entries(MUTATOR_BOUNDS)) {
    const val = mut[key as keyof typeof MUTATOR_BOUNDS];
    assert.ok(Number.isFinite(val), `${key} must stay finite`);
    assert.ok(val >= min && val <= max, `${key}=${val} out of bounds [${min}, ${max}]`);
  }

  // Run 2 seconds of fixed-step VehiclePhysics under extreme stacked mutators — zero NaN / divergence.
  const physics = new VehiclePhysics(VEHICLES.rally);
  physics.reset();
  const stats = deriveBuildStats({ engine: 10, suspension: 10, tires: 10, fuel: 10 }, { tire: "slick", mod: "turbo" });
  const gas = { throttle: true, gasHeld: true, brake: false, brakeHeld: false, canDrive: true };
  for (let i = 0; i < 240; i++) {
    physics.solve(GOAL_STEP, gas, stats, { nitro: true, mutators: mut });
    assert.ok(Number.isFinite(physics.car.x) && Number.isFinite(physics.car.y));
    assert.ok(Number.isFinite(physics.car.vx) && Number.isFinite(physics.car.vy));
    assert.ok(Number.isFinite(physics.car.angle) && Number.isFinite(physics.car.omega));
  }
  assert.ok(physics.car.x > 25, "vehicle should advance cleanly under stacked expedition mutators");
});

test("roguelite records update only mapRogueliteBests and remain strictly isolated from pure boards", () => {
  const save = defaultSave();
  assert.equal(settleRogueliteBest(save, "alpine", 1850.9), true);
  assert.equal(save.mapRogueliteBests.alpine, 1850);
  assert.equal(settleRogueliteBest(save, "alpine", 1200), false);
  assert.equal(save.mapRogueliteBests.alpine, 1850);

  // Must never pollute pure records, ghosts, map unlocks, or sprint counters.
  assert.equal(save.best, 0);
  assert.deepEqual(save.mapBests, {});
  assert.deepEqual(save.mapGhosts, {});
  assert.equal(save.unlockedMaps.includes("glacier"), false);
  assert.equal(save.dailyBest, 0);
  assert.equal(save.sprintBestMs, 0);
  assert.deepEqual(save.mapSprintBests, {});
  assert.equal(save.sprintFinishes, 0);
});
