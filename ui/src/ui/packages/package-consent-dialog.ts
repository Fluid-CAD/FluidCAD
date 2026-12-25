import type { PackageInspection, PackageInstallOutcome, PackageResult, PackagesClient, PackageTarget } from '../../api';
import { engineImages } from '../../engine-transport/engine-images';
import { ICON_ALERT_TRIANGLE, ICON_CLOSE } from '../icons';
import { DEFAULT_ICON_SRC } from '../object-icons';
import { PackageText } from './packages-state';

/** What the dialog shows: the summary to consent to, an install in flight, a conflict that can be replaced, or a refusal. */
export type ConsentState = 'review' | 'installing' | 'conflict' | 'error';

export type ConsentRequest = {
  inspection: PackageInspection;
  /**
   * A Replace needs a fresh inspection (an install, even a refused one, uses
   * its inspection up): the caller fetches the package again for `target`
   * (H11: the hub download again).
   */
  reinspect(target: PackageTarget): Promise<PackageResult<{ inspection: PackageInspection }>>;
  /** Whether a project is open, so "This project" can be chosen. */
  projectOpen: boolean;
  /** Whether there is a user library, so "My library" can be; one is assumed when absent. */
  hasLibrary?: boolean;
  /** Pin into the open project as well (the missing-package banner: the download must match the pin). */
  pin?: boolean;
  /** A sentence shown above the summary. */
  note?: string;
};

const SECTION = 'text-[11px] uppercase tracking-wide text-base-content/50 mt-3 mb-1';
const LIST = 'border border-base-content/10 rounded-md divide-y divide-base-content/[0.06] overflow-y-auto';
const ROW = 'flex items-center gap-2 px-3 py-1.5 text-xs text-base-content/85 min-w-0';
const WARNING = 'flex items-start gap-2 rounded-md px-3 py-2 text-xs leading-snug bg-warning/15 text-base-content/90';

/**
 * The consent step of an install from the page (research §3, "The install
 * flow"). Packages install only from the hub (HD31): the Hub panel and the
 * missing-package banner's Install from the hub (H11) land here once the
 * engine has downloaded and inspected the archive. Until H11 nothing on the
 * page opens it.
 *
 * It shows what is about to run: the package's name, version and
 * description, its features (with their icons, served from the inspected
 * archive) and parts, its workspaces with what their pages may do (a sentence
 * a permission, or that they read nothing of the model) and where they can
 * be opened (from the library, every project), the engine it needs, the
 * engine's warnings (a newer engine, another SDK version, a newer workspace
 * API), and last the plain statement that a package's code runs in the
 * engine with the user's permissions: the workspaces' lines say what a workspace's
 * page may do, never what the package may. The user picks where it
 * goes (the user library, or the open project's `packages/` folder) and
 * confirms. A refusal shows the engine's sentence; the same version with
 * other contents already installed offers Replace, which asks the caller
 * for a fresh inspection (`reinspect`) and installs it over the old one.
 * Cancel drops the inspection.
 *
 * Every value goes through `.textContent`; nothing from the manifest is
 * interpolated into markup.
 */
export class PackageConsentDialog {
  private readonly overlay: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly message: HTMLDivElement;
  private readonly installBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private request: ConsentRequest | null = null;
  private inspection: PackageInspection | null = null;
  private resolve: ((outcome: PackageInstallOutcome | null) => void) | null = null;
  private target: PackageTarget = 'library';
  /** Where the package's workspaces can be opened, which follows the target; null without workspaces. */
  private workspaceScope: HTMLParagraphElement | null = null;
  private _state: ConsentState = 'review';

