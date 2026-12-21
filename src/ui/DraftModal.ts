import { ARCHETYPE_META, RARITY_META, type RogueliteCard } from "../roguelite";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

/**
 * 500m Roguelite supply-station 3-of-N card draft overlay.
 * Supports instant 1 / 2 / 3 hotkeys or single-tap selection for < 2s turnaround.
 */
export class DraftModal {
  private readonly root = byId("draftOverlay");
  private readonly title = byId("draftTitle");
  private readonly subtitle = byId("draftSubtitle");
  private readonly list = byId("draftCards");
  private readonly deckBar = byId("draftDeckSummary");

  private choices: RogueliteCard[] = [];
  private onPick: ((card: RogueliteCard) => void) | null = null;

  get isOpen(): boolean {
    return isOverlayOpen(this.root);
  }

  open(
    milestoneMetres: number,
    choices: RogueliteCard[],
    pickedNames: readonly string[],
    onPick: (card: RogueliteCard) => void,
  ): void {
    this.choices = choices;
    this.onPick = onPick;
    this.title.textContent = `${milestoneMetres}m 补给站整备`;
    this.subtitle.textContent = "按键盘 1 / 2 / 3 或直接点击卡片秒选，选完立刻无缝恢复全速！";
    this.deckBar.textContent = pickedNames.length > 0
      ? `已装配词条（${pickedNames.length}）：${pickedNames.join(" · ")}`
      : "首个补给站 · 开启你的远征流派构筑";

    this.list.innerHTML = "";
    let firstButton: HTMLButtonElement | undefined;
    choices.forEach((card, index) => {
      const rarity = RARITY_META[card.rarity];
      const arch = ARCHETYPE_META[card.archetype];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `draft-card draft-card--${card.rarity}`;
      btn.dataset.cardId = card.id;
      btn.style.setProperty("--rarity", rarity.color);
      btn.style.setProperty("--arch", arch.color);
      btn.innerHTML = `
        <div class="draft-card-top">
          <kbd class="draft-key">${index + 1}</kbd>
          <span class="draft-rarity">${rarity.label}</span>
          <span class="draft-arch">${arch.label}</span>
        </div>
        <strong>${card.name}</strong>
        <small class="draft-en">${card.english}</small>
        <p class="draft-effect">${card.effect}</p>
        ${card.tradeoff ? `<p class="draft-tradeoff">代价：${card.tradeoff}</p>` : ""}
      `;
      btn.addEventListener("click", () => this.selectIndex(index));
      if (index === 0) firstButton = btn;
      this.list.appendChild(btn);
    });

    openOverlay(this.root, firstButton);
  }

  selectIndex(index: number): boolean {
    if (!this.isOpen) return false;
    const card = this.choices[index];
    if (!card) return false;
    const handler = this.onPick;
    this.choices = [];
    this.onPick = null;
    closeOverlay(this.root);
    handler?.(card);
    return true;
  }

  close(): void {
    if (!this.isOpen) return;
    this.choices = [];
    this.onPick = null;
    closeOverlay(this.root);
  }
}
