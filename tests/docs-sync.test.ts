import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_RULESET, CURRENT_TERRAIN_VERSION, RULESET_BACKUP_KEY, VEHICLE_ORDER, VEHICLES } from "../src/constants.ts";
import { CHASE_ENGULF_LIMIT, CHASE_START_OFFSET } from "../src/chase.ts";
import { LIVERIES, LIVERY_ORDER } from "../src/liveries.ts";
import { MAP_ORDER, MAPS } from "../src/physics/maps.ts";
import { MODS, PARTS, TIRES, recommendedParts } from "../src/physics/parts.ts";
import { ROGUELITE_CARDS } from "../src/roguelite.ts";
import { TRIALS } from "../src/trials.ts";
import { LATEST_NOTICE_ID, NOTICES } from "../src/notices.ts";
import { WORKSHOP_MODIFIERS } from "../src/workshop.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readText(relPath: string): string {
  return readFileSync(path.join(ROOT, relPath), "utf8");
}

test("package, lock, manifest, home, bulletin and README stay on the same SemVer release", () => {
  const pkg = JSON.parse(readText("package.json")) as { version: string };
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(readText("package-lock.json"));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(JSON.parse(readText("public/manifest.webmanifest")).version, pkg.version);
  const expectedTag = `v${pkg.version}`;

  const html = readText("index.html");
  const htmlMatch = html.match(/id="noticeVersion"[^>]*>(v\d+\.\d+\.\d+)<\/small>/);
  assert.ok(htmlMatch, "index.html must expose #noticeVersion as vX.Y.Z");
  assert.equal(htmlMatch[1], expectedTag, "index.html #noticeVersion must match package.json");

  const readme = readText("README.md");
  const heroVersion = readme.match(/<strong>当前版本<\/strong>\s*<code>(v\d+\.\d+\.\d+)<\/code>/);
  assert.ok(heroVersion, "README.md hero bar must display current version");
  assert.equal(heroVersion[1], expectedTag, "README.md hero version must match package.json");

  const latestSection = readme.match(/^## 最新动态 · (v\d+\.\d+\.\d+)（\d{4}-\d{2}-\d{2}）/m);
  assert.ok(latestSection, "README.md must keep a latest highlights section matching ## 最新动态 · vX.Y.Z（YYYY-MM-DD）");
  assert.equal(latestSection[1], expectedTag, "README.md latest release heading must match package.json");

  const topNotice = NOTICES[0];
  assert.ok(topNotice, "NOTICES must not be empty");
  assert.equal(LATEST_NOTICE_ID, topNotice.id);
  assert.equal(topNotice.category, "update");
  assert.equal(topNotice.version, expectedTag, "Top notice entry must match package.json version");
  assert.ok(readme.includes(`## 最新动态 · ${expectedTag}（${topNotice.date}）`));
  assert.equal(topNotice.id, `update-${expectedTag}`, "Top notice id must follow update-vX.Y.Z");
});

test("src/notices.ts maintains clean player-facing structure and single pinned release", () => {
  const seenIds = new Set<string>();
  const pinnedUpdates = NOTICES.filter((entry) => entry.category === "update" && entry.pinned);
  assert.equal(pinnedUpdates.length, 1, "Exactly one update notice (the latest) should be pinned");
  assert.equal(pinnedUpdates[0]!.id, NOTICES[0]!.id);

  for (const entry of NOTICES) {
    assert.ok(entry.id.trim().length > 0);
    assert.equal(seenIds.has(entry.id), false, `Duplicate notice id: ${entry.id}`);
    seenIds.add(entry.id);
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.title.trim().length >= 4, `Notice ${entry.id} title is too short`);
    assert.ok(entry.summary.trim().length >= 10, `Notice ${entry.id} summary is too short`);
    assert.ok(entry.items.length >= 2, `Notice ${entry.id} must list structured bullet items`);
    for (const item of entry.items) {
      assert.ok(["new", "tune", "fix", "event"].includes(item.tone), `Invalid tone on ${entry.id}`);
      assert.equal(item.tag, item.tone.toUpperCase(), `Tag/tone mismatch on ${entry.id}`);
      assert.ok(item.text.trim().length >= 8);
    }
  }

  const latest = NOTICES[0]!;
  assert.ok(latest.title.length <= 24, `Latest update title too long (${latest.title.length} > 24)`);
  assert.ok(latest.summary.length >= 12);
  assert.ok(latest.summary.length <= 100, `Latest update summary too long (${latest.summary.length} > 100)`);
  assert.ok(latest.items.length >= 3 && latest.items.length <= 4, "Latest release notice must keep 3-4 scannable items");
  for (const item of latest.items) {
    assert.match(item.text, /^[一-龥]{4,6}：.+/);
    assert.equal(
      /\.(?:ts|css|html)\b|\/src\//i.test(item.text),
      false,
      `Latest player notice item must avoid raw code file paths: ${item.text}`,
    );
  }
});

