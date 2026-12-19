import type { AudioController } from "../audio/AudioController";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

const PAGES = { guide: "驾驶手册", missions: "悬赏任务", settings: "驾驶设置" };

/** Shared guide, contracts and driving settings sheet. */
export class TitleScreen {
  private readonly pit = byId("pitOverlay");
  private readonly closeBtn = byId("pitCloseBtn");
  private readonly title = byId("pitTitle");
  constructor(audio: AudioController, syncMissions: () => void) {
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
}
