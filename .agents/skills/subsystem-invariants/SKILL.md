---
name: subsystem-invariants
description: >-
  Use before implementing code changes in Ridge Run across vehicle physics, terrain/biomes,
  item pacing, ghost codecs, daily/sprint/pack challenge modes, storage recovery, audio,
  Canvas rendering/caching, or HUD/modals. Prevents cross-module regressions by enumerating
  hidden coupling and invariants.
---

# Ridge Run Subsystem Invariants

Read the relevant section(s) below **before writing code** whenever modifying runtime behavior.

## 1. Vehicle Physics, Live Tuning, Collision & Camera (`src/physics/`, `src/camera.ts`, `src/game/`, `src/main.ts`)

- **Fixed-Step Deterministic Solver**: Physics advances at `GOAL_STEP = 1 / 120` in `main.ts` (`while` accumulator capped at `maxSimSteps = 6` across every render quality tier so 20fps–144fps runs keep real-time parity). Keep force/torque integrations `dt`-scaled and state transitions guarded against `dt === 0`.
- **Live Tuning Fairness Isolation (`src/physics/tuning.ts`, `src/ui/TuningPanel.ts`)**: Live tuning multipliers clamp safely and read through `getLiveTuning()`. Any run started or edited with `isLiveTuningModified() === true` sets `session.runCustomTuned = true` and **must never** overwrite PB, daily/sprint records, or saved/exported ghosts.
- **Rendered Silhouette Must Match Collision Probes**: `chassisPoints` and `roofPoints` in `src/constants.ts` map directly to local vehicle coordinates drawn by `VehicleRenderer.ts`. Whenever editing bodywork geometry or crash thresholds, verify both chassis/roof probe coordinates and ground clearance parity.
- **Wheel-Shared Resistance & Empty Fuel Cutoffs**:
  - Rolling/braking resistance on multi-axle vehicles (`truck` has 3 axles) uses per-wheel shares (`wheelShares`) and shared drivetrain drag — never multiply coasting drag blindly per wheel.
  - Empty fuel (`fuel <= 0`) must disable throttle, reverse torque, nitro cruise thrust, and active engine revving (`canDrive = fuel > 0 && !car.crashed`).
- **Soft-Lock Protection**: Keep `STUCK_RECOVER_TIME` (grounded throttle stall -> `-RESPAWN_FUEL_COST`) and `TIPPED_SETTLE_TIME` -> `physics.forceCrash()` working for high-roll resting states.
- **Showcase Isolation & Camera Linearity**:
  - `HomeShowcase` owns a separate `VehiclePhysics` rig for intro parking; starting a run must never inherit intro pose offsets.
  - Keep `baseScale = viewportWidth / cameraWidth` linear across viewports (`camera.ts`), portrait magnification bounded (`CAMERA_PORTRAIT_MAGNIFICATION = 1.32`), and real-time effective FOV displayed on HUD.

## 2. Biomes, Modular Terrain (v5), Items & Progression (`src/physics/terrain.ts`, `src/physics/biomes.ts`, `src/items.ts`, `src/missions.ts`)

- **Modular C1 Terrain & Seed Determinism**:
  - `CURRENT_TERRAIN_VERSION = 5` is the single live terrain revision (`TERRAIN_SEGMENT_LENGTH = 56`, C1-smooth cubic Hermite spine + analytically C1-zero set-piece profiles: `rolling`, `launch`, `whoops`, `climb`, `basin`, `summitGap`). Keep `heightAt` / `slopeAt` C1-continuous across segment and `2000m` loop boundaries, and keep the launch apron flat up to `TERRAIN_RAMP_START = 7`.
  - `seed = 0` is reserved strictly for the standard mode ridge (`dailySeedFor` and `sprintSeedFor` always return non-zero `uint32`).
  - `generateChunkItems` (`items.ts`) and `profileForStage` (`biomes.ts`) must depend strictly on seeded `mulberry32` + world coordinates (`onWorldSeedChange` invalidates stage hazard caches and `StrataCache`).
