import { PlaneOption } from './plane-bases';
import { consumedReveal } from './consumed-reveal';
import { PickChips } from './pick-chips';
import { PickSlot, type PickSlotChip } from '../pick-slot';


export type StandardPlane = 'xy' | 'xz' | 'yz';

/**
 * A mirror-plane slot's state: a standard origin plane (its viewport quad),
 * an existing plane feature, a picked face (the service owns the entity), or
 * — edit mode only — the statement's own plane expression kept verbatim.
 */
export type PlaneSelection =
  | { kind: 'standard'; plane: StandardPlane }
  | { kind: 'plane'; option: PlaneOption }
  | { kind: 'face' }
  /** A picked sketched edge seeding the cut — a line's plane or a curve's sheet (the split's cut; the service owns the pick). */
  | { kind: 'sketchEdge' }
  /** The owner's picks of a cut that is no plane — a surface or a curve, whole or as faces or edges (the split's); one chip each. */
  | { kind: 'picks' }
  | { kind: 'keep' };

/**
 * The plane picker mirroring {@link AxisSlotControl} for plane-consuming
 * slots: a single-chip PickSlot owning the {@link PlaneSelection} state
 * machine. Standard planes arrive programmatically (their viewport quads,
 * not quick buttons); a standard literal like `'yz'` seeds as the standard
 * selection itself, and any other plane of an edited statement reads as a
 * pick of the same thing would ({@link setKeptChip}), still kept as written.
 * The panel owns arming policy and the service owns scene data and the face
 * entity. A slot whose cut may be no plane at all (the
 * split's: a surface, a curve) shows its owner's picks of one as chips of
 * their own, several in a list ({@link setPickChips}).
 */
export class PlaneSlotControl {
  /** The slot was clicked — the panel arms it as the pick target. */
  onArm?: () => void;
  /** A gesture changed the selection (the chip's ✕). */
  onChange?: () => void;
  /** The selection left face mode via a gesture — the service drops the entity. */
  onModeChange?: () => void;
  /** The ✕ of the pick chip at `index` (the `picks` mode) — the owner takes that pick out and pushes the chips left. */
  onRemovePick?: (index: number) => void;

  private readonly slot: PickSlot;
  private state: PlaneSelection | null = null;
  /** The edited statement's own plane as written; null in create mode. */
  private keepText: string | null = null;
  /** Edit mode: how the statement's own plane reads, as a pick of the same thing would; null while the scene cannot name it. */
  private keptChip: PickSlotChip | null = null;
  /** The picked face's chip, as the service reads it. */
  private faceChip: PickSlotChip | null = null;
  /** The picked sketch edge's chip, as the service reads it. */
  private sketchEdgeChip: PickSlotChip | null = null;
  /** The pick chips the owner pushed (the `picks` mode). */
  private pickChips: PickSlotChip[] = [];
  /** The empty slot's prompt. */
  private prompt: string;

