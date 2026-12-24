import type { HubClient, HubStatus, PackagesClient, PackageTarget } from '../../api';
import { HubAccount } from './hub-account';
import { HubIcons } from './hub-icons';
import { HubInstallTarget, type HubInstalled, type HubTargetMemory } from './hub-install-control';
import { HubPackageView } from './hub-package-view';
import { HubPanelState } from './hub-panel-state';
import type { HubEngine } from './hub-row';
import { HubSearchView } from './hub-search-view';
import type { LeftSlot } from '../left-slot';
import './hub-panel.css';

export type HubPanelDeps = {
  /** `#fluidcad-viewer`, the positioning context every overlay shares. */
  container: HTMLElement;
  hub: HubClient;
  packages: PackagesClient;
  /** Settings → Packages' "New packages go to": where the install target starts. */
  installSetting(): PackageTarget;
  /** Whether a project is open (pins, the project target). */
  projectOpen(): boolean;
  /** Whether there is a user library to install into; one is assumed when absent. */
  hasLibrary?(): boolean;
  /** Whether anyone can sign in to the hub here; assumed when absent. {@link HubPanel.syncAccount} hears of a change. */
  hasAccount?(): boolean;
  /** Where each project keeps its last install target (H12); absent, the choice lasts while the page is open. */
  targetMemory?: HubTargetMemory;
  /** Open a web page in the user's browser, through the host. */
  openExternal(url: string): void;
  /** A package was installed or upgraded: the catalogs, the scene and the Packages overview catch up. */
  onPackagesChanged(installed: HubInstalled): void;
  /**
   * The left slot it shares with the code editor: opening the panel closes
   * whatever holds it, and the panel opens at the slot's shared width.
   */
  slot: LeftSlot;
  onOpenChange?(open: boolean): void;
  /** Timers for the search debounce and for following a sign-in (tests). */
  timers?: ConstructorParameters<typeof HubPanelState>[1];
};

const MIN_WIDTH = 280;

/**
 * The Hub panel (hub-plan H11): search the hub, read a package, install it,
 * docked on the left from the rail's Hub button.
 *
 * **One slot with the code editor** (decision 5): it docks in the
 * {@link LeftSlot} where the editor pane does and takes width the same way
 * (`--fluidcad-editor-width`, which insets the scene), at the shared width;
 * opening it closes the editor, and opening the editor closes it (the slot
 * calls its {@link close}, which leaves the width to the editor). On a
 * narrow window it covers the scene, as the editor does. Hosts without the
 * in-app editor (VS Code, Neovim) dock it the same way.
 *
 * The header says "FluidCAD Hub" (the address is in Settings → Packages)
 * and who is signed in, with Sign in when nobody is ({@link HubAccount}:
 * `fluidcad login`'s flow, run by the engine); your own handle there opens
 * the account's menu with Sign out (`fluidcad logout`'s). Below it, the
 * search ({@link HubSearchView}) or a package ({@link HubPackageView}),
 * whose Results control comes back to the search where it was (with the
 * count of a like made there in its row, `HubPanelState.noteLikes`). A
 * publisher's handle in a result (`@scope`) or a package's byline lists
 * that publisher's packages ({@link showPublisher}).
 */
export class HubPanel {
  readonly el: HTMLElement;
  readonly state: HubPanelState;
  private readonly offlineDot: HTMLSpanElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly account: HubAccount;
  private readonly search: HubSearchView;
  private readonly detail: HubPackageView;
  private readonly target: HubInstallTarget;
  private status: HubStatus | null = null;
  private open = false;
  private readonly leaveSlot: () => void;
  private view: 'search' | 'package' = 'search';
  private searchScroll = 0;
  private searchStale = false;
  /** Who waits on {@link signIn}'s outcome. */
  private readonly signInWaiters: ((signedIn: boolean) => void)[] = [];

