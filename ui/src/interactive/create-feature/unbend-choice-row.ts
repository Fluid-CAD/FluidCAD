import type { SketchSourceRef, SourceSlotRef } from '../../api';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { ChoiceDropdown } from './panel-controls';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';

/** What an Apply with no unbend to fold back is told. */
export const EMPTY_UNBEND = 'There is no unbend to fold back — add unbend() first.';

/** The choice standing for an edited statement's own unbend until the engine names it. */
const KEEP = 'keep';

/** One unbend the row offers: its call site and how the dropdown names it. */
type UnbendOption = SketchSourceRef & { key: string; label: string };

const keyOf = (loc: { filePath: string; line: number; column: number }): string => `${loc.filePath}:${loc.line}:${loc.column}`;

/**
 * The Unbend row of the Rebend dialog: the unbend the rebend folds back,
 * chosen in a dropdown ({@link ChoiceDropdown}) of the unbends no rebend
 * folds back yet — in the scene's order, the nearest (the last) chosen for
 * a new rebend — or by a click on an unbend's timeline row while the row
 * is armed. It takes no pick in the viewport.
 *
 * An edit opens on the statement's own unbend — as written, until the
 * engine names it, which then stays among the choices even though this
 * rebend folds it back —, and offers only the unbends written before the
 * statement.
 */