  constructor(container: HTMLElement, private readonly client: PackagesClient) {
    this.overlay = document.createElement('div');
    // Above Settings (z-[300]), which opens it from its Packages tab, the
    // Packages dialog (z-[1100]) and the error banner (z-[1001]), whose
    // missing-package Install opens it too.
    this.overlay.className = 'fixed inset-0 z-[1110] bg-black/50 flex items-center justify-center hidden';
    this.overlay.setAttribute('role', 'dialog');
    this.overlay.setAttribute('aria-modal', 'true');
    this.overlay.setAttribute('aria-label', 'Install package');
    this.overlay.dataset.role = 'package-consent';
    this.overlay.innerHTML = `
      <div data-ref="box" class="w-[480px] max-w-[92vw] max-h-[86dvh] bg-base-100 border border-base-content/10 rounded-lg p-5 shadow-[0_4px_24px_rgba(0,0,0,0.5)] flex flex-col">
        <div class="flex items-center justify-between mb-2 shrink-0">
          <h3 class="text-sm font-medium text-base-content/90">Install package</h3>
          <button data-ref="close" class="btn btn-ghost btn-square btn-xs text-base-content/60" title="Close" aria-label="Close">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <div data-ref="body" class="flex flex-col min-h-0 overflow-y-auto"></div>
        <div data-ref="message" class="hidden rounded-md px-3 py-2 mt-3 text-xs leading-snug shrink-0"></div>
        <div class="flex items-center justify-end gap-2 pt-3 shrink-0">
          <button data-ref="cancel" type="button" class="btn btn-ghost btn-sm">Cancel</button>
          <button data-ref="install" type="button" class="btn btn-primary btn-sm">Install</button>
        </div>
      </div>
    `;
    container.appendChild(this.overlay);
    this.body = this.overlay.querySelector<HTMLDivElement>('[data-ref="body"]')!;
    this.message = this.overlay.querySelector<HTMLDivElement>('[data-ref="message"]')!;
    this.installBtn = this.overlay.querySelector<HTMLButtonElement>('[data-ref="install"]')!;
    this.cancelBtn = this.overlay.querySelector<HTMLButtonElement>('[data-ref="cancel"]')!;
    this.installBtn.addEventListener('click', () => void this.confirm());
    this.cancelBtn.addEventListener('click', () => this.cancel());
    this.overlay.querySelector('[data-ref="close"]')!.addEventListener('click', () => this.cancel());
    this.overlay.addEventListener('mousedown', (e) => {
      if (e.target === this.overlay && this._state !== 'installing') {
        this.cancel();
      }
    });
    // Window capture runs ahead of the Settings dialog's document capture,
    // so an Escape here closes this dialog and leaves Settings open.
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  /** Take the dialog off the page for good (an open one answers "cancelled"). */
  destroy(): void {
    this.cancel();
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.overlay.remove();
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.overlay.isConnected && this.isOpen()) {
      e.stopPropagation();
      e.preventDefault();
      if (this._state !== 'installing') {
        this.cancel();
      }
    }
  };

  get state(): ConsentState {
    return this._state;
  }

  isOpen(): boolean {
    return !this.overlay.classList.contains('hidden');
  }

