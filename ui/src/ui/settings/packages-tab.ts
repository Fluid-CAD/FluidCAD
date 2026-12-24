import type { HubStatus, InstalledPackage, PackagesOverview, PackageTarget } from '../../api';
import { desktop } from '../../desktop';
import { ICON_FOLDER, ICON_TRASH } from '../icons';
import { HubIcons } from '../hub/hub-icons';
import { PackageWorkspaceLines } from '../packages/package-workspace-lines';
import { PackageText, type PackagesState } from '../packages/packages-state';
import { packageSettings } from './package-settings';
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  SELECT,
  textField,
  type PersistPreference,
  type SettingsContext,
  type SettingsTab,
} from './settings-tab';

/** What the tab needs beyond the preference stores; absent, it shows the settings without the library list. */
export type PackagesTabDeps = {
  state: PackagesState;
  /** The library changed under the page (a new folder, a removal, a copy): the catalogs and the scene catch up. */
  onLibraryChanged(): void;
  /**
   * The hub (H11): the read-only Hub row (its address and who is signed in,
   * from the engine's `GET /api/hub/status`) and the way to the Hub panel,
   * where packages install from. Absent, neither shows.
   */
  hub?: {
    /** Whether the engine has a hub, asked each time the tab shows; absent, it has. */
    isAvailable?(): boolean;
    /** Whether anyone can sign in to it here; absent, they can. */
    hasAccount?(): boolean;
    status(): Promise<HubStatus | null>;
    onFindPackages(): void;
  };
};

const ERROR_BOX = 'bg-error text-error-content rounded-md px-3 py-2 text-xs leading-snug';
const NOTE_BOX = 'border border-base-content/10 rounded-md px-3 py-2.5 text-xs leading-snug flex flex-col gap-2';

/**
 * Settings → Packages: where the user library lives, where new packages go,
 * and what the library holds.
 *
 * - **Library folder** is a path field (a Browse… button beside it in the
 *   desktop app). The engine checks it on Save — absolute, and a folder it
 *   can read or create — and a refusal shows here with its reason, the
 *   draft kept. Changing it moves nothing: projects pin by name and version,
 *   so the tab then offers to copy the old folder's packages across.
 *   `FLUIDCAD_PACKAGES`, when set, outranks the setting, and the tab says so.
 * - **New packages go to** is where an install puts a package unless it is
 *   told otherwise (`fluidcad install`, and from H11 the Hub panel).
 * - **Hub** (H11) shows which hub the engine talks to and who is signed
 *   in, read only: the address comes from `FLUIDCAD_HUB_URL` or the
 *   default, and signing in is the Hub panel's Sign in or `fluidcad login`
 *   in a terminal (signing out, the Hub panel's account menu or
 *   `fluidcad logout`).
 * - **Installed in my library** lists each package with its version,
 *   contents and size, the workspaces it adds with what their pages may do,
 *   and Remove (behind a confirmation: projects that use
 *   it will ask for it again). Packages install only from the hub (HD31):
 *   "Find packages in the Hub panel" opens it.
 *
 * Where the engine has no library (a browser) only the Hub row and the way to
 * the Hub panel are left: a package can go nowhere but into its project.
 * Where it has no hub either, those go too, and the tab with them.
 *
 * The two settings are drafts saved by the dialog's Save, like every tab;
 * Remove and the copy act at once, like Advanced's reset.
 */
