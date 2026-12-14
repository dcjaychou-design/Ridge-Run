import type { AudioController } from "../audio/AudioController";
import { BIOME_PERIOD, STAGE_LENGTH } from "../constants";
import { stageInfoAt } from "../physics/biomes";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

const PAGES = { guide: "驾驶手册", missions: "悬赏任务", settings: "驾驶设置" };

/** Presentation only: a scenic preview has no access to seeds or live progress. */
export class TitleScreen {
  private readonly pit = byId("pitOverlay");
  private readonly closeBtn = byId("pitCloseBtn");
  private readonly title = byId("pitTitle");
  private readonly name = byId("previewName");
  private readonly stage = byId("previewStage");
  private preview = 0;
  private readonly audio: AudioController;
  private readonly refresh: () => void;

  constructor(audio: AudioController, refresh: () => void, syncMissions: () => void) {
    this.audio = audio;
    this.refresh = refresh;
    byId("prevStageBtn").addEventListener("click", () => this.move(-1));
    byId("nextStageBtn").addEventListener("click", () => this.move(1));
    for (const [id, title] of Object.entries(PAGES)) {
      byId(`${id}Btn`).addEventListener("click", () => {
        audio.ensure();
        audio.select();
        this.title.textContent = title;
        for (const page of Object.keys(PAGES)) byId(`${page}Panel`).hidden = page !== id;
        byId("pitSheet").scrollTop = 0;
        openOverlay(this.pit, this.closeBtn);
        if (id === "missions") syncMissions();
      });
    }
    this.closeBtn.addEventListener("click", () => this.close());
    this.pit.addEventListener("click", (event) => {
      if (event.target === this.pit) this.close();
    });
    for (const id of ["homeMuteBtn", "settingsMuteBtn"]) {
      byId(id).addEventListener("click", () => {
        audio.toggleMuted();
        if (!audio.muted) audio.select();
      });
    }
  }

  get isOpen(): boolean { return isOverlayOpen(this.pit); }

  close(): void { closeOverlay(this.pit); }

  get previewDistance(): number {
    // Sample mid-stage rather than a seam with two different palettes.
    return this.preview + STAGE_LENGTH / 2;
  }

  private move(direction: number): void {
    this.preview = (this.preview + direction * STAGE_LENGTH + BIOME_PERIOD) % BIOME_PERIOD;
    const stage = stageInfoAt(this.preview);
    this.name.textContent = stage.name;
    this.stage.textContent = stage.stageLabel;
    this.audio.ensure();
    this.audio.select();
    this.refresh();
  }
}