  /** Show the summary; resolves with the install's outcome, or null when the user cancelled. */
  open(request: ConsentRequest): Promise<PackageInstallOutcome | null> {
    // A dialog already open answers "cancelled" to its own caller first.
    this.finish(null, { discard: true });
    this.request = request;
    this.inspection = request.inspection;
    this.target = PackageConsentDialog.firstTarget(request);
    this.render();
    this.setState('review');
    this.overlay.classList.remove('hidden');
    this.installBtn.focus();
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  private static firstTarget({ projectOpen, hasLibrary = true, inspection }: ConsentRequest): PackageTarget {
    if (!hasLibrary) {
      return 'project';
    }
    return projectOpen ? inspection.defaultTarget : 'library';
  }

  // ---------------------------------------------------------------------------
  // Markup
  // ---------------------------------------------------------------------------

  private render(): void {
    const request = this.request!;
    const { manifest, warnings, bytes } = request.inspection;
    this.body.replaceChildren();

    if (request.note) {
      this.body.appendChild(PackageConsentDialog.warningBox(request.note, 'note'));
    }

    const title = document.createElement('div');
    title.className = 'flex items-baseline gap-2 min-w-0';
    const name = document.createElement('span');
    name.dataset.ref = 'name';
    name.className = 'text-[15px] font-medium text-base-content/90 truncate';
    name.textContent = manifest.name;
    const version = document.createElement('span');
    version.dataset.ref = 'version';
    version.className = 'text-xs text-base-content/60 tabular-nums shrink-0';
    version.textContent = manifest.version;
    title.append(name, version);
    this.body.appendChild(title);

    if (manifest.description) {
      const description = document.createElement('p');
      description.dataset.ref = 'description';
      description.className = 'text-[13px] text-base-content/75 leading-snug mt-1';
      description.textContent = manifest.description;
      this.body.appendChild(description);
    }
    const byline = [manifest.author, manifest.license].filter((part): part is string => typeof part === 'string' && part !== '');
    if (byline.length > 0) {
      const meta = document.createElement('p');
      meta.className = 'text-[11px] text-base-content/50 mt-0.5';
      meta.textContent = byline.join(' · ');
      this.body.appendChild(meta);
    }

    if (manifest.features.length > 0) {
      this.body.appendChild(PackageConsentDialog.section(`Features (${manifest.features.length})`));
      const list = document.createElement('div');
      list.dataset.ref = 'features';
      list.className = `${LIST} max-h-[150px]`;
      for (const feature of manifest.features) {
        list.appendChild(this.featureRow(feature));
      }
      this.body.appendChild(list);
    }
    if (manifest.parts.length > 0) {
      this.body.appendChild(PackageConsentDialog.section(`Parts (${manifest.parts.length})`));
      const list = document.createElement('div');
      list.dataset.ref = 'parts';
      list.className = `${LIST} max-h-[110px]`;
      for (const part of manifest.parts) {
        const row = document.createElement('div');
        row.className = ROW;
        const label = document.createElement('span');
        label.className = 'truncate';
        label.textContent = part.name || part.exportName;
        const kind = document.createElement('span');
        kind.className = 'ml-auto text-[11px] text-base-content/45 shrink-0';
        kind.textContent = part.kind === 'assembly' ? 'assembly' : 'part';
        row.append(label, kind);
        list.appendChild(row);
      }
      this.body.appendChild(list);
    }
    this.workspaceScope = null;
    const workspaces = PackageText.workspacesOf(manifest);
    if (workspaces.length > 0) {
      this.renderWorkspaces(manifest, workspaces);
    }

    const engine = document.createElement('p');
    engine.dataset.ref = 'engine';
    engine.className = 'text-xs text-base-content/65 mt-3';
    engine.textContent = `${PackageText.engine(manifest)} ${manifest.files.length} files, ${PackageText.bytes(bytes)}.`;
    this.body.appendChild(engine);

    const warningList = document.createElement('div');
    warningList.dataset.ref = 'warnings';
    warningList.className = 'flex flex-col gap-1.5 mt-2';
    for (const warning of warnings) {
      warningList.appendChild(PackageConsentDialog.warningBox(warning.message, warning.code));
    }
    if (warnings.length > 0) {
      this.body.appendChild(warningList);
    }

    // A package with providers or outputs runs code whenever a project is
    // open, imported or not: said before the trust line, which it sharpens.
    const providerCode = PackageText.providerCode(manifest);
    if (providerCode !== null) {
      const line = document.createElement('p');
      line.dataset.ref = 'provider-code';
      line.className = 'text-xs text-base-content/80 leading-snug mt-3';
      line.textContent = providerCode;
      this.body.appendChild(line);
    }

    const trust = document.createElement('p');
    trust.dataset.ref = 'trust';
    trust.className = `text-xs text-base-content/80 leading-snug ${providerCode !== null ? 'mt-1' : 'mt-3'}`;
    trust.textContent = "A package's code runs in the FluidCAD engine with your permissions. Install only packages you trust.";
    this.body.appendChild(trust);

    this.body.appendChild(PackageConsentDialog.section('Install into'));
    this.body.appendChild(this.targetChoice(request));
  }

  /**
   * "Workspaces (n)": a row a workspace with its title, then what their pages may
   * do, a line each (`PackageText.workspaceAccess`), then where they can be
   * opened, which follows the target chosen below.
   */
  private renderWorkspaces(manifest: PackageInspection['manifest'], workspaces: { id: string; title: string }[]): void {
    this.body.appendChild(PackageConsentDialog.section(`Workspaces (${workspaces.length})`));
    const list = document.createElement('div');
    list.dataset.ref = 'workspaces';
    list.className = `${LIST} max-h-[110px]`;
    for (const workspace of workspaces) {
      const row = document.createElement('div');
      row.className = ROW;
      row.dataset.workspaceId = workspace.id;
      const label = document.createElement('span');
      label.className = 'truncate';
      label.textContent = workspace.title;
      row.appendChild(label);
      list.appendChild(row);
    }
    this.body.appendChild(list);

    const access = document.createElement('ul');
    access.dataset.ref = 'permissions';
    access.className = 'list-disc pl-4 mt-2 flex flex-col gap-1 text-xs text-base-content/80 leading-snug';
    for (const line of PackageText.workspaceAccess(manifest)) {
      const item = document.createElement('li');
      item.textContent = line;
      access.appendChild(item);
    }
    this.body.appendChild(access);

    this.workspaceScope = document.createElement('p');
    this.workspaceScope.dataset.ref = 'workspace-scope';
    this.workspaceScope.className = 'text-[11px] text-base-content/55 leading-snug mt-1.5';
    this.workspaceScope.textContent = PackageText.workspaceScope(this.target, workspaces.length);
    this.body.appendChild(this.workspaceScope);
  }

  private featureRow(feature: PackageInspection['manifest']['features'][number]): HTMLDivElement {
    const row = document.createElement('div');
    row.className = ROW;
    row.dataset.featureId = feature.id;
    const icon = document.createElement('img');
    icon.className = 'w-4 h-4 object-contain shrink-0';
    icon.alt = '';
    // A missing or broken icon falls back to the generic one, once.
    icon.addEventListener('error', () => {
      icon.src = DEFAULT_ICON_SRC;
    }, { once: true });
    engineImages.show(icon, feature.meta?.icon ? this.client.inspectedIconUrl(this.inspection!.token, feature.id) : DEFAULT_ICON_SRC);
    const label = document.createElement('span');
    label.className = 'truncate';
    label.textContent = feature.meta?.label ?? feature.exportName;
    const id = document.createElement('span');
    id.className = 'text-[11px] text-base-content/45 font-mono truncate';
    id.textContent = feature.id;
    row.append(icon, label, id);
    return row;
  }

  private targetChoice({ projectOpen, hasLibrary = true }: ConsentRequest): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.dataset.ref = 'target';
    wrap.className = 'flex flex-col gap-1.5';
    const option = (value: PackageTarget, label: string, hint: string, enabled: boolean) => {
      const row = document.createElement('label');
      row.className = `flex items-start gap-2 text-xs ${enabled ? 'cursor-pointer' : 'opacity-50'}`;
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'package-target';
      input.value = value;
      input.className = 'radio radio-xs radio-primary mt-0.5';
      input.checked = this.target === value;
      input.disabled = !enabled;
      input.addEventListener('change', () => {
        if (input.checked) {
          this.target = value;
          this.updateWorkspaceScope();
        }
      });
      const text = document.createElement('span');
      text.className = 'flex flex-col';
      const title = document.createElement('span');
      title.className = 'text-base-content/85';
      title.textContent = label;
      const sub = document.createElement('span');
      sub.className = 'text-[11px] text-base-content/50';
      sub.textContent = hint;
      text.append(title, sub);
      row.append(input, text);
      return row;
    };
    if (hasLibrary) {
      wrap.appendChild(option('library', 'My library', 'Every project can use it; a project records only the version it uses.', true));
    }
    wrap.appendChild(option('project', 'This project', projectOpen
      ? "A copy in this project's packages/ folder, committed with it."
      : 'Needs an open project.', projectOpen));
    return wrap;
  }