export class PackagesTab implements SettingsTab {
  readonly id = 'packages';
  readonly label = 'Packages';
  private ctx!: SettingsContext;
  private pathInput!: HTMLInputElement;
  private pathHint!: HTMLParagraphElement;
  private pathError!: HTMLDivElement;
  private targetSelect!: HTMLSelectElement;
  private listEl!: HTMLDivElement;
  private listStatus!: HTMLParagraphElement;
  private offerEl!: HTMLDivElement;
  private introEl!: HTMLParagraphElement;
  /** What is about the user library, shown where there is one. */
  private libraryEls: HTMLElement[] = [];
  private hubRow: HTMLDivElement | null = null;
  /** What is about the hub, shown where there is one. */
  private hubEls: HTMLElement[] = [];
  private draftPath = packageSettings.current.libraryPath;
  private draftTarget: PackageTarget = packageSettings.current.installTarget;
  /** A library-folder save waiting for the engine's verdict. */
  private savingPath: string | null = null;
  /** The library row whose Remove asks for confirmation. */
  private confirming: string | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: PackagesTabDeps | null = null) {}

  isAvailable(): boolean {
    return this.hasHub || (this.deps?.state.hasLibrary ?? true);
  }

  private get hasHub(): boolean {
    return this.deps?.hub !== undefined && this.deps.hub.isAvailable?.() !== false;
  }

  /** Without one, there is no environment and no terminal to speak of either: it is a browser. */
  private get hasAccount(): boolean {
    return this.deps?.hub?.hasAccount?.() ?? true;
  }

  mount(root: HTMLElement, ctx: SettingsContext): void {
    this.ctx = ctx;
    this.introEl = document.createElement('p');
    this.introEl.className = `${FIELD_HINT} mb-3 leading-snug`;
    root.appendChild(this.introEl);

    if (this.deps?.hub) {
      const hub = this.buildHubRow();
      this.hubEls.push(hub);
      root.appendChild(hub);
    }

    // Library folder: the path, Browse… in the desktop app, the folder in
    // use, and the engine's refusal of a path it can't use.
    this.pathInput = textField((value) => {
      this.draftPath = value;
      this.showPathError(null);
      ctx.changed();
    }, { placeholder: 'Default folder', mono: true });
    this.pathInput.dataset.ref = 'library-path';
    const pathRow = document.createElement('div');
    pathRow.className = 'flex items-center gap-2';
    pathRow.appendChild(this.pathInput);
    if (desktop()) {
      const browse = document.createElement('button');
      browse.type = 'button';
      browse.dataset.ref = 'browse';
      browse.className = 'btn btn-sm btn-ghost gap-1 shrink-0';
      browse.innerHTML = `<span class="[&>svg]:size-4">${ICON_FOLDER}</span>`;
      browse.appendChild(document.createTextNode('Browse…'));
      browse.addEventListener('click', () => void this.browse());
      pathRow.appendChild(browse);
    }
    const pathField = document.createElement('div');
    pathField.className = FIELD;
    const pathLabel = document.createElement('label');
    pathLabel.className = FIELD_LABEL;
    pathLabel.textContent = 'Library folder';
    this.pathHint = document.createElement('p');
    this.pathHint.dataset.ref = 'library-hint';
    this.pathHint.className = `${FIELD_HINT} break-all`;
    this.pathError = document.createElement('div');
    this.pathError.dataset.ref = 'library-error';
    this.pathError.className = `${ERROR_BOX} hidden`;
    pathField.append(pathLabel, pathRow, this.pathHint, this.pathError);
    root.appendChild(pathField);

    this.targetSelect = document.createElement('select');
    this.targetSelect.className = SELECT;
    this.targetSelect.dataset.ref = 'install-target';
    for (const [value, text] of [['library', 'My library'], ['project', 'This project']] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      this.targetSelect.appendChild(option);
    }
    this.targetSelect.addEventListener('change', () => {
      this.draftTarget = this.targetSelect.value === 'project' ? 'project' : 'library';
      ctx.changed();
    });
    const targetField = document.createElement('div');
    targetField.className = FIELD;
    const targetLabel = document.createElement('label');
    targetLabel.className = FIELD_LABEL;
    targetLabel.textContent = 'New packages go to';
    const targetHint = document.createElement('p');
    targetHint.className = FIELD_HINT;
    targetHint.textContent = 'Where a package goes when you install it, unless you choose otherwise. This project: a copy in its packages/ folder.';
    targetField.append(targetLabel, this.targetSelect, targetHint);
    root.appendChild(targetField);

    this.offerEl = document.createElement('div');
    this.offerEl.dataset.ref = 'offer';
    this.offerEl.className = `${NOTE_BOX} hidden mb-4`;
    root.appendChild(this.offerEl);

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2 mb-1.5';
    const heading = document.createElement('span');
    heading.className = FIELD_LABEL;
    heading.textContent = 'Installed in my library';
    header.appendChild(heading);
    if (this.deps?.hub) {
      const find = document.createElement('button');
      find.type = 'button';
      find.dataset.ref = 'find-packages';
      find.className = 'btn btn-xs btn-ghost gap-1 font-normal text-primary';
      find.append(HubIcons.span(HubIcons.PACKAGES, '[&>svg]:size-3.5'), 'Find packages in the Hub panel');
      find.addEventListener('click', () => this.deps?.hub?.onFindPackages());
      this.hubEls.push(find);
      header.appendChild(find);
    }
    root.appendChild(header);
    this.listEl = document.createElement('div');
    this.listEl.dataset.ref = 'library-list';
    this.listEl.className = 'overflow-y-auto max-h-[160px] border border-base-content/10 rounded-md';
    root.appendChild(this.listEl);
    this.listStatus = document.createElement('p');
    this.listStatus.dataset.ref = 'list-status';
    this.listStatus.className = 'text-xs mt-2 min-h-4';
    root.appendChild(this.listStatus);

    this.libraryEls = [pathField, targetField, heading, this.listEl, this.listStatus];

    this.unsubscribe = this.deps?.state.subscribe((overview) => this.renderOverview(overview)) ?? null;
    this.sync();
  }

  /** The hub hears from nobody who did not come here. */
  shown(): void {
    void this.refreshHubRow();
  }

  sync(): void {
    for (const el of this.hubEls) {
      el.classList.toggle('hidden', !this.hasHub);
    }
    this.draftPath = packageSettings.current.libraryPath;
    this.draftTarget = packageSettings.current.installTarget;
    this.pathInput.value = this.draftPath;
    this.targetSelect.value = this.draftTarget;
    this.showPathError(null);
    this.confirming = null;
    this.setListStatus('');
    this.renderOverview(this.deps?.state.current ?? null);
    void this.deps?.state.refresh();
  }

  isDirty(): boolean {
    return this.draftPath.trim() !== packageSettings.current.libraryPath
      || this.draftTarget !== packageSettings.current.installTarget;
  }

  save(persist: PersistPreference): void {
    if (this.draftTarget !== packageSettings.current.installTarget) {
      packageSettings.update({ installTarget: this.draftTarget });
      persist('packageInstallTarget', this.draftTarget);
    }
    const path = this.draftPath.trim();
    if (path === packageSettings.current.libraryPath || this.savingPath !== null) {
      return;
    }
    if (this.deps) {
      void this.saveLibraryPath(path);
    } else {
      // No engine client to hear a refusal through: saved like any setting.
      packageSettings.update({ libraryPath: path });
      persist('packageLibraryPath', path);
    }
  }

  destroy(): void {
    this.unsubscribe?.();
  }

  // ---------------------------------------------------------------------------
  // The Hub row: read only
  // ---------------------------------------------------------------------------

  private buildHubRow(): HTMLDivElement {
    const field = document.createElement('div');
    field.className = FIELD;
    field.dataset.ref = 'hub';
    const label = document.createElement('label');
    label.className = FIELD_LABEL;
    label.textContent = 'Hub';
    this.hubRow = document.createElement('div');
    this.hubRow.dataset.ref = 'hub-row';
    this.hubRow.className = 'flex items-center gap-2 rounded border border-base-content/10 bg-base-200/60 px-3 py-2 min-w-0';
    const hint = document.createElement('p');
    hint.dataset.ref = 'hub-hint';
    hint.className = FIELD_HINT;
    field.append(label, this.hubRow, hint);
    this.renderHubRow(null, 'loading');
    return field;
  }

  private async refreshHubRow(): Promise<void> {
    if (!this.hubRow || !this.hasHub) {
      return;
    }
    const status = await this.deps.hub.status();
    this.renderHubRow(status, status ? 'ready' : 'unknown');
  }

  private renderHubRow(status: HubStatus | null, phase: 'loading' | 'ready' | 'unknown'): void {
    if (!this.hubRow) {
      return;
    }
    const url = document.createElement('span');
    url.dataset.ref = 'hub-url';
    url.className = 'font-mono text-xs text-base-content/85 truncate';
    url.textContent = status?.hubUrl ?? (phase === 'loading' ? 'Asking the engine…' : 'Unknown: the engine didn\'t answer');
    const who = document.createElement('span');
    who.dataset.ref = 'hub-account';
    who.className = `ml-auto text-xs shrink-0 inline-flex items-center gap-1 ${status?.signedIn ? 'text-base-content/80' : 'text-base-content/50'}`;
    if (status?.signedIn) {
      who.appendChild(HubIcons.span(HubIcons.USER, '[&>svg]:size-3.5'));
      who.append('Signed in as ');
      const handle = document.createElement('span');
      handle.className = 'font-mono';
      handle.textContent = status.signedIn.handle ? `@${status.signedIn.handle}` : 'an unknown handle';
      who.appendChild(handle);
    } else if (status && this.hasAccount) {
      who.textContent = 'Not signed in';
    }
    this.hubRow.replaceChildren(url, who);
    const hint = this.hubRow.parentElement?.querySelector<HTMLParagraphElement>('[data-ref="hub-hint"]');
    if (hint) {
      hint.replaceChildren();
      const mono = (text: string) => {
        const span = document.createElement('span');
        span.className = 'font-mono';
        span.textContent = text;
        return span;
      };
      if (status?.signedIn) {
        hint.append('From your credentials for this hub. Sign out from your handle in the Hub panel, or with ', mono('fluidcad logout'), ' in a terminal.');
      } else if (!this.hasAccount) {
        hint.append('Packages are found and installed from here.');
      } else {
        hint.append('Sign in from the Hub panel, or with ', mono('fluidcad login'), ' in a terminal. Searching and installing work without it.');
      }
      if (this.hasAccount) {
        hint.append(' The address comes from ', mono('FLUIDCAD_HUB_URL'), ' when it is set.');
      }
      if (status && !status.reachable) {
        hint.append(' The hub doesn\'t answer right now.');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Library folder
  // ---------------------------------------------------------------------------

  /**
   * The one setting the engine checks before it keeps it: saved on its own
   * so a refusal can be shown, with the draft (and the tab's dot) left as
   * they were.
   */
  private async saveLibraryPath(path: string): Promise<void> {
    if (!this.deps) {
      return;
    }
    this.savingPath = path;
    this.showPathError(null);
    const before = packageSettings.current.libraryPath;
    const answer = await this.deps.state.client.savePreferences({ packageLibraryPath: path });
    this.savingPath = null;
    if (answer.ok === false) {
      this.showPathError(answer.error);
      this.ctx.changed();
      return;
    }
    packageSettings.update({ libraryPath: typeof answer.prefs.packageLibraryPath === 'string' ? answer.prefs.packageLibraryPath : path });
    // A Cancel while the save was out reset the draft to the old folder; it
    // follows the saved one instead.
    if (this.draftPath.trim() === before || this.draftPath.trim() === path) {
      this.draftPath = packageSettings.current.libraryPath;
      this.pathInput.value = this.draftPath;
    }
    this.ctx.changed();
    await this.deps.state.refresh();
    this.deps.onLibraryChanged();
  }

  private async browse(): Promise<void> {
    const api = desktop();
    if (!api) {
      return;
    }
    const current = this.draftPath.trim() || this.deps?.state.current?.library.path;
    const picked = await api.showOpenDialog({
      title: 'Choose the package library folder',
      ...(current ? { defaultPath: current } : {}),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (!picked || picked.length === 0) {
      return;
    }
    this.draftPath = picked[0];
    this.pathInput.value = picked[0];
    this.showPathError(null);
    this.ctx.changed();
  }

  private showPathError(text: string | null): void {
    this.pathError.textContent = text ?? '';
    this.pathError.classList.toggle('hidden', text === null);
  }

  // ---------------------------------------------------------------------------
  // The library's packages and the copy offer
  // ---------------------------------------------------------------------------

  private renderOverview(overview: PackagesOverview | null): void {
    const hasLibrary = this.deps?.state.hasLibrary ?? true;
    this.introEl.textContent = 'Packages bring custom features, parts and workspaces. '
      + (hasLibrary
        ? 'A package installs once into your library and every project can use it; a project records only the version it uses.'
        : 'A package installs into the project that uses it, in its packages/ folder.');
    for (const el of this.libraryEls) {
      el.classList.toggle('hidden', !hasLibrary);
    }
    this.renderPathHint(overview);
    this.renderOffer(overview);
    this.listEl.replaceChildren();
    const packages = overview?.library.packages ?? null;
    if (packages === null) {
      this.listEl.appendChild(PackagesTab.empty(this.deps ? 'Reading your library…' : 'The library is listed when the engine is up.'));
      return;
    }
    if (packages.length === 0) {
      this.listEl.appendChild(PackagesTab.empty('No packages in your library yet.'));
      return;
    }
    for (const entry of packages) {
      this.listEl.appendChild(this.libraryRow(entry));
    }
  }

  private renderPathHint(overview: PackagesOverview | null): void {
    if (!overview) {
      this.pathHint.textContent = 'Empty uses the default folder.';
      return;
    }
    const { path, source } = overview.library;
    if (source === 'env') {
      this.pathHint.textContent = `FLUIDCAD_PACKAGES is set, so this engine uses ${path}; the folder here applies once it isn't.`;
    } else if (source === 'default') {
      this.pathHint.textContent = `In use: ${path} (the default; leave the field empty to keep it).`;
    } else {
      this.pathHint.textContent = `In use: ${path}.`;
    }
  }

  private renderOffer(overview: PackagesOverview | null): void {
    const offer = overview?.libraryOffer ?? null;
    this.offerEl.replaceChildren();
    this.offerEl.classList.toggle('hidden', offer === null);
    if (!offer || !this.deps) {
      return;
    }
    const text = document.createElement('span');
    text.className = 'text-base-content/85';
    const names = offer.packages.map((p) => PackageText.label(p.name, p.version)).join(', ');
    const count = offer.packages.length === 1 ? '1 package' : `${offer.packages.length} packages`;
    const them = offer.packages.length === 1 ? 'it' : 'them';
    text.textContent = `The folder you left, ${offer.path}, still holds ${count} (${names}). Copy ${them} into the new library folder? Nothing moves by itself.`;
    const actions = document.createElement('div');
    actions.className = 'flex justify-end gap-2';
    const leave = document.createElement('button');
    leave.type = 'button';
    leave.dataset.action = 'leave';
    leave.className = 'btn btn-ghost btn-xs';
    leave.textContent = 'Leave them';
    leave.addEventListener('click', () => void this.dismissOffer());
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.dataset.action = 'copy-offer';
    copy.className = 'btn btn-primary btn-xs';
    copy.textContent = 'Copy packages';
    copy.addEventListener('click', () => void this.copyOffer());
    actions.append(leave, copy);
    this.offerEl.append(text, actions);
  }

  private libraryRow(entry: InstalledPackage): HTMLDivElement {
    const key = `${entry.name}@${entry.version}`;
    const row = document.createElement('div');
    row.dataset.package = key;
    row.className = 'flex items-center gap-2 px-3 py-1.5 border-b border-base-content/[0.07] last:border-b-0';
    const text = document.createElement('div');
    text.className = 'flex-1 min-w-0';
    const title = document.createElement('div');
    title.className = 'flex items-baseline gap-1.5 min-w-0';
    const name = document.createElement('span');
    name.className = 'text-xs font-medium text-base-content/90 truncate';
    name.textContent = entry.name;
    const version = document.createElement('span');
    version.className = 'text-[11px] text-base-content/55 tabular-nums shrink-0';
    version.textContent = entry.version;
    title.append(name, version);
    const meta = document.createElement('div');
    meta.className = 'text-[11px] text-base-content/50 truncate';
    meta.textContent = PackageText.installed(entry);
    meta.title = entry.directory;
    text.append(title, meta);
    // Its workspaces, and what their pages may do: in every project, from the library.
    const workspaces = PackageWorkspaceLines.of(entry.manifest);
    if (workspaces) {
      text.appendChild(workspaces);
    }
    row.appendChild(text);

    if (this.confirming === key) {
      const ask = document.createElement('span');
      ask.className = 'text-[11px] text-base-content/70 shrink-0';
      ask.textContent = 'Projects using it will ask for it again.';
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.dataset.action = 'confirm-remove';
      confirm.className = 'btn btn-error btn-xs shrink-0';
      confirm.textContent = 'Remove';
      confirm.addEventListener('click', () => void this.remove(entry));
      const keep = document.createElement('button');
      keep.type = 'button';
      keep.dataset.action = 'keep';
      keep.className = 'btn btn-ghost btn-xs shrink-0';
      keep.textContent = 'Keep';
      keep.addEventListener('click', () => {
        this.confirming = null;
        this.renderOverview(this.deps?.state.current ?? null);
      });
      row.append(ask, keep, confirm);
      return row;
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.action = 'remove';
    remove.className = 'btn btn-ghost btn-square btn-xs text-error/80 shrink-0';
    remove.title = `Remove ${PackageText.label(entry.name, entry.version)} from your library`;
    remove.innerHTML = `<span class="[&>svg]:size-3.5">${ICON_TRASH}</span>`;
    remove.disabled = !this.deps;
    remove.addEventListener('click', () => {
      this.confirming = key;
      this.renderOverview(this.deps?.state.current ?? null);
    });
    row.appendChild(remove);
    return row;
  }

  private async remove(entry: InstalledPackage): Promise<void> {
    if (!this.deps) {
      return;
    }
    this.confirming = null;
    const answer = await this.deps.state.client.remove(entry.name, entry.version, 'library');
    if (answer.ok === false) {
      this.setListStatus(answer.error, true);
    } else {
      const label = PackageText.label(entry.name, entry.version);
      this.setListStatus(answer.strandedPin
        ? `Removed ${label}. This project still uses it and asks for it again until it is installed.`
        : `Removed ${label}.`);
    }
    await this.deps.state.refresh();
    this.deps.onLibraryChanged();
  }

  private async copyOffer(): Promise<void> {
    if (!this.deps) {
      return;
    }
    const answer = await this.deps.state.client.copyLibraryOffer();
    if (answer.ok === false) {
      this.setListStatus(answer.error, true);
    } else {
      const copied = answer.copies.filter((c) => c.status !== 'refused').length;
      const refused = answer.copies.filter((c) => c.status === 'refused');
      const copiedText = copied === 1 ? 'Copied 1 package into your library.' : `Copied ${copied} packages into your library.`;
      this.setListStatus(refused.length === 0
        ? copiedText
        : `${copiedText} ${refused.map((c) => c.error ?? PackageText.label(c.name, c.version)).join(' ')}`, refused.length > 0);
    }
    await this.deps.state.refresh();
    this.deps.onLibraryChanged();
  }

  private async dismissOffer(): Promise<void> {
    if (!this.deps) {
      return;
    }
    await this.deps.state.client.dismissLibraryOffer();
    await this.deps.state.refresh();
  }

  private setListStatus(text: string, isError = false): void {
    this.listStatus.textContent = text;
    this.listStatus.className = `text-xs mt-2 min-h-4 ${isError ? 'text-error' : 'text-base-content/60'}`;
  }

  private static empty(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.dataset.ref = 'empty';
    el.className = 'text-[11px] text-base-content/40 text-center py-3';
    el.textContent = text;
    return el;
  }
}
