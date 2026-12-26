import { ICON_CLOSE } from '../icons';
import { PartPicker, type PartPickerEntry } from './part-picker';
import { PartDescriptions } from './part-descriptions';
import type { WorkspaceParts, PartPick, PartPickRequest, PartPickSession, PickKind } from '../../workspace/workspace-picks';

/** The request on screen, and how it is answered. */
type OpenPick = {
  request: PartPickRequest;
  picker: PartPicker<PartPickerEntry>;
  resolve(picks: PartPick[] | null): void;
};

/**
 * The part picker for workspaces (`docs/workspace-panels-plan.md`, WP 5.10): a
 * workspace asks the user to choose parts and assemblies of the project, and
 * is told what was chosen. The grid is the Insert dialog's
 * ({@link PartPicker}): the project's files, the parts of the packages the
 * project pins, and, behind Show library parts, those of the library's
 * packages the project does not pin. Generated definitions are not listed:
 * they are built by their own dialog, not from a file's literals.
 *
 * The dialog names the workspace that asks, shows the workspace's line (its
 * `hint`) as the workspace's words, and says what the workspace can do with what is
 * chosen (D29): see it, read its parameters, and build it with other values
 * and read the results, until the user removes it from the workspace's title
 * bar (D30, WP 5.12). Choose answers the chosen
 * exports, in the order chosen, each once, with how many times it was
 * chosen when the workspace asked for counts; Cancel, Esc, the close button
 * and a click beside the dialog answer null.
 *
 * One picker at a time for the whole page: {@link isOpen} says whether one
 * is up, and a framed workspace asks before opening it.
 */
export class PartPickerDialog {
  private readonly overlay: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly hintWorkspaceEl: HTMLElement;
  private readonly hintTextEl: HTMLElement;
  private readonly grantEl: HTMLElement;
  private readonly gridHost: HTMLElement;
  private readonly noteEl: HTMLElement;
  private readonly chooseBtn: HTMLButtonElement;
  private open_: OpenPick | null = null;
  /** Counts the pickers built, so each one's filter chips are a radio group of their own. */
  private built = 0;

