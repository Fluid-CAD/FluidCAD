import { PlaneOption } from './plane-bases';
import { keepChip, sourceChip } from './sketch-profiles';
import { consumedReveal } from './consumed-reveal';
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
 * selection itself. The panel owns arming policy and the service owns scene
 * data and the face entity. A slot whose cut may be no plane at all (the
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
  /** The edited statement's own plane text; null in create mode. */
  private keepLabel: string | null = null;
  /** The picked-face chip label the service pushed. */
  private faceLabel: string | null = null;
  /** The picked sketch-edge chip label the service pushed. */
  private sketchEdgeLabel: string | null = null;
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

  /** Fresh create-mode arming: no keep label, the empty pick prompt. */
  reset(): void {
    this.keepLabel = null;
    this.faceLabel = null;
    this.sketchEdgeLabel = null;
    this.pickChips = [];
    this.state = null;
    this.render();
  }

  /**
   * Seed the edited statement's own plane (edit mode): a standard
   * origin-plane literal (`'yz'`) reads as the standard selection itself;
   * anything else stays a verbatim "Current: …" keep. Null means the
   * statement carries no plane.
   */
  seedKeep(label: string | null): void {
    this.keepLabel = label;
    this.faceLabel = null;
    this.sketchEdgeLabel = null;
    this.pickChips = [];
    this.state = this.fallbackState();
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
   * The picked-face chip (the service owns the entity); null clears it —
   * back to the statement's own plane (edit mode), else the prompt.
   */
  setFaceChip(label: string | null): void {
    this.faceLabel = label;
    if (label !== null) {
      this.state = { kind: 'face' };
    } else if (this.state?.kind === 'face') {
      this.state = this.fallbackState();
    }
    this.render();
  }

  /**
   * The picked sketch-line chip (the service owns the pick); null clears it
   * — back to the statement's own cut (edit mode), else the prompt.
   */
  setSketchEdgeChip(label: string | null): void {
    this.sketchEdgeLabel = label;
    if (label !== null) {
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
    if (this.keepLabel === null) {
      return null;
    }
    const standard = this.keepLabel.trim().match(/^['"](xy|xz|yz)['"]$/);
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
      this.slot.setChips([keepChip(this.keepLabel ?? '')]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'standard') {
      this.slot.setChips([{
        label: `${state.plane.toUpperCase()} plane`,
        badge: '●',
        removable: true,
      }]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'plane') {
      this.slot.setChips([sourceChip(state.option, { badge: '●', removable: true })]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'face') {
      this.slot.setChips([{ label: this.faceLabel ?? 'Picked face', badge: '●', removable: true }]);
      this.slot.setPrompt(null);
    } else if (state?.kind === 'sketchEdge') {
      this.slot.setChips([{ label: this.sketchEdgeLabel ?? 'Picked sketch edge', badge: '●', removable: true }]);
      this.slot.setPrompt(null);
    } else {
      this.slot.setChips([]);
      this.slot.setPrompt(this.prompt);
    }
  }
}
