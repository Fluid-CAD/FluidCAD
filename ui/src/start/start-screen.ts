import { closePopupMenu, isPopupMenuOpen } from '../ui/popup-menu';
import { AskDialog } from './ask-dialog';
import { ContractError } from './contract-guards';
import { EngineDialog } from './engine-dialog';
import { FolderPicker } from './folder-picker';
import { START_SCREEN_PROTOCOL, type ProjectDialogs, type ProjectStorage, type StartProject, type StartScreenHost } from './host';
import { LearnPanel } from './learn-panel';
import { Notices } from './notices';
import { OpeningOverlay } from './opening-overlay';
import { PackageNameDialog } from './package-name-dialog';
import { PROTOCOL_MISMATCH, problemText, Refusal } from './problem';
import { ProjectFileDrop } from './project-file-drop';
import { ProjectGrid } from './project-grid';
import { SamplesPanel } from './samples-panel';
import { StartTopBar } from './start-top-bar';
import { StoredCopy } from './stored-copy';
// For what it does as it loads: it marks the page with its density before
// the screen below builds anything (the menus bring it in too; said here so
// that no reshuffle of theirs takes it away).
import '../ui/density';
// And for what these two do as they load, which the workspace gets through
// its top bar and its left slot and this page has neither of: the modals
// here (the folder picker, the engine and package dialogs) are lifted clear
// of the on-screen keyboard, and the icon buttons get their names.
import '../ui/keyboard-inset';
import '../ui/icon-button-names';

/** Only a theme name reaches `data-theme`; anything else is ignored. */
const THEME_NAME = /^[\w-]+$/;

/**
 * The start screen: where the desktop app's windows and `npx fluidcad`'s
 * browser tabs begin. A top bar with Open Project, New Package and New
 * Project, the feed's notifications, the recent projects, and "Learn
 * FluidCAD". In the desktop app, opening a project shows this page under the
 * opening overlay until the project's own page takes its place in the same
 * window. In a browser the project opens in a tab of its own, which shows the
 * overlay alone (`project-tab-screen.ts`) while this page stays as it is.
 *
 * New Package makes a package project (U2): with native dialogs the page
 * asks the `@handle/name` in a small dialog of its own first, then the native
 * folder dialog follows; the browser's folder picker asks both at once.
 *
 * A host that is no launcher (the web app) may keep the projects itself, take
 * them as files, have samples to start from, and lack what only a launcher can
 * do; it says so, and the page offers what there is.
 *
 * Everything it shows comes from the host and every action goes back to it;
 * the page keeps no state of its own beyond what is on screen. It re-reads the
 * recents, the feed and the theme whenever the window regains focus, and the
 * recents whenever the shell says they changed.
 */