- **Item Placement Spacing**:
  - Fuel spawns on evenly spaced even chunks (`chunk >= 2 && (chunk - 2) % FUEL_CHUNK_INTERVAL === 0`, `FUEL_CHUNK_INTERVAL = 6`), decoupled from odd-chunk coin arcs (`chunk % 2 === 1`).
  - Keep non-coin pickups (`fuel`, `magnet`, `nitro`) strictly separated from each other (`> 5.5m`) and clear of coin arcs via `isClear(...)`.
- **Smooth Biome Boundaries**:
  - Never branch visual surface/track geometry discretely on `p.detailStyle` or `p.atmosphere` midpoints. Use continuously interpolated `p.detailMix` (`pine`, `snow`, `rock`, `aurora`), `p.snowCap`, `p.treeAlpha`, and `p.aurora`.
  - Multi-loop (`2000m+`, `cycle >= 1`) stages keep continuous global `stageLabel` (`STAGE 05+`) and loop callouts while keeping `STAGE 01–04` unchanged for loop `0`.
- **Missions**: All 6 `MissionKind`s (`distance`, `flips`, `perfect`, `coins`, `wheelie`, `stage`) must maintain strictly ascending 3-tier `targets` and `rewards`. Settle completed contracts consistently on run end AND restart/home reset.

## 3. Ghost Replay, 800m Sprint, Multi-Ghost Pack & Poster QR (`src/ghost/`, `src/daily.ts`, `src/ui/ChallengeController.ts`, `src/ui/PosterGenerator.ts`, `src/ui/QrCode.ts`)

- **Dual Wire Formats (`RR2.` + `RRQ.`)**:
  - `RR2.` wire v4 carries `terrainVersion = 5`, `duration` (ms), and `modeByte` (`0 = standard`, `1 = daily`, `2 = sprint`); obsolete pre-v5 wire codes are cleanly rejected (`null`).
  - `RRQ.` lightweight QR target codes (`RRQ.s.<veh>.<dist>`, `RRQ.d.<YYYY-MM-DD>.<dist>`, `RRQ.t.<YYYY-MM-DD>.<ms>`) decode into `targetOnly: true` records (`frames: []`). Never persist `targetOnly` records in `localStorage` (`sanitizeGhostRecord` requires `frames.length >= 3`), and skip ghost car playback while still planting the glowing `RIVAL` finish flag and evaluating overtake/win fairness.
  - Compacting past `GHOST_MAX_FRAMES` (1200) doubles `stride` while preserving time alignment (`since`), exact finish coordinates, and peak-distance frame (`GHOST_SHARE_MAX_FRAMES = 240`).
- **Sprint & Multi-Ghost Pack Fairness**:
  - Daily Sprint uses `sprintSeedFor(dateKey) = dailySeedFor("sprint:" + dateKey)`, official vehicle (`dailyVehicleFor`), uniform `Lv.5` (`DAILY_FAIR_LEVEL`), and fixed `SPRINT_DISTANCE = 800`. Lower finish time wins; DNFs never record a sprint time or emit a sprint ghost code.
  - `GhostPack` enforces same-mode / same-seed / same-terrain compatibility across up to `MAX_RIVAL_GHOSTS = 4` rivals, deduplicates identical codes, and serializes packs as `#challenge=...&r=...`.
  - Endless tie fairness compares floored whole metres (`finalDistance > rival.distance`); equal metres are ties, not wins.
  - Across UTC midnight rollovers during an active daily/sprint run, settle coins/result on the pre-rollover board cleanly and transition on next home/reload/restart.
- **Tactical Poster & QR (`PosterGenerator.ts`, `QrCode.ts`)**:
  - Keep `1200×630` layout and Canvas Y-down orientation (`heightAt` increases downward).
  - Render the ISO/IEC 18004 Level-M QR code AFTER `drawFilm(ctx)` using integer-aligned modules and >= 4-module white quiet zone so film grain and social-app JPEG compression never corrupt scan reliability. Do NOT reintroduce brittle PNG `tEXt` steganography.

## 4. Canvas Rendering, Quality Tiers, Caching & Power Budget (`src/render/*.ts`, `src/game/WorldRenderer.ts`, `src/audio/AudioController.ts`, `src/main.ts`)