test("README.md directory tree and agent guidance paths exist on disk", () => {
  const readme = readText("README.md");
  const requiredAnchors = [
    "AGENTS.md",
    "CLAUDE.md",
    ".agents/skills/release-and-docs-sync/SKILL.md",
    ".agents/skills/subsystem-invariants/SKILL.md",
    "public/icon.svg",
    "public/manifest.webmanifest",
    "src/notices.ts",
    "src/constants.ts",
    "tests/docs-sync.test.ts",
  ];
  for (const rel of requiredAnchors) {
    assert.equal(existsSync(path.join(ROOT, rel)), true, `Missing required file: ${rel}`);
  }

  const treeBlock = readme.match(/```text\n([\s\S]*?)```/);
  assert.ok(treeBlock, "README.md must include an engineering directory tree");
  const baseNames = treeBlock[1]!
    .split("\n")
    .flatMap((line) => line.replace(/#.*/, "").replace(/^[\s│├└─]+/, "").trim().split(/\s+\/\s+/))
    .filter((entry) => /\.(?:ts|css|html|json|md|mjs|svg|webmanifest)$/.test(entry));

  assert.ok(baseNames.includes("AGENTS.md"));
  assert.ok(baseNames.includes("CLAUDE.md"));
  assert.ok(baseNames.includes("docs-sync.test.ts"));
  for (const dir of ["src", "tests"]) {
    for (const file of readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })) {
      if (/\.(?:ts|mjs|css)$/.test(file)) assert.ok(treeBlock[1]!.includes(path.basename(file)), `Missing ${file} in README`);
    }
  }
});

test("the latest offline download matches the build output and release checklist", () => {
  const pkg = JSON.parse(readText("package.json"));
  assert.equal(pkg.scripts.offline, "node scripts/offline.mjs");
  const output = readText("scripts/offline.mjs").match(/writeFile\("(\.artifacts\/[^"/]+\.html)"/);
  assert.ok(output, "offline build must emit an HTML attachment");
  const asset = path.basename(output[1]!);
  const url = `https://github.com/dcjaychou-design/Ridge-Run/releases/latest/download/${asset}`;
  assert.ok(readText("README.md").includes(`href="${url}"`));
  const runbook = readText(".agents/skills/release-and-docs-sync/SKILL.md");
  assert.ok(runbook.includes(output[1]!));
  assert.ok(runbook.includes(url));
});

test("player docs describe the live courses, explicit QR maps and backup key", () => {
  const readme = readText("README.md");
  for (const id of MAP_ORDER) {
    const map = MAPS[id];
    const row = readme.split("\n").find(line => line.startsWith(`| ${map.name} \`${id}\``));
    assert.ok(row?.includes(map.stages.join(" → ")), `Missing progression: ${id}`);
    const requirement = map.unlockMedals ? `\`${map.unlockMedals}\` 枚考核奖牌` : `\`${map.unlockBest}m\``;
    assert.ok(row?.includes(map.unlockCoins ? `${requirement} / \`${map.unlockCoins}\` 金币` : "初始开放"));
  }
  assert.ok(readme.includes(`CURRENT_RULESET = ${CURRENT_RULESET}`));
  assert.ok(readme.includes(RULESET_BACKUP_KEY));
  assert.ok(readme.includes(`Wire v5 / Terrain v${CURRENT_TERRAIN_VERSION}`));
  for (const mode of ["s", "d", "t"]) assert.ok(readme.includes(`RRQ.${mode}.<mapId>.`));
  assert.ok(readText("index.html").includes("自动氮气辅助"));
  assert.ok(JSON.parse(readText("public/manifest.webmanifest")).description.includes("十张独立地图"));
});