export class StartScreen {
  private readonly topBar: StartTopBar;
  private readonly problem: HTMLDivElement;
  private readonly notices: Notices;
  private readonly grid: ProjectGrid;
  /** For a host that has some. */
  private readonly samples: SamplesPanel | null;
  private readonly learn: LearnPanel;
  private readonly overlay: OpeningOverlay;
  private readonly engineDialog: EngineDialog;
  /** The page's own folder picker, for a host without native dialogs (a browser). */
  private readonly folderPicker: FolderPicker | null;
  /** New Package's name dialog, for a host with native dialogs (the desktop app); the picker asks the name otherwise. */
  private readonly packageNameDialog: PackageNameDialog | null;
  /** The page's own questions, for a host that has some. */
  private readonly askDialog: AskDialog | null;
  /** Where projects come as files. */
  private readonly projectFile: ProjectFileDrop | null;
  private readonly content: HTMLElement;
  private home = '';
  /** The folder every project lives in, when the launcher keeps them in one. */
  private projectsRoot: string | null = null;
  /** The problem line holds a {@link Refusal}: an answer to the last thing asked, which the next one makes old. */
  private showsRefusal = false;
  /** The list on screen, to tell whether another is any different. */
  private drawnList = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly host: StartScreenHost,
  ) {
    root.classList.add('relative', 'flex', 'flex-col', 'overflow-hidden');

    const dialogs = host.dialogs;
    this.folderPicker =
      dialogs.kind === 'page'
        ? new FolderPicker(dialogs, {
            open: (path) => void this.run(() => this.host.open(path)),
            create: (path, options) => void this.run(() => dialogs.create(path, options)),
          })
        : null;
    const hasPackages = !host.lacks?.has('packages');
    this.packageNameDialog = dialogs.kind === 'native' && hasPackages ? new PackageNameDialog() : null;
    this.askDialog = host.onQuestion || host.storage || dialogs.kind === 'name' ? new AskDialog() : null;
    host.onQuestion?.((question) => this.askDialog!.confirm(question));
    this.projectFile = host.projectFiles
      ? new ProjectFileDrop(root, host.projectFiles, {
          open: (file) => void this.act(() => host.projectFiles!.open(file)),
          refuse: (refusal) => this.report(refusal),
        })
      : null;
    this.topBar = new StartTopBar(
      {
        openProject: () =>
          this.act(async () => (dialogs.kind === 'native' ? dialogs.open() : this.folderPicker!.show('open'))),
        newProject: () => this.act(() => this.newProject(dialogs)),
        newPackage: () => this.act(() => this.newPackage(dialogs)),
        openFile: () => this.act(async () => this.projectFile!.choose()),
      },
      { open: dialogs.kind !== 'name', openFile: this.projectFile !== null, newPackage: hasPackages },
    );

    this.problem = document.createElement('div');
    this.problem.className = 'hidden alert alert-error alert-soft mb-6 text-sm';
    this.problem.setAttribute('role', 'alert');

    this.notices = new Notices({
      dismiss: (id) => void this.run(() => this.host.dismissNotification(id)),
      openLink: (url) => void this.run(() => this.host.openLink(url)),
    });
    this.grid = new ProjectGrid(
      {
        open: (project) => this.act(() => this.host.open(project.path)),
        changeEngine: (project) => void this.openEngineDialog(project),
        close: (project) => this.run(async () => {
          const result = await this.host.close(project.path);
          if (!result.ok) {
            this.showProblem(result.error ?? `${project.name} could not be closed.`);
          }
          await this.refreshProjects();
        }),
        forget: (project) => this.act(async () => {
          await this.host.forget(project.path);
          await this.refreshProjects();
        }),
        download: (project) => this.change(project, (storage) => storage.download(project.path)),
        rename: (project) => this.change(project, async (storage) => {
          const name = await this.askDialog!.askName({ title: 'Rename project', label: 'Project name', value: project.name, action: 'Rename' });
          if (name !== null && name !== project.name) {
            await storage.rename(project.path, name);
          }
        }),
        delete: (project) => this.change(project, async (storage) => {
          const text = `Its files are deleted from this browser for good. ${StoredCopy.loss(project.stored!)}`;
          if (await this.askDialog!.confirm({ title: `Delete “${project.name}”?`, text, action: 'Delete', danger: true })) {
            await storage.delete(project.path);
          }
        }),
      },
      root,
    );
    this.samples = host.samples ? new SamplesPanel(host.samples.all, ({ id }) => void this.act(() => host.samples!.open(id))) : null;
    // Which of the two there is to see is known once the projects are.
    this.grid.element.classList.toggle('hidden', this.samples !== null);
    this.learn = new LearnPanel((url) => void this.run(() => this.host.openLink(url)));

    const column = document.createElement('div');
    column.className = 'max-w-[1100px] mx-auto px-6 pt-6 pb-10';
    column.append(this.problem, this.notices.element, this.grid.element, ...(this.samples ? [this.samples.element] : []), this.learn.element, ...(host.links ? [StartScreen.footer(host.links)] : []));
    this.content = document.createElement('main');
    this.content.className = 'flex-1 min-h-0 overflow-y-auto';
    this.content.appendChild(column);
    this.content.addEventListener('scroll', () => closePopupMenu());

    this.overlay = new OpeningOverlay({
      cancel: () => void this.run(() => this.host.cancelOpen()),
      retry: () => void this.run(() => this.host.retryOpen()),
    });
    this.engineDialog = new EngineDialog(this.host, { applied: () => void this.refreshProjects() });

    root.replaceChildren(
      this.topBar.element,
      this.content,
      this.overlay.element,
      this.engineDialog.element,
      ...(this.folderPicker ? [this.folderPicker.element] : []),
      ...(this.packageNameDialog ? [this.packageNameDialog.element] : []),
      ...(this.askDialog ? [this.askDialog.element] : []),
      ...(this.projectFile ? [this.projectFile.element] : []),
    );
  }

  private static footer(links: NonNullable<StartScreenHost['links']>): HTMLElement {
    const footer = document.createElement('footer');
    footer.className = 'mt-10 pt-4 border-t border-base-content/10 flex flex-wrap gap-x-5 gap-y-1 text-xs text-base-content/60';
    footer.append(...links.map(({ label, url }) => {
      const link = document.createElement('a');
      link.className = 'link link-hover hover:text-base-content/90';
      link.textContent = label;
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      return link;
    }));
    return footer;
  }

  /** New Project: a native dialog or the page's picker asks where, and a host that keeps the projects needs a name alone. */
  private async newProject(dialogs: ProjectDialogs): Promise<void> {
    if (dialogs.kind === 'native') {
      await dialogs.create();
    } else if (dialogs.kind === 'page') {
      await this.folderPicker!.show('create', this.projectsRoot);
    } else {
      const name = await this.askDialog!.askName({ title: 'New project', label: 'Project name', action: 'Create' });
      if (name !== null) {
        await dialogs.create(name);
      }
    }
  }

  /**
   * New Package: the name first, then the folder. The browser's picker takes
   * both; with native dialogs the page's own dialog asks the name and the
   * native folder dialog follows, as New Project shows it.
   */
  private async newPackage(dialogs: ProjectDialogs): Promise<void> {
    if (dialogs.kind === 'page') {
      await this.folderPicker!.show('create', this.projectsRoot, { kind: 'package' });
      return;
    }
    const name = await this.packageNameDialog!.ask();
    if (name !== null && dialogs.kind === 'native') {
      await dialogs.create({ package: name });
    }
  }

  /** Introduce the page to its host, subscribe, and draw everything once. */
  async start(): Promise<void> {
    try {
      const hello = await this.host.hello(START_SCREEN_PROTOCOL);
      if (!hello.ok) {
        this.showProblem(PROTOCOL_MISMATCH);
        return;
      }
      this.home = hello.home;
      this.projectsRoot = hello.projectsRoot;
      this.topBar.setProjectsRoot(this.projectsRoot, this.home);
    } catch (err) {
      this.report(err);
      return;
    }

    this.host.onWindowState((state) => this.showWindowState(state));
    this.host.onChanged(() => void this.refreshProjects());
    // File › New Package… in the desktop app: the same flow as the bar's button, buttons waiting alike.
    this.host.onCommand((command) => {
      if (command === 'new-package') {
        void this.topBar.newPackage();
      }
    });
    this.host.onUpgradeProgress((progress) => this.engineDialog.progress(progress));
    // A screen answers the window only while its page is in the document:
    // one that was taken away redraws nothing and closes nobody's menu.
    const whileShown = (react: () => void) => () => {
      if (this.root.isConnected) {
        react();
      }
    };
    window.addEventListener('focus', whileShown(() => {
      void this.refreshAppearance();
      void this.refreshProjects();
      void this.refreshFeed();
    }));
    window.addEventListener('blur', whileShown(() => closePopupMenu()));
    window.addEventListener('resize', whileShown(() => closePopupMenu()));

    await Promise.all([
      this.run(async () => this.showWindowState(await this.host.windowState())),
      this.refreshAppearance(),
      this.refreshProjects(),
      this.refreshFeed(),
    ]);
  }

  private async refreshProjects(): Promise<void> {
    await this.run(async () => {
      const list = await this.host.list();
      const drawn = JSON.stringify(list);
      if (this.host.storage && isPopupMenuOpen() && drawn === this.drawnList) {
        // The very click that opened the menu brought the window forward, which is when the list is read again.
        return;
      }
      this.drawnList = drawn;
      const { projects, unavailable } = list;
      closePopupMenu();
      this.grid.render(projects, {
        home: this.home,
        rooted: this.projectsRoot !== null,
        kept: this.host.dialogs.kind === 'name',
        lacks: this.host.lacks,
        unavailable,
      });
      // Before the first project the samples say more than an empty list does.
      const onlySamples = this.samples !== null && projects.length === 0 && !unavailable;
      this.grid.element.classList.toggle('hidden', onlySamples);
      this.samples?.render({ shown: !unavailable, below: !onlySamples });
      if (this.host.storage) {
        this.topBar.setAvailable(!unavailable);
      }
    });
  }

  /** Something done to one project the host keeps, whose card then has the keyboard again. */
  private change(project: StartProject, action: (storage: ProjectStorage) => Promise<void>): Promise<void> {
    return this.act(async () => {
      await action(this.host.storage!);
      await this.refreshProjects();
      this.grid.focus(project);
    });
  }

  /** The feed is a nicety: offline, or unreadable, the page simply has no notices or tutorials. */
  private async refreshFeed(): Promise<void> {
    try {
      const feed = await this.host.feed();
      this.notices.render(feed.notifications);
      this.learn.render(feed.tutorials);
    } catch (err) {
      if (err instanceof ContractError) {
        this.report(err);
      }
    }
  }

  /** A project window may have changed the theme while this one sat behind it. */
  private async refreshAppearance(): Promise<void> {
    await this.run(async () => {
      const { theme } = await this.host.appearance();
      const html = document.documentElement;
      if (THEME_NAME.test(theme) && html.getAttribute('data-theme') !== theme) {
        html.setAttribute('data-theme', theme);
      }
    });
  }

  private showWindowState(state: Parameters<OpeningOverlay['render']>[0]): void {
    this.overlay.render(state);
    // Behind the overlay nothing is reachable, by pointer or by Tab.
    this.content.inert = this.overlay.visible;
    this.topBar.element.inert = this.overlay.visible;
    if (this.overlay.visible) {
      closePopupMenu();
      this.engineDialog.close();
      this.folderPicker?.close();
      this.packageNameDialog?.close();
      this.askDialog?.close();
    }
  }

  private async openEngineDialog(project: StartProject): Promise<void> {
    closePopupMenu();
    await this.run(() => this.engineDialog.open(project));
  }

  /** {@link run} for something the user asked for, which makes the answer to what they asked before old. */
  private act(action: () => Promise<void>): Promise<void> {
    if (this.showsRefusal) {
      this.showsRefusal = false;
      this.problem.classList.add('hidden');
    }
    return this.run(action);
  }

  /**
   * Run one host call; a failure becomes a line on the page instead of an
   * unhandled rejection. The action starts synchronously, inside the event
   * that asked for it: a browser opens a project's tab only then.
   */
  private async run(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (err) {
      this.report(err);
    }
  }

  private report(err: unknown): void {
    const isRefusal = err instanceof Refusal;
    if (!(err instanceof ContractError) && !isRefusal) {
      console.error('[start screen]', err);
    }
    this.showProblem(problemText(err));
    this.showsRefusal = isRefusal;
    if (isRefusal) {
      // The line is above the projects, which may be scrolled out of sight.
      this.content.scrollTop = 0;
    }
  }

  private showProblem(message: string): void {
    this.problem.textContent = message;
    this.problem.classList.remove('hidden');
  }
}