- **Mobile Performance & Quality Tiers (`RenderQuality.ts`, `TerrainRenderer.ts`, `AtmosphereRenderer.ts`)**:
  - Preserve draw-call batching for gravel chips, grass blades/blossoms, and rock shadow hairlines in `TerrainRenderer.ts`.
  - Honor `rc.quality` (`maxDpr`, `mountainPixelBudget`, `rockStep`, `rockShadows`, `groundGrain`, `gravelEnabled`, `grassSpacing`, `filmGrain`) and `AdaptiveQualityMonitor` step-down when `graphicsQuality === "auto"`.
- **Offscreen Cache Hygiene**:
  - Quantize smoothly fading hex colors (`quantizeHex` in `src/utils.ts`) for cached rasters (`MountainRenderer` layers, `SkyRenderer.cloudCache`).
  - Clear and reuse same-sized offscreen canvases (`clearRect` + reset `globalCompositeOperation = "source-over"`) rather than reassigning `canvas.width`/`height` every rebuild.
  - Keep `MountainRenderer` 4-layer turn-taking refreshes, `StrataCache` 8m tiles / 24-tile LRU, and `SkyRenderer` 20Hz aurora budget intact.
  - Any offscreen sprite containing text/webfonts (`ItemRenderer`, `VehicleRenderer.bodySprites`) must register a `document.fonts.ready` invalidation hook. Animate moving parts (e.g. `drawMotoAntenna`) live rather than baking them into static body sprites.
- **Ghost HUD / Radar Handoff**: `VehicleRenderer.drawGhost` and `JumpFxRenderer.drawGhostRadar` must agree on screen-edge offscreen thresholds (`offscreen`) so partial ghost hulls + nameplates never collide with `◀ / ▶ / ▲ / ▼` edge radar capsules, and multi-ghost packs surface the closest off-screen rival within `GHOST_RADAR_RANGE`.
- **Low-Power Loop & Audio Hygiene**:
  - Drive visual animations with `sceneTime` in `main.ts` so `paused` freezes particles, grass, clouds, and trails in place without advancing/expiring them behind the pause screen.
  - Gate active play overlays (`drawMagnetAura`, `drawFlash`, `drawCallout`) so expired buffs never pulse on `intro` or `over`.
  - Stop continuous `rAF` canvas repaints and mute/suspend `AudioContext` (`setBackgrounded(true)`, zero `engineGain` target `0`) when `document.hidden`, while modal backdrops cover the canvas, when paused, once `over` settles, or under `prefers-reduced-motion: reduce`; wake immediately via `requestSceneRefresh()` and `onOverlayStackChange`.

## 5. HUD, Modals, Viewport, Input & Storage Fault Tolerance (`src/ui/`, `src/game/InputController.ts`, `src/storage.ts`, `src/style.css`, `src/polish.css`)

- **DOM Churn Prevention & Viewport Safety**: Preserve snapshot dirty-checking in `HudController`, visibility-gated DOM writes in `MissionBoard`, and `visualViewport`-driven `--app-top/--app-w/--app-h` sizing in `ViewportController`.
- **HUD Focus & Multi-Touch Safety**: Blur top-right HUD tool buttons on click; guard touch pedals per `pointerId` (`lostpointercapture` / `pointercancel` / `blur`) and suppress `contextmenu` on canvas/pedals. Do not hijack keyboard focus inside form controls (`INPUT`, `TEXTAREA`, `SELECT`, `contentEditable`). Keep restart confirmation (`1.4s` double-tap `R`) active only in `playing`.
- **Toast Hierarchy & Safe Area**: Keep `high > normal > low` toast priority rules and avoid placing in-run toast banners over center gameplay silhouettes or stage chips on short/landscape screens.
- **Storage Hardening**: `loadSave()` / `persistSave()` in `src/storage.ts` must preserve raw primary payload in read-only memory mode whenever storage read is blocked OR corrupt-backup write fails; clamp invalid fields (including `graphicsQuality` and `sprintBestMs`) into `repairedFields` and reject stale ghosts (`bestGhost.distance > save.best`, `dailyGhost.distance > save.dailyBest`, or mismatched `sprintGhost`).
