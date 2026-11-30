import type { SceneObjectRender } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { hasCurve, hasSolid, hasSurface } from '../../helpers/scene-utils';
import { ResultKindControl, type FeatureOp, type OpTabs, type ResultKind, type ResultKindEffect } from './panel-controls';
import type { SketchSlotControl } from './sketch-slot';
import { SurfaceProfilePicker, type KeptProfileKind } from './surface-profile-picker';
import { SurfaceProfileSlot } from './surface-profile-slot';

/** What a {@link ProfileKindControl} is built over: its hosts, the dialog's sketch slot and the controls only a solid has. */
export type ProfileKindParts = ConstructorParameters<typeof ResultKindEffect>[0] & {
  /** The Solid / Surface row's host, a `<div data-role="kind-tabs" class="join w-full">` above the operation row. */
  tabsHost: HTMLElement;
  /** The host of the surface's profile slot, beside the sketch slot's. */
  slotHost: HTMLElement;
  /** The dialog's sketch slot: the profile of a solid. */
  sketches: SketchSlotControl;
  /** The operation row, whose host (`opTabsHost`) Surface parks. */
  opTabs: OpTabs;
  /**
   * Whether one edge of a body selected alone before the tool was opened is
   * the profile of a surface (the default), or may be meant for another slot
   * of the dialog — a revolve's axis — and so opens it as usual.
   */
  loneEdgeIsProfile?: boolean;
  /**
   * Whether what was selected before the tool was opened is sorted by
   * whether it is open, for a dialog with a path slot (a sweep's): what is
   * open — a helix, an open curve, edges of a body in one open chain, a lone
   * edge — is the path, which {@link ProfileKindControl.open} hands back for
   * that slot, and what is closed the profile. Off (the default), the whole
   * selection is the profile.
   */
  openSelectionIsPath?: boolean;
};

/**
 * What a profile dialog's service hears back when its tool is opened: the
 * selection the user made before (the viewer's selection, which the page
 * captures and clears as any dialog opens), handed to the panel's `show()`
 * and from there to {@link ProfileKindControl.open}.
 */
export type ProfileDialogSeed = { seed: SelectedEntity[] };

/**
 * The result kind of a dialog that sweeps one profile (extrude, revolve,
 * sweep), whole: the Solid / Surface row and what each kind shows
 * ({@link ResultKindControl}), the profile of a surface beside the dialog's
 * sketch slot ({@link SurfaceProfileSlot}), and, in edit mode, what the
 * statement's own profile is. The panel builds one over its hosts and the
 * controls only a solid has, and then:
 *
 * - `show()` calls {@link open} with the selection made before the tool
 *   was opened, `showEdit()` calls {@link openEdit} with the parsed
 *   statement;
 * - `syncControls()` calls {@link apply} after its own rules for the scope
 *   row and the thin control, before anything reads them back;
 * - `values()` writes the operation through {@link op} and spreads
 *   {@link flag} into what it returns.
 *
 * Its service routes the gestures into {@link slot} through a
 * {@link SurfaceProfilePicker}, tells it what the engine says the kept
 * profile is ({@link setKept}), and asks {@link keptRefusal} before it
 * sends an edit.
 */
export class ProfileKindControl {
  /** The user chose the other kind. */
  onChange?: () => void;

  /** The profile of a surface, shown in the sketch slot's place while Surface is. */
  readonly slot: SurfaceProfileSlot;
  private readonly control: ResultKindControl;
  private readonly sketches: SketchSlotControl;
  private readonly opTabs: OpTabs;
  private readonly loneEdgeIsProfile: boolean;
  private readonly openSelectionIsPath: boolean;
  /** Edit mode: what the statement's own profile is, once the engine resolved it; null while not known. */
  private kept: KeptProfileKind = null;

  constructor(parts: ProfileKindParts) {
    const { tabsHost, slotHost, sketches, opTabs, loneEdgeIsProfile, openSelectionIsPath, ...effect } = parts;
    this.sketches = sketches;
    this.opTabs = opTabs;
    this.loneEdgeIsProfile = loneEdgeIsProfile ?? true;
    this.openSelectionIsPath = openSelectionIsPath === true;
    this.slot = new SurfaceProfileSlot(slotHost, sketches);
    this.control = new ResultKindControl(tabsHost, effect);
    this.control.onChange = () => this.onChange?.();
  }

  get kind(): ResultKind {
    return this.control.kind;
  }