  /** The workspaces' line of where they can be opened, for the target chosen now. */
  private updateWorkspaceScope(): void {
    if (this.workspaceScope && this.inspection) {
      this.workspaceScope.textContent = PackageText.workspaceScope(this.target, PackageText.workspacesOf(this.inspection.manifest).length);
    }
  }

  private static section(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = SECTION;
    el.textContent = text;
    return el;
  }

  private static warningBox(text: string, code: string): HTMLDivElement {
    const box = document.createElement('div');
    box.className = WARNING;
    box.dataset.warning = code;
    const icon = document.createElement('span');
    icon.className = 'text-warning shrink-0 [&>svg]:size-4';
    icon.innerHTML = ICON_ALERT_TRIANGLE;
    const text_ = document.createElement('span');
    text_.textContent = text;
    box.append(icon, text_);
    return box;
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  private async confirm(): Promise<void> {
    if (!this.request || !this.inspection || this._state === 'installing') {
      return;
    }
    const replace = this._state === 'conflict';
    const target = this.target;
    const pin = this.request.pin === true;
    this.setState('installing');
    if (replace) {
      // The refused install used the inspection up: the caller fetches the package again.
      const again = await this.request.reinspect(target);
      if (!this.request) {
        return;
      }
      if (again.ok === false) {
        this.fail(again.error, 'error');
        return;
      }
      this.inspection = again.inspection;
    }
    const answer = await this.client.install({ token: this.inspection.token, target, replace, pin });
    if (!this.request) {
      return;
    }
    if (answer.ok === false) {
      this.fail(answer.error, answer.code === 'conflict' ? 'conflict' : 'error');
      return;
    }
    this.finish(answer.outcome, { discard: false });
  }

  private cancel(): void {
    this.finish(null, { discard: true });
  }

  private fail(sentence: string, state: 'conflict' | 'error'): void {
    this.message.textContent = state === 'conflict'
      ? `${sentence} Replace it with this download? Projects that pinned the old contents will ask about the change.`
      : sentence;
    this.message.className = state === 'conflict'
      ? 'rounded-md px-3 py-2 mt-3 text-xs leading-snug shrink-0 bg-warning/15 text-base-content/90'
      : 'rounded-md px-3 py-2 mt-3 text-xs leading-snug shrink-0 bg-error text-error-content';
    this.setState(state);
  }

  private setState(state: ConsentState): void {
    this._state = state;
    this.overlay.dataset.state = state;
    if (state === 'review') {
      this.message.classList.add('hidden');
    }
    this.installBtn.disabled = state === 'installing' || state === 'error';
    this.installBtn.textContent = state === 'conflict' ? 'Replace' : state === 'installing' ? 'Installing…' : 'Install';
    this.installBtn.classList.toggle('btn-warning', state === 'conflict');
    this.installBtn.classList.toggle('btn-primary', state !== 'conflict');
    this.cancelBtn.disabled = state === 'installing';
    for (const input of this.overlay.querySelectorAll<HTMLInputElement>('input[name="package-target"]')) {
      input.disabled = state === 'installing' || (input.value === 'project' && !this.request?.projectOpen);
    }
  }

  private finish(outcome: PackageInstallOutcome | null, options: { discard: boolean }): void {
    const resolve = this.resolve;
    const inspection = this.inspection;
    this.resolve = null;
    this.request = null;
    this.inspection = null;
    this.overlay.classList.add('hidden');
    if (options.discard && inspection && this._state !== 'error' && this._state !== 'conflict') {
      // Declined before any install used it: the engine drops its scratch now.
      void this.client.discard(inspection.token);
    }
    resolve?.(outcome);
  }
}