  constructor(private readonly deps: HubPanelDeps) {
    this.leaveSlot = deps.slot.register(this);
    this.state = new HubPanelState(deps.hub, deps.timers);
    this.target = new HubInstallTarget(() => deps.installSetting(), () => deps.projectOpen(), deps.targetMemory ?? null, () => deps.hasLibrary?.() ?? true);
    void this.target.restore();

    this.el = document.createElement('aside');
    this.el.dataset.role = 'hub-panel';
    this.el.setAttribute('aria-label', 'FluidCAD Hub');
    this.el.className =
      'absolute left-[var(--fluidcad-rail-width,0px)] top-[var(--fluidcad-chrome-top,104px)] bottom-0 z-[115] '
      + 'flex flex-col bg-base-100 text-base-content border-r border-base-content/10 text-hub-md hidden';

    const header = document.createElement('div');
    header.className = 'flex items-center gap-2 h-11 shrink-0 pl-3 pr-1.5 border-b border-base-content/10';
    header.appendChild(HubIcons.span(HubIcons.PACKAGES, '[&>svg]:size-4 text-base-content/60'));
    const title = document.createElement('span');
    title.className = 'text-hub-md font-medium text-base-content/90 shrink-0';
    title.textContent = 'FluidCAD Hub';
    this.offlineDot = document.createElement('span');
    this.offlineDot.dataset.ref = 'offline-dot';
    this.offlineDot.className = 'size-1.5 rounded-full bg-error shrink-0 hidden';
    this.offlineDot.title = 'The hub doesn’t answer';
    const spacer = document.createElement('span');
    spacer.className = 'ml-auto';
    this.account = new HubAccount({
      hub: deps.hub,
      openExternal: (url) => deps.openExternal(url),
      onSignedIn: () => this.signedIn(),
      onSignInEnded: (login) => this.settleSignIn(login.status === 'signed-in'),
      onSignedOut: () => this.signedOut(),
      hubHost: () => this.host(),
      timers: deps.timers,
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.dataset.ref = 'close';
    close.className = 'btn btn-ghost btn-square btn-xs text-base-content/60';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close the Hub panel');
    close.appendChild(HubIcons.span(HubIcons.CLOSE, '[&>svg]:size-4'));
    close.addEventListener('click', () => this.close());
    this.closeButton = close;
    header.append(title, this.offlineDot, spacer, this.account.el, close);

    this.search = new HubSearchView({
      state: this.state,
      onOpen: (name) => void this.openPackage(name),
      onPublisher: (handle) => this.showPublisher(handle),
      hubHost: () => this.host(),
      engine: () => this.engine(),
    });
    this.detail = new HubPackageView({
      hub: deps.hub,
      packages: deps.packages,
      target: this.target,
      engine: () => this.engine(),
      hubUrl: () => this.status?.hubUrl ?? null,
      projectOpen: () => deps.projectOpen(),
      hasAccount: () => this.hasAccount(),
      openExternal: (url) => deps.openExternal(url),
      onBack: () => this.showSearch(),
      onPublisher: (handle) => this.showPublisher(handle),
      signIn: () => void this.account.signIn(),
      signInAgain: () => void this.account.signInAgain(),
      onLikes: (name, likes) => this.state.noteLikes(name, likes),
      onInstalled: (installed) => {
        this.searchStale = true;
        deps.onPackagesChanged(installed);
      },
    });
    this.detail.el.classList.add('hidden');
    this.state.subscribe((snapshot) => {
      this.offlineDot.classList.toggle('hidden', snapshot.mode !== 'offline');
    });

    this.el.append(header, this.account.strip, this.search.el, this.detail.el, deps.slot.resizeHandle());
    deps.container.appendChild(this.el);
    this.renderAccount();
    window.addEventListener('resize', this.onResize);
  }

  isOpen(): boolean {
    return this.open;
  }

  toggle(): void {
    if (this.open) {
      this.close();
    } else {
      this.show();
    }
  }

  /** Open the panel on the search (its first open searches and reads the status). */
  show(): void {
    if (!this.open) {
      // Whatever held the slot (the code editor) closes first.
      this.deps.slot.take(this, { el: this.el, minWidth: MIN_WIDTH });
      this.open = true;
      this.el.classList.remove('hidden');
      this.deps.onOpenChange?.(true);
    }
    void this.refreshStatus();
    if (this.hasAccount()) {
      void this.account.resume();
    }
    if (!this.state.started) {
      this.state.search();
    } else if (this.searchStale && this.view === 'search') {
      this.searchStale = false;
      this.state.refresh();
    }
    if (this.view === 'search') {
      this.search.focus();
    }
  }

  /**
   * Close the panel: the scene gets its width back — unless another
   * occupant (the code editor) is taking the slot, which keeps the width
   * it just set for itself.
   */
  close(): void {
    if (!this.open) {
      return;
    }
    this.open = false;
    this.el.classList.add('hidden');
    this.deps.slot.release(this);
    this.deps.onOpenChange?.(false);
  }

  /**
   * Sign in from elsewhere in the page (the Publish dialog, ui-packages-plan
   * N4): the panel opens and runs its header's own sign-in, so the wait,
   * the Cancel and any notice are the panel's. Resolves once the sign-in
   * has ended — true when signed in, false otherwise (denied, expired,
   * cancelled, failed, or one that couldn't start). A sign-in already
   * waiting is joined, not restarted.
   */
  async signIn(): Promise<boolean> {
    this.show();
    const ended = new Promise<boolean>((resolve) => this.signInWaiters.push(resolve));
    await this.account.signIn();
    if (!this.account.signingIn) {
      // Refused before it started (the hub didn't answer), or nothing to wait on.
      this.settleSignIn(false);
    }
    return ended;
  }

  /** Open a package's detail directly (a row; tests). */
  async openPackage(name: string): Promise<void> {
    this.searchScroll = this.search.el.querySelector<HTMLElement>('[data-ref="results"]')?.scrollTop ?? 0;
    this.view = 'package';
    this.search.el.classList.add('hidden');
    this.detail.el.classList.remove('hidden');
    await this.detail.show(name);
  }

  /** Open the panel on a search for `q` (Quick Find's "Search the hub" row). */
  searchFor(q: string): void {
    this.show();
    if (this.view === 'package') {
      this.showSearch();
    }
    this.state.setQuery(q);
    this.search.focus();
  }

  /** Back to the results where they were; their marks are read again after an install. */
  showSearch(): void {
    this.view = 'search';
    this.detail.el.classList.add('hidden');
    this.search.el.classList.remove('hidden');
    const results = this.search.el.querySelector<HTMLElement>('[data-ref="results"]');
    if (results) {
      results.scrollTop = this.searchScroll;
    }
    if (this.searchStale) {
      this.searchStale = false;
      this.state.refresh();
    }
  }

  /**
   * A publisher's packages (a clicked handle): the search for `@handle`,
   * every filter cleared, page 1, the sort kept; from a package's detail
   * too, which goes back to the results for it.
   */
  showPublisher(handle: string): void {
    this.searchScroll = 0;
    this.searchStale = false;
    if (this.view === 'package') {
      this.view = 'search';
      this.detail.el.classList.add('hidden');
      this.search.el.classList.remove('hidden');
    }
    this.state.showPublisher(handle);
    const results = this.search.el.querySelector<HTMLElement>('[data-ref="results"]');
    if (results) {
      results.scrollTop = 0;
    }
  }

  /**
   * The user chose where an install goes on the agent's install card: the
   * panel's installs go there too, and the project remembers it, as a
   * choice in the Install dropdown would.
   */
  setInstallTarget(target: PackageTarget): void {
    this.target.set(target);
    this.detail.installTargetChanged();
  }

  /** Whether anyone can sign in here became known: without that nothing offers it. */
  syncAccount(): void {
    if (this.hasAccount()) {
      this.closeButton.before(this.account.el);
    } else {
      this.account.el.remove();
    }
  }

  private hasAccount(): boolean {
    return this.deps.hasAccount?.() ?? true;
  }

  /** The library or the project changed elsewhere (an install from the banner, a removal): the marks are read again. */
  packagesChanged(): void {
    if (this.view === 'search') {
      this.state.refresh();
    } else {
      this.searchStale = true;
      void this.detail.reload();
    }
  }

  get currentView(): 'search' | 'package' {
    return this.view;
  }

  get hubStatus(): HubStatus | null {
    return this.status;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.leaveSlot();
    this.account.destroy();
    this.state.dispose();
    this.search.destroy();
    this.detail.destroy();
    this.el.remove();
  }

  // ---------------------------------------------------------------------------

  private async refreshStatus(): Promise<void> {
    const answer = await this.deps.hub.status();
    if (answer.ok === false) {
      return;
    }
    this.status = answer.status;
    this.renderAccount();
  }

  private renderAccount(): void {
    this.offlineDot.classList.toggle('hidden', this.status?.reachable !== false && this.state.snapshot.mode !== 'offline');
    this.account.setStatus(this.status);
    this.detail.setSignedIn(this.status ? this.status.signedIn !== null : null);
  }

  /** Whoever asked {@link signIn} hears how it ended. */
  private settleSignIn(signedIn: boolean): void {
    for (const resolve of this.signInWaiters.splice(0)) {
      resolve(signedIn);
    }
  }

  /** A sign-in from the header finished: the status names the handle; an open package is read again (an owner sees more). */
  private signedIn(): void {
    void this.refreshStatus();
    this.accountChanged(true);
  }

  /** Signed out from the header: the status says so; an open package is read again (an owner saw more). */
  private async signedOut(): Promise<void> {
    // FLUIDCAD_HUB_TOKEN may still sign in: the status read next says so.
    this.accountChanged(false);
    await this.refreshStatus();
  }

  /**
   * The engine signs the hub's requests as someone else now (`signedIn`:
   * whether anyone). The results are anonymous (the bridge searches
   * without the token), so only a package's detail, its versions and
   * whether you like it are read again.
   */
  private accountChanged(signedIn: boolean): void {
    this.detail.accountChanged(this.view === 'package', signedIn);
  }

  private host(): string | null {
    if (!this.status) {
      return null;
    }
    try {
      return new URL(this.status.hubUrl).host;
    } catch {
      return this.status.hubUrl;
    }
  }

  private engine(): HubEngine {
    return { engine: this.status?.engine ?? null, sdk: this.status?.sdk ?? null, hasLibrary: this.deps.hasLibrary?.() ?? true };
  }

  /** The window changed size: cover the scene below 640 px, or stop covering it. */
  private readonly onResize = (): void => {
    if (this.open) {
      this.deps.slot.layout();
    }
  };
}