  /** The dialog makes a surface: its statement ends in `.surface()`. */
  get surface(): boolean {
    return this.control.surface;
  }

  /**
   * A fresh create-mode arming over `preselection`, the selection the user
   * made before opening the tool: Surface with it in the surface's profile
   * slot when it is a profile of a surface — curve objects and edges of
   * bodies, alone or together (see {@link SurfaceProfileSlot.open}) — and
   * otherwise Solid,
   * the surface's slot holding nothing. Nothing is taken from what the
   * scene merely contains. The surface's slot must have the scene already.
   * No change event fires.
   *
   * With {@link ProfileKindParts.openSelectionIsPath} the selection is
   * sorted first: what is closed is the profile, as above, and the one open
   * chain it may hold is answered, for the dialog's path slot to take as
   * clicks there would — the kind stays Solid when nothing closed came with
   * it. A selection with more than one open chain is not taken at all.
   * Answers what is left for the path: nothing without the option.
   */
  open(preselection: readonly SelectedEntity[] = []): SelectedEntity[] {
    this.kept = null;
    const { kind, left } = this.slot.open(preselection, {
      loneEdge: this.loneEdgeIsProfile, leaveOpenChain: this.openSelectionIsPath,
    });
    this.control.reset(kind === 'surface');
    return left;
  }

  /**
   * An edit: the kind of the statement, the statement's own profile as the
   * kept chips of the surface's slot, one per argument (`profileTexts`; the
   * dialog seeds its sketch slot), and the operation row. A surface's statement names no operation, so its
   * row, parked, is on the default a new dialog has — which is what Solid
   * shows if it is chosen. No change event fires.
   */
  openEdit(statement: { surface?: boolean; op: FeatureOp; profileText: string | null; profileTexts?: readonly string[] }): void {
    this.kept = null;
    this.control.set(statement.surface === true);
    const texts = statement.profileTexts ?? (statement.profileText === null ? [] : [statement.profileText]);
    this.slot.seedKeep(texts, this.control.kind);
    if (statement.surface === true) {
      this.opTabs.reset();
    } else {
      this.opTabs.setOp(statement.op);
    }
  }

  /** Show what the kind on show has, the profile slot of that kind among it, and hide what it has not. */
  apply(): void {
    this.control.apply();
    this.slot.showKind(this.control.kind);
  }

  /** The operation the statement is written with: the operation row's for a solid, `new` for a surface. */
  op(): FeatureOp {
    return this.control.op(this.opTabs.op);
  }

  /** The kind as a request carries it: `surface: true`, or no field at all for a solid. */
  flag(): { surface?: true } {
    return this.control.flag();
  }

  /** Edit mode: what the engine says the statement's own profile is. Answers whether that changed. */
  setKept(kind: KeptProfileKind): boolean {
    if (this.kept === kind) {
      return false;
    }
    this.kept = kind;
    return true;
  }

  /** Edit mode: what the statement's own profile is, whichever slot keeps it; null while not known. */
  get keptKind(): KeptProfileKind {
    return this.kept;
  }

  /**
   * Edit mode: what the statement's own profile is while the slot of the
   * kind on show still keeps it, else null.
   */
  keptOnShow(): KeptProfileKind {
    const keeps = this.surface
      ? this.slot.held().kind === 'keep'
      : this.sketches.profileSelection()?.kind === 'keep';
    return keeps ? this.kept : null;
  }

  /**
   * Why the kind on show cannot be made from the statement's own profile
   * while the dialog keeps it (see {@link SurfaceProfilePicker.keptRefusal}),
   * or null — always null in create mode, which keeps nothing.
   */
  keptRefusal(): string | null {
    return SurfaceProfilePicker.keptRefusal(this.surface, this.keptOnShow());
  }
}

/**
 * Whether a profile dialog's tool is offered on a scene: whenever the scene
 * has anything to work from — a sketch option (`sketchOptions`, as many as
 * the dialog offers), a solid, a curve or a surface, whose curves and edges
 * a surface is swept from — and on a blank document (`sceneIsEmpty`, where
 * the whole toolbar shows). What the scene holds never chooses the kind the
 * dialog opens on: the selection made before does ({@link
 * ProfileKindControl.open}).
 */
export function profileToolOffered(
  sceneObjects: SceneObjectRender[],
  sketchOptions: number,
  sceneIsEmpty: boolean,
): boolean {
  return hasSolid(sceneObjects) || sketchOptions > 0 || hasCurve(sceneObjects) || hasSurface(sceneObjects)
    || sceneIsEmpty;
}
