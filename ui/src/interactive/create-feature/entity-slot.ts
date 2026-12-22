import { PickChips } from './pick-chips';
import { PickSlot, type PickSlotChip } from '../pick-slot';

/** A picked-entity slot's state, `keep` included (edit mode only). */
export type EntitySlotSelection = { kind: 'picked' } | { kind: 'keep' };

/**
 * The single picked-entity slot the face-consuming dialogs share (extrude's
 * up-to-face target, wrap's target face, helix's cylindrical face): one chip
 * for the pick the service owns, the edited statement's own target — kept
 * as written, its chip reading as a pick of the same thing would once the
 * service says what it is ({@link setKeptChip}) — or the pick prompt. The
 * panel owns arming policy; the service owns the entity and pushes/clears
 * its chip.
 */
export class EntitySlotControl {
  /** The slot was clicked — the panel arms it as the pick target. */
  onArm?: () => void;
  /** The picked chip's ✕ — the service owns the entity. With
   * `keepRemovable`, also the keep chip's ✕; the owner tells them apart by
   * its own state (a live pick means the picked chip was showing). */
  onRemove?: () => void;

  private readonly slot: PickSlot;
  private readonly prompt: string;
  /** Slots whose statement argument is droppable (a text path) offer the ✕
   * on the keep chip too; the default keeps it un-removable. */
  private readonly keepRemovable: boolean;
  /** The pick's chip, as the service reads it (it owns the entity), or null. */
  private pickedChip: PickSlotChip | null = null;
  /** Edit mode: the statement's own target as written; null when it has none. */
  private keepText: string | null = null;
  /** Edit mode: how the statement's own target reads, as a pick of the same thing would; null while the scene cannot name it. */
  private keptChip: PickSlotChip | null = null;

  constructor(host: HTMLElement, opts: { label: string; prompt: string; keepRemovable?: boolean }) {
    this.prompt = opts.prompt;
    this.keepRemovable = opts.keepRemovable === true;
    this.slot = new PickSlot(host, { label: opts.label, multiple: false });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = () => this.onRemove?.();
    this.render();
  }

  /** Fresh create-mode arming: no keep, no pick, the prompt. */
  reset(): void {
    this.keepText = null;
    this.keptChip = null;
    this.pickedChip = null;
    this.render();
  }

  /**
   * Seed the edited statement's own target (edit mode); null or '' means the
   * statement carries none.
   */
  seedKeep(text: string | null): void {
    this.keepText = text || null;
    this.keptChip = null;
    this.pickedChip = null;
    this.render();
  }

  /**
   * Edit mode: how the statement's own target reads — the chip a pick of the
   * same thing would wear — once the engine resolved it and the scene names
   * it; null shows it as written.
   */
  setKeptChip(chip: PickSlotChip | null): void {
    this.keptChip = chip;
    this.render();
  }

  /**
   * The pick's chip (the service owns the entity, and says how it reads);
   * null clears it — back to the statement's own target (edit mode), else
   * the prompt.
   */
  setChip(chip: PickSlotChip | null): void {
    this.pickedChip = chip;
    this.render();
  }

  selection(): EntitySlotSelection | null {
    if (this.pickedChip !== null) {
      return { kind: 'picked' };
    }
    if (this.keepText !== null) {
      return { kind: 'keep' };
    }
    return null;
  }

  /** Mark the slot as the live pick target (the primary border). */
  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  private render(): void {
    if (this.pickedChip !== null) {
      this.slot.setChips([{ ...this.pickedChip, badge: '●', removable: true }]);
      this.slot.setPrompt(null);
    } else if (this.keepText !== null) {
      this.slot.setChips([PickChips.own(this.keepText, this.keptChip, { badge: '●', removable: this.keepRemovable })]);
      this.slot.setPrompt(null);
    } else {
      this.slot.setChips([]);
      this.slot.setPrompt(this.prompt);
    }
  }
}
