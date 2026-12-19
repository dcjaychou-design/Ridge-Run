# AGENTS.md — Repository Engineering & Agent Contract

This file defines mandatory workspace rules for **Ridge Run (`山脊冲刺`)**. All AI coding agents (Antigravity, Codex, Claude Code, Cursor, Gemini CLI, Copilot, OpenCode, etc.) and automated contributors must follow these rules in every session.

## 1. Project Identity & Invariants

- **Stack**: Modular Vite + strict TypeScript frontend game using procedural Canvas 2D rendering and synthesized Web Audio API. Production builds (`dist/`) deploy statically with `base: "./"` and **zero third-party JS runtime dependencies**. (HTML loads Google Fonts stylesheets with local system font fallback when offline or blocked.)
- **Persistence**: All progress lives locally in browser `localStorage` under `ridge-run-v2` (with legacy `ridge-run-v1` migration and `ridge-run-v2-backup` / `ridge-run-v1-backup` safety backups).
- **Single Sources of Truth**:
  - Physics constants, vehicle geometry/stats, upgrade curves, stunt parameters, and ghost/bounty limits live in `src/constants.ts`. Do not duplicate formulas or specs in UI/docs without verifying against `src/constants.ts`.
  - **Do NOT delete or strip `src/notices.ts`**: the built-in in-game bulletin ("山脊公报") is a core runtime feature rendered on the home screen (`NoticeModal.ts`), separate from `README.md`.
  - Release version identity must stay synchronized across `package.json`, `index.html` (`#noticeVersion`), `src/notices.ts` (top `"update"` entry), and `README.md`.

## 2. Pre-Implementation Engineering Review (Do Not Blindly Execute Suboptimal Prompts)

Never blindly translate a user prompt into code without evaluating root cause, side effects, and architectural quality:

1. **Challenge Flawed Premises Before Editing**:
   - Inspect the live codebase first. If the requested fix only papers over a symptom, breaks an invariant (determinism, daily fairness, `RR2.` wire compatibility, responsive layouts, offline/backup safety, power throttling), or misses a clearly simpler/cleaner architecture, **pause before writing code**.
   - Present a concise engineering assessment comparing the requested approach against your recommended alternative (with concrete trade-offs and affected files), and wait for user alignment.
2. **Surface Adjacent Gaps Constructively**:
   - If analysis reveals closely coupled bugs or missing safeguards in the touched flow, report them clearly rather than silently ignoring them or making unrequested scope leaps.
3. **Clarify Real Ambiguity**:
   - When requirements leave open product choices (balance numbers, UX placement, destructive vs reversible behavior), ask targeted clarifying questions before implementing.

## 3. Read-Before-Edit & Source-Truth Verification

- Never modify modules from memory. Before editing any subsystem, read the target file(s), its callers, and its corresponding test suite(s):

| Subsystem | Core Modules to Inspect | Associated Tests |
| --- | --- | --- |
| Physics, Tuning & Camera | `src/constants.ts`, `src/physics/VehiclePhysics.ts`, `src/physics/terrain.ts`, `src/physics/tuning.ts`, `src/camera.ts` | `tests/physics-camera.test.ts`, `tests/balance.test.ts`, `tests/landing.test.ts` |
| Maps, Biomes, Props, Items & Loops | `src/physics/maps.ts`, `src/physics/terrain.ts`, `src/physics/biomes.ts`, `src/physics/trackProps.ts`, `src/render/PropRenderer.ts`, `src/items.ts`, `src/constants.ts` | `tests/maps-props.test.ts`, `tests/items-biomes.test.ts`, `tests/showcase.test.ts` |
| Ghost, Sprint, Packs & Poster QR | `src/ghost/GhostSystem.ts`, `src/ghost/GhostPack.ts`, `src/daily.ts`, `src/ui/ChallengeController.ts`, `src/ui/PosterGenerator.ts`, `src/ui/QrCode.ts` | `tests/ghost.test.ts`, `tests/qrcode.test.ts`, `tests/sprint-pack.test.ts`, `tests/daily-missions.test.ts` |
| Contracts / Missions | `src/missions.ts`, `src/ui/MissionBoard.ts` | `tests/daily-missions.test.ts`, `tests/ui-performance.test.ts` |
| Persistence & Recovery | `src/storage.ts`, `src/daily.ts` | `tests/storage.test.ts` |
| Game Loop, Render & Audio | `src/main.ts`, `src/game/*.ts`, `src/render/*.ts`, `src/audio/AudioController.ts` | `tests/game-modules.test.ts`, `tests/run-lifecycle.test.ts`, `tests/render-cache.test.ts`, `tests/strata-cache.test.ts`, `tests/showcase.test.ts`, `tests/audio.test.ts` |
| HUD, Modals, Viewport & CSS | `index.html`, `src/style.css`, `src/polish.css`, `src/ui/*.ts` | `tests/ui-performance.test.ts`, `tests/render-cache.test.ts` |
| Releases, Notices & Docs | `package.json`, `package-lock.json`, `index.html`, `src/notices.ts`, `README.md`, `scripts/offline.mjs`, `.github/workflows/deploy.yml` | `tests/docs-sync.test.ts` |