  /** `hasLibrary`: whether there is a user library whose parts can be shown too. */
  constructor(container: HTMLElement, private readonly options: { hasLibrary?(): boolean } = {}) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'fixed inset-0 z-[300] bg-black/50 flex items-center justify-center hidden';
    this.overlay.dataset.ref = 'part-picker';
    this.overlay.innerHTML = `
      <div data-ref="box" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="part-picker-title"
        class="w-[680px] max-w-[92vw] h-[78dvh] bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)] flex flex-col outline-none">
        <div class="flex items-center justify-between mb-1">
          <h3 id="part-picker-title" data-ref="title" class="text-sm font-medium text-base-content/90"></h3>
          <button data-ref="close-btn" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/60" aria-label="Cancel">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <p data-ref="hint" class="hidden text-xs text-base-content/80 mb-1">
          <span data-ref="hint-workspace" class="font-medium"></span>
          <span data-ref="hint-text"></span>
        </p>
        <p data-ref="grant" class="text-[11px] text-base-content/55 mb-3"></p>
        <div data-ref="grid-host" class="flex flex-col flex-1 min-h-0"></div>
        <div class="flex items-center justify-between pt-3">
          <span data-ref="chosen-note" class="text-xs text-base-content/50"></span>
          <div class="flex items-center gap-2">
            <button data-ref="cancel-btn" type="button" class="btn btn-ghost btn-sm">Cancel</button>
            <button data-ref="choose-btn" type="button" class="btn btn-primary btn-sm" disabled>Choose</button>
          </div>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);
    const ref = <T extends HTMLElement>(name: string) => this.overlay.querySelector<T>(`[data-ref="${name}"]`)!;
    this.box = ref<HTMLDivElement>('box');
    this.titleEl = ref('title');
    this.hintEl = ref('hint');
    this.hintWorkspaceEl = ref('hint-workspace');
    this.hintTextEl = ref('hint-text');
    this.grantEl = ref('grant');
    this.gridHost = ref('grid-host');
    this.noteEl = ref('chosen-note');
    this.chooseBtn = ref<HTMLButtonElement>('choose-btn');

    ref('close-btn').addEventListener('click', () => this.finish(null));
    ref('cancel-btn').addEventListener('click', () => this.finish(null));
    this.chooseBtn.addEventListener('click', () => this.finish(this.chosen()));
    this.overlay.addEventListener('mousedown', (e) => {
      if (e.target === this.overlay) {
        this.finish(null);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open_ !== null && this.overlay.isConnected) {
        e.stopPropagation();
        this.finish(null);
      }
    });
  }

  /** Whether a picker is on screen. */
  get isOpen(): boolean {
    return this.open_ !== null;
  }

  /**
   * What a framed workspace is lent for picks: this dialog, and the
   * description of a pick ({@link PartDescriptions}).
   */
  workspaceParts(): WorkspaceParts {
    return {
      picking: () => this.isOpen,
      pick: request => this.open(request),
      describe: pick => PartDescriptions.describe(pick),
    };
  }

  /**
   * Show the picker for `request`. A picker already on screen is not
   * replaced: the session answers null at once.
   */
  open(request: PartPickRequest): PartPickSession {
    if (this.open_ !== null) {
      return { result: Promise.resolve(null), cancel: () => {} };
    }
    let resolve!: (picks: PartPick[] | null) => void;
    const result = new Promise<PartPick[] | null>((done) => {
      resolve = done;
    });
    const picker = this.buildPicker(request);
    const opened: OpenPick = { request, picker, resolve };
    this.open_ = opened;
    this.titleEl.textContent = PartPickerDialog.title(request);
    this.hintEl.classList.toggle('hidden', request.hint === null || request.hint === '');
    this.hintWorkspaceEl.textContent = `${request.workspace}:`;
    this.hintTextEl.textContent = request.hint ?? '';
    this.grantEl.textContent = PartPickerDialog.grant(request.workspace);
    this.gridHost.replaceChildren(picker.element);
    this.updateFooter();
    this.overlay.classList.remove('hidden');
    // The keyboard comes here from the workspace's frame, so Esc reaches the dialog.
    this.box.focus();
    void picker.load();
    return {
      result,
      cancel: () => {
        if (this.open_ === opened) {
          this.finish(null);
        }
      },
    };
  }

  /** The dialog's title: what the workspace asks for, and which workspace. */
  static title(request: Pick<PartPickRequest, 'kinds' | 'multiple' | 'workspace'>): string {
    const parts = request.kinds.includes('part');
    const assemblies = request.kinds.includes('assembly');
    const what = request.multiple
      ? (parts && assemblies ? 'parts and assemblies' : assemblies ? 'assemblies' : 'parts')
      : (parts && assemblies ? 'a part or an assembly' : assemblies ? 'an assembly' : 'a part');
    return `Choose ${what} for ${request.workspace}`;
  }

  /** What the workspace can do with what the user chooses (D29), and for how long (D30). */
  static grant(workspace: string): string {
    return `${workspace} can then see what you choose, read its parameters, and build it with other values to read the results. `
      + 'It keeps them until you remove them from its title bar. Your files are not changed.';
  }

  /** A grid for one request: its kinds, whether several, whether counted. */
  private buildPicker(request: PartPickRequest): PartPicker<PartPickerEntry> {
    this.built += 1;
    const kinds: readonly PickKind[] = request.kinds.length > 0 ? request.kinds : ['part', 'assembly'];
    return new PartPicker<PartPickerEntry>({
      name: `part-picker-filter-${this.built}`,
      kinds,
      multiple: request.multiple,
      quantities: request.quantities,
      generated: false,
      hasLibrary: this.options.hasLibrary,
      words: {
        noFiles: 'No part or assembly files in this project.',
        nothingFound: 'Nothing to choose from.',
        nothingInProject: 'Nothing to choose from in this project. Turn on Show library parts to see your library.',
        tileTip: entry => (request.quantities ? `Add one ${entry.displayName}` : `Choose ${entry.displayName}`),
        badge: count => (request.quantities ? `× ${count}` : 'Chosen'),
      },
      instance: entry => entry,
      onChange: () => this.updateFooter(),
    });
  }

  /** The footer: what is chosen so far, and whether Choose can answer. */
  private updateFooter(): void {
    const instances = this.open_?.picker.instances ?? [];
    const distinct = new Set(instances.map(entry => entry.key)).size;
    this.noteEl.textContent = distinct === 0 ? ''
      : instances.length > distinct ? `${distinct} chosen, ${instances.length} in all` : `${distinct} chosen`;
    this.chooseBtn.disabled = distinct === 0;
  }

  /** The chosen exports, each once in the order first chosen, counted when the request asked for counts. */
  private chosen(): PartPick[] {
    const opened = this.open_;
    if (!opened) {
      return [];
    }
    const picks = new Map<string, PartPick>();
    for (const entry of opened.picker.instances) {
      const held = picks.get(entry.key);
      if (held) {
        held.quantity = (held.quantity ?? 1) + 1;
        continue;
      }
      const pkg = entry.file.package;
      picks.set(entry.key, {
        absPath: entry.file.absPath,
        path: entry.file.path,
        exportName: entry.exportName,
        kind: entry.kind,
        name: entry.displayName,
        ...(opened.request.quantities ? { quantity: 1 } : {}),
        ...(pkg ? { package: { name: pkg.name, version: pkg.version } } : {}),
      });
    }
    return [...picks.values()];
  }

  /** Close the picker and answer its request; an empty choice is a cancel. */
  private finish(picks: PartPick[] | null): void {
    const opened = this.open_;
    if (!opened) {
      return;
    }
    this.open_ = null;
    opened.picker.stop();
    this.gridHost.replaceChildren();
    this.overlay.classList.add('hidden');
    opened.resolve(picks !== null && picks.length > 0 ? picks : null);
  }
}