  constructor(private readonly slotHost: HTMLElement, opts: { label?: string; prompt?: string } = {}) {
    this.prompt = opts.prompt ?? 'Pick a plane or face';

    this.slot = new PickSlot(slotHost, { label: opts.label ?? 'Plane', multiple: false });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      if (this.state?.kind === 'picks') {
        // One pick of several goes: the owner says what is left.
        this.onRemovePick?.(index);
        this.onChange?.();
        return;
      }
      // Create mode: back to the prompt; edit mode: back to the statement's
      // own plane (a re-pick is undone, never the plane itself).
      this.state = this.fallbackState();
      this.render();
      this.onModeChange?.();
      this.onChange?.();
    };
    this.render();
  }

  get selection(): PlaneSelection | null {
    return this.state;
  }

  /** What the empty slot asks for, as its owner's option now says (the split's tab). */
  setPrompt(prompt: string): void {
    this.prompt = prompt;
    this.render();
  }

  /** Fresh create-mode arming: nothing kept, the empty pick prompt. */
  reset(): void {
    this.keepText = null;
    this.keptChip = null;
    this.faceChip = null;
    this.sketchEdgeChip = null;
    this.pickChips = [];
    this.state = null;
    this.render();
  }

  /**
   * Seed the edited statement's own plane (edit mode): a standard
   * origin-plane literal (`'yz'`) reads as the standard selection itself;
   * anything else is kept as written, its chip reading as what it names
   * once the service says so ({@link setKeptChip}). Null means the statement
   * carries no plane.
   */
  seedKeep(text: string | null): void {
    this.keepText = text;
    this.keptChip = null;
    this.faceChip = null;
    this.sketchEdgeChip = null;
    this.pickChips = [];
    this.state = this.fallbackState();
    this.render();
  }

  /**
   * Edit mode: how the statement's own plane reads — the chip a pick of the
   * same plane statement or face would wear — once the engine resolved it
   * and the scene names it; null shows it as written. No events fire.
   */
  setKeptChip(chip: PickSlotChip | null): void {
    this.keptChip = chip;
    this.render();
  }

  /**
   * Refresh the offered plane features after a re-render, keeping the
   * current choice when the same statement is still offered (matched by
   * source location). A choice that vanished falls back to the statement's
   * own plane in edit mode, or to the pick prompt.
   */
  setOptions(planes: PlaneOption[]): void {
    if (this.state?.kind === 'plane') {
      const prev = this.state.option;
      const match = planes.find(o => o.filePath === prev.filePath && o.line === prev.line);
      this.state = match ? { kind: 'plane', option: match } : this.fallbackState();
    }
    this.render();
  }

  /** A plane feature picked in 3D or the timeline; no events fire. */
  selectOption(option: PlaneOption): void {
    this.state = { kind: 'plane', option };
    this.render();
  }

  /** An origin-plane quad picked in the viewport; no events fire. */
  selectStandard(plane: StandardPlane): void {
    this.state = { kind: 'standard', plane };
    this.render();
  }

  /**
   * The picked face's chip (the service owns the entity, and says how it
   * reads); null clears it — back to the statement's own plane (edit mode),
   * else the prompt.
   */
  setFaceChip(chip: PickSlotChip | null): void {
    this.faceChip = chip;
    if (chip !== null) {
      this.state = { kind: 'face' };
    } else if (this.state?.kind === 'face') {
      this.state = this.fallbackState();
    }
    this.render();
  }

  /**
   * The picked sketch line's chip (the service owns the pick, and says how
   * it reads); null clears it — back to the statement's own cut (edit mode),
   * else the prompt.
   */
  setSketchEdgeChip(chip: PickSlotChip | null): void {
    this.sketchEdgeChip = chip;
    if (chip !== null) {
      this.state = { kind: 'sketchEdge' };
    } else if (this.state?.kind === 'sketchEdge') {
      this.state = this.fallbackState();
    }
    this.render();
  }

  /**
   * The owner's picks of a cut that is no plane, one chip each (the owner
   * holds the picks); none — an empty list or null — clears them, back to
   * the statement's own (edit mode), else the prompt.
   */
  setPickChips(chips: PickSlotChip[] | null): void {
    this.pickChips = chips ?? [];
    if (this.pickChips.length > 0) {
      this.state = { kind: 'picks' };
    } else if (this.state?.kind === 'picks') {
      this.state = this.fallbackState();
    }
    this.render();
  }

  /** Mark the slot as the live pick target (the primary border). */
  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** The statement-plane state a cleared slot reverts to; null in create mode. */
  private fallbackState(): PlaneSelection | null {
    if (this.keepText === null) {
      return null;
    }
    const standard = this.keepText.trim().match(/^['"](xy|xz|yz)['"]$/);
    if (standard) {
      return { kind: 'standard', plane: standard[1] as StandardPlane };
    }
    return { kind: 'keep' };
  }

  /** The slot: one chip (the chosen plane), the owner's picks, or the pick prompt. */
  private render(): void {
    const state = this.state;
    // A consumed plane picked here is drawn for as long as the slot holds it.
    consumedReveal.set(this, this.slotHost, state?.kind === 'plane' && state.option.consumer ? state.option : null);
    // Several picks sit in the list box; one reads as any other single chip.
    const several = state?.kind === 'picks' && this.pickChips.length > 1;
    this.slot.setMultiple(several);
    if (state?.kind === 'picks') {
      this.slot.setChips(several ? this.pickChips : this.pickChips.map(chip => ({ ...chip, badge: '●' })));
      this.slot.setPrompt(null);
    } else if (state?.kind === 'keep') {
      this.slot.setChips([PickChips.own(this.keepText ?? '', this.keptChip, { badge: '●', removable: false })]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'standard') {
      this.slot.setChips([{
        label: `${state.plane.toUpperCase()} plane`,
        badge: '●',
        removable: true,
      }]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'plane') {
      this.slot.setChips([PickChips.statement(state.option, { badge: '●', removable: true })]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'face') {
      this.slot.setChips([{ ...(this.faceChip ?? PickChips.written('Face')), badge: '●', removable: true }]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'sketchEdge') {
      this.slot.setChips([{ ...(this.sketchEdgeChip ?? PickChips.written('Sketch edge')), badge: '●', removable: true }]);
      this.slot.setPrompt(null);
    } else {
      this.slot.setChips([]);
      this.slot.setPrompt(this.prompt);
    }
  }
}
