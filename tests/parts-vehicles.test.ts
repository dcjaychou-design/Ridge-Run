import test from "node:test";
import assert from "node:assert/strict";
import { defaultSave } from "../src/storage.ts";
import { equipPart, partCost, recommendedParts } from "../src/physics/parts.ts";

test("unlock once across vehicles, switch freely and keep each build independent", () => {
  const save = defaultSave();
  save.coins = 500;
  assert.equal(equipPart(save, "moto", "cage"), false);
  assert.equal(equipPart(save, "rally", "cage"), true);
  assert.equal(save.coins, 0);
  assert.equal(equipPart(save, "rally", "cage"), false);
  assert.equal(equipPart(save, "rally", "turbo"), false);
  save.unlockedVehicles.push("moto");
  assert.equal(equipPart(save, "moto", "cage"), true);
  assert.equal(equipPart(save, "rally", "standard"), true);
  assert.equal(save.equippedParts.moto.mod, "cage");
  assert.equal(save.equippedParts.rally.mod, "standard");
  assert.equal(save.unlockedParts.filter(id => id === "cage").length, 1);
});

test("free unlocks require their own map, career or finish thresholds", () => {
  const save = defaultSave();
  save.best = 9999;
  save.mapBests = { glacier: 499, canyon: 499, cavern: 599 };
  save.totalDistance = 4999;
  save.completedMissions = 14;
  save.sprintFinishes = 2;
  const ids = ["studs", "mud", "wing", "tank", "turbo", "slick"] as const;
  assert.deepEqual(ids.map(id => partCost(save, id)), [300, 300, 450, 400, 550, 450]);
  save.mapBests = { glacier: 500, canyon: 500, cavern: 600 };
  save.totalDistance++; save.completedMissions++; save.sprintFinishes++;
  for (const id of ids) assert.equal(equipPart(save, "rally", id), true);
  assert.equal(save.coins, 0);
  const loan = recommendedParts("glacier");
  loan.tire = "stock";
  assert.equal(recommendedParts("glacier").tire, "studs");
});