- **Evidence-Based Reporting**: Only cite file paths, symbols, constants, formulas, or command outputs you directly inspected in the current session. Only claim tests/builds pass if executed **after your final edit** with zero failures or skipped assertions.
- **Keep Helpers Shared**: Reuse existing helpers in `src/utils.ts` (`clamp`, `lerp`, `mixHex`, `quantizeHex`, `withAlpha`, `roundRect`) and existing UI/rendering patterns rather than duplicating utilities.
- **No Unapproved Runtime Dependencies**: Keep zero runtime npm dependencies unless explicitly requested.

## 4. Mandatory Skill Workflows (Execute By Task Type)

Agents that natively discover `.agents/skills/` should activate the matching skill; all other Agents **must read the referenced `SKILL.md` file explicitly** before acting:

1. **Before editing code** in physics, rendering/caches, ghosts, daily/challenge modes, persistence, audio, or HUD/modals:
   - Read and follow **[`.agents/skills/subsystem-invariants/SKILL.md`](./.agents/skills/subsystem-invariants/SKILL.md)**.
2. **Before concluding any player-facing change, bugfix, balance tweak, UI update, version bump, or `README.md` / `src/notices.ts` edit**:
   - Read and execute **[`.agents/skills/release-and-docs-sync/SKILL.md`](./.agents/skills/release-and-docs-sync/SKILL.md)**.

## 5. Verification, Reporting & Git Discipline

1. **Mandatory Verification Gate**: Before every local commit (and after final edits), run the full verification suite:
   ```sh
   npm test && npm run build
   ```
   Add or update deterministic tests in `tests/*.test.ts` for behavioral changes, bugfixes, balance adjustments, serialization changes, and doc/notice synchronization.
2. **Incremental Local Commits During Execution; Push Only After Final Confirmation**:
   - **Commit each subtask locally without stopping**: When executing a task (especially multi-step work), complete one self-contained subtask at a time. After running `npm test && npm run build` with zero failures, review the diff and immediately make a local Git commit with a concise English message. Stage only files or hunks belonging to that subtask; leave unrelated work untouched and never create empty commits.
   - **Do not pause between subtasks**: Immediately proceed to the next subtask after each local commit—do not stop mid-task to ask for commit or push confirmation (pause only if blocked, verification/commit fails, or a Section 2 engineering/product ambiguity requires user input).
   - **Report and request push confirmation only at the end**: Once all subtasks for the request are completed and verified, report all local commit hashes created, a brief summary of changes, and verification results, then ask the user to confirm pushing to GitHub. If verification or a commit fails, stop and explain the blocker instead of marking the task complete.
   - **Do not push to GitHub until the user explicitly confirms the push.** A confirmation covers only the commits approved at that point, not future commits. Never create tags, publish releases or edit remote repository metadata without explicit authorization for each action. Ask for these approvals together when applicable.
3. **Every version bump requires a GitHub Release with the offline game** (patch, minor and major):
   - Follow [the release checklist](./.agents/skills/release-and-docs-sync/SKILL.md#6-publish-and-verify-every-version-bump). A push or a green Pages deployment alone is **not** a release. If permission is pending, report the outstanding release step explicitly.
   - After the approved push and successful Pages deployment, tag the exact verified release commit as `vX.Y.Z`, publish a stable **Latest** GitHub Release with Chinese notes and the freshly built `Ridge-Run.html` attachment, and verify both the live version and the public download.
   - Do not retag or republish for follow-up docs, tests or tooling changes that leave the version unchanged.