test("player tables match the garage unlock prices, vehicle specs and official loan kits", () => {
  const lines = readText("README.md").split("\n");
  for (const id of VEHICLE_ORDER) {
    const vehicle = VEHICLES[id];
    const row = lines.find(line => line.startsWith(`| \`#${vehicle.number}\` ${vehicle.name} |`));
    assert.ok(row, `Missing vehicle: ${id}`);
    const best = vehicle.unlockMap ? `${MAPS[vehicle.unlockMap].name}常规最佳` : "个人最佳";
    const free = vehicle.unlockMedals ? `累计 \`${vehicle.unlockMedals}\` 枚考核奖牌` : `${best} \`${vehicle.unlockBest}m\``;
    assert.ok(row.includes(vehicle.unlockCoins ? `\`${vehicle.unlockCoins}\` 金币或${free}` : "初始解锁"), id);
    assert.ok(row.includes(`质量 \`${vehicle.mass}\``));
    assert.ok(row.includes(`引擎 \`${vehicle.engineBase} N\``));
    assert.ok(row.includes(`\`${vehicle.topSpeed} m/s\` 基准`));
  }
  for (const id of [...TIRES, ...MODS]) {
    const { name, cost, unlock } = PARTS[id];
    const row = lines.find(line => line.includes(`| ${name} |`) && /^\| (轮胎|模组) \|/.test(line));
    assert.ok(row, `Missing part: ${id}`);
    assert.ok(row.endsWith(cost ? `\`${cost}\` 金币 |` : "默认 |"), `Incorrect price: ${id}`);
    if (unlock) assert.ok(row.split("|").at(-2)!.includes(`\`${unlock.target}`), `Incorrect threshold: ${id}`);
  }
  for (const id of MAP_ORDER) {
    const { tire, mod } = recommendedParts(id);
    const row = `| ${MAPS[id].name} | ${PARTS[tire].name} | ${PARTS[mod].name} |`;
    assert.ok(lines.includes(row), `Incorrect official kit: ${id}`);
  }
});

test("workshop guide preserves every numbered flag, challenge format and borrowing boundary", () => {
  const guide = readText("README.md");
  for (const { bit, name } of WORKSHOP_MODIFIERS) {
    assert.ok(guide.includes(`| ${bit} | ${name} |`), `Missing workshop bit ${bit}: ${name}`);
  }
  assert.ok(guide.includes("RRQ.w.<mapCode>.<vehCode>.<seed36>.<mut36>.<score>"));
  assert.ok(guide.includes("所有图车均可临时借用"));
  assert.ok(guide.includes("不推进悬赏与解锁"));
  const html = readText("index.html");
  assert.match(html, /id="workshopBtn"[^>]*aria-controls="workshopOverlay"/);
  assert.ok(html.includes('<link rel="stylesheet" href="/src/workshop.css">'));
});

test("v6.2 docs reflect 24 trials, 4 honor liveries, 24 roguelite cards, storm chase and save fields", () => {
  const readme = readText("README.md");
  assert.equal(TRIALS.length, 24);
  assert.equal(LIVERY_ORDER.length, 4);
  assert.equal(ROGUELITE_CARDS.length, 24);
  assert.equal(PARTS.cage.unlock?.target, 5);

  assert.ok(readme.includes("24 关驾照考核"));
  assert.ok(readme.includes("24 张分档词条卡"));
  assert.ok(readme.includes(`${CHASE_START_OFFSET}m`));
  assert.ok(readme.includes(`${CHASE_ENGULF_LIMIT}s`));
  for (const id of LIVERY_ORDER) {
    assert.ok(readme.includes(`${LIVERIES[id].name} \`${id}\``), `Missing livery in README: ${id}`);
  }
  for (const field of [
    "trialMedals",
    "unlockedLiveries",
    "equippedLivery",
    "mapRogueliteBests",
    "mapChaseBests",
  ]) {
    assert.ok(readme.includes(`\`${field}\``), `Missing v6.2 save field in README: ${field}`);
  }
});