export class UnbendChoiceRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no unbend — pick the row of an unbend to fold back.';
  readonly pickedNoun = 'unbend';

  private readonly menuHost: HTMLElement;
  private readonly emptyNote: HTMLElement;
  private dropdown: ChoiceDropdown<string> | null = null;
  /** The choices on show, and the signature they were built from. */
  private options: UnbendOption[] = [];
  private signature = '';
  private chosen: string | null = null;
  /** Create mode: the row has not seen a scene since it was reset, so it has chosen no unbend yet. */
  private fresh = true;
  /** Edit mode: the statement's own unbend argument as written (null for `rebend()`); undefined in create mode. */
  private keepText: string | null | undefined = undefined;
  /** Edit mode: the statement's own unbend, once the engine named it. */
  private own: SketchSourceRef | null = null;
  /** Edit mode: the edited statement — only the unbends written before it are offered. */
  private limit: SourceLocation | null = null;
  private sceneObjects: SceneObjectRender[] = [];

  constructor(private readonly host: HTMLElement) {
    // Laid out as every dropdown row of the dialogs (the Hem's Bend relief): a
    // label over the dropdown, no frame. The row is the dialog's only one and
    // always armed, so it shows no armed border.
    host.classList.add('flex', 'flex-col', 'gap-1.5');
    host.innerHTML = `
      <span class="text-base-content/70">Unbend</span>
      <div data-role="unbend-menu"></div>
      <span data-role="unbend-empty" class="hidden italic text-base-content/50">${EMPTY_UNBEND}</span>
    `;
    this.menuHost = host.querySelector<HTMLElement>('[data-role="unbend-menu"]')!;
    this.emptyNote = host.querySelector<HTMLElement>('[data-role="unbend-empty"]')!;
    host.addEventListener('click', () => this.onArm?.());
  }

  setArmed(armed: boolean): void {
    this.host.dataset.armed = String(armed);
  }

  /** Create mode: no unbend chosen until the first scene offers some. */
  reset(): void {
    this.fresh = true;
    this.keepText = undefined;
    this.own = null;
    this.limit = null;
    this.chosen = null;
    this.rebuild(true);
  }

  /** Edit mode: the statement's own unbend, kept as written, the choices limited to those before `statement`. */
  seedKeep(text: string | null, statement: SourceLocation): void {
    this.fresh = false;
    this.keepText = text;
    this.own = null;
    this.limit = statement;
    this.chosen = KEEP;
    this.rebuild(true);
  }

  /** What the engine resolved the statement's own unbend to: the choice as written becomes that unbend. */
  setKeptSource(source: SourceSlotRef | null): void {
    if (this.keepText === undefined || source?.kind !== 'sketch') {
      return;
    }
    this.own = { filePath: source.filePath, line: source.line, column: source.column };
    if (this.chosen === KEEP) {
      this.chosen = keyOf(this.own);
    }
    this.rebuild(true);
  }

  channels(): PickChannels {
    return NO_CHANNELS;
  }

  aim(): void {}

  async takeClick(): Promise<PickOutcome> {
    return 'ignored';
  }

  /** An unbend's timeline row chooses it, when it is one the row offers. */
  takeRow(row: SceneObjectRender): PickOutcome {
    if (row.type !== 'unbend' || !row.sourceLocation) {
      return 'ignored';
    }
    const option = this.options.find(candidate => candidate.key === keyOf(row.sourceLocation!));
    if (!option) {
      return { message: `${row.name ?? 'That unbend'} is folded back already, or written after this rebend — choose an open unbend before it.` };
    }
    this.chosen = option.key;
    this.dropdown?.setValue(option.key);
    return 'taken';
  }

  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.sceneObjects = sceneObjects;
    this.rebuild(false);
    return false;
  }

  paint(): ExtraRowHighlight {
    return { entities: [], wireIds: [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The chosen unbend as a create request names it; null while there is none to choose. */
  createValue(): SketchSourceRef | null {
    const option = this.options.find(candidate => candidate.key === this.chosen);
    return option ? { filePath: option.filePath, line: option.line, column: option.column } : null;
  }

  /** An edit's unbend: another one, or nothing while the row keeps the statement's own. */
  editValue(): SketchSourceRef | undefined {
    if (this.chosen === KEEP || (this.own && this.chosen === keyOf(this.own))) {
      return undefined;
    }
    return this.createValue() ?? undefined;
  }

  /** The unbend the preview folds back: the chosen one, or the statement's own once the engine named it; null otherwise. */
  ghost(): { filePath: string; line: number } | null {
    const chosen = this.createValue();
    return chosen ? { filePath: chosen.filePath, line: chosen.line } : null;
  }

  /** The open unbends the scene holds — and an edit's own —, in the scene's order. */
  private collect(): UnbendOption[] {
    const options: UnbendOption[] = [];
    const ownKey = this.own ? keyOf(this.own) : null;
    for (const obj of this.sceneObjects) {
      const loc = obj.sourceLocation;
      if (obj.type !== 'unbend' || !loc) {
        continue;
      }
      const key = keyOf(loc);
      const before = !this.limit || (loc.filePath === this.limit.filePath && loc.line < this.limit.line);
      if (before && (obj.object?.open === true || key === ownKey) && !options.some(option => option.key === key)) {
        options.push({ key, filePath: loc.filePath, line: loc.line, column: loc.column, label: `${obj.name ?? 'Unbend'} — line ${loc.line}` });
      }
    }
    if (this.own && ownKey !== null && !options.some(option => option.key === ownKey)) {
      options.push({ key: ownKey, ...this.own, label: this.ownLabel() });
    }
    return options;
  }

  /** How the statement's own unbend reads while the scene cannot name it: as written, or as what a bare `rebend()` takes. */
  private ownLabel(): string {
    return this.keepText ?? 'The nearest unbend';
  }

  /** The dropdown over the choices the scene offers now; `force` rebuilds it even when they did not change. */
  private rebuild(force: boolean): void {
    this.options = this.collect();
    if (this.fresh && this.options.length > 0) {
      this.fresh = false;
      this.chosen = this.options[this.options.length - 1].key;
    } else if (this.chosen !== KEEP && !this.options.some(option => option.key === this.chosen)) {
      // The chosen unbend is gone: the nearest stands in, as for a new rebend.
      this.chosen = this.options.at(-1)?.key ?? null;
    }
    const choices = [
      ...(this.chosen === KEEP ? [{ key: KEEP, label: this.ownLabel(), title: this.keepText ?? 'rebend()' }] : []),
      ...this.options.map(option => ({ key: option.key, label: option.label, title: `Fold back the unbend on line ${option.line}` })),
    ];
    const signature = JSON.stringify([choices, this.chosen]);
    if (!force && signature === this.signature) {
      return;
    }
    this.signature = signature;
    this.dropdown?.destroy();
    this.dropdown = null;
    this.menuHost.innerHTML = '';
    this.menuHost.className = '';
    const empty = choices.length === 0 || this.chosen === null;
    this.emptyNote.classList.toggle('hidden', !empty);
    if (empty) {
      return;
    }
    const dropdown = new ChoiceDropdown<string>(this.menuHost, choices, this.chosen!);
    dropdown.onChange = () => {
      this.chosen = dropdown.value;
      this.onChange?.();
    };
    this.dropdown = dropdown;
  }
}
