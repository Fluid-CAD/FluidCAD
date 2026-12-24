import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { builtinEngine, pruneEngines, setBuiltinEngineLocation } from '../../launcher/src/engine/cache';
import { EngineTransport } from '../../launcher/src/engine/download';
import { EngineScratch } from '../../launcher/src/engine/scratch';
import { thumbnailsDir } from '../../launcher/src/paths';
import { pinnedVersions, projectForPath } from '../../launcher/src/projects/app-state';
import { StartApi } from '../../launcher/src/start/api';
import { inLastDirectory, rememberDirectory } from './dialog-directory';
import { buildApplicationMenu, refreshApplicationMenu, type MenuActions } from './menu';
import { report } from './message-box';
import { chooseNewProjectFolder } from './new-project';
import { osTargetFromArgv, osTargetOf, type OsTarget } from './os-target';
import { ProjectExport } from './project-file/project-export';
import { ProjectFileDialogs } from './project-file/project-file-dialogs';
import { handleAppScheme, registerAppScheme } from './start/app-protocol';
import { registerStartScreenIpc } from './start/ipc';
import { startPageRoot } from './start/page-source';
import { thumbnailUrl } from './start/protocol';
import { initAutoUpdate } from './updater';
import { UpgradePrompt, type UpgradeChoice } from './upgrade-prompt';
import { AppWindow, type OpenOptions } from './window/app-window';
import { PrintWindow } from './window/print-window';
import { routeOpen, type OpenRequest } from './window/registry';

/**
 * The FluidCAD desktop shell.
 *
 * It does two things: spawn a child process, and load one URL. Everything a
 * user sees inside a project — the viewport, the editor, the dialogs — is the
 * engine's page, served from the engine that project pins. That is the whole
 * design: see `docs/desktop/00-architecture.md`, and resist every urge to put
 * product UI in here. The start screen is engine UI too, rendered by the engine
 * that ships with the app and served over `fluidcad-app://start/`; the shell
 * owns only its data and actions. The shell's one page of its own is
 * `static/startup.html`, the fallback for when that start page cannot be used.
 */

// The engine that ships inside the app, staged by `scripts/stage-engine.js`
// into the bundle's `resources/engine/`. A dev run has none there and points
// `FLUIDCAD_BUILTIN_ENGINE` at a build instead.
setBuiltinEngineLocation({ kind: 'root', root: path.join(process.resourcesPath, 'engine') });

// An overridden home (E2E runs, a second dev instance) gets its own Electron
// profile too: the single-instance lock lives in userData, so without this an
// isolated instance refuses to start while the real app is open.
if (process.env.FLUIDCAD_HOME) {
  app.setPath('userData', path.join(path.resolve(process.env.FLUIDCAD_HOME), 'electron'));
}

// Before `ready`, or Electron ignores it.
registerAppScheme();

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
}

async function promptForProject(parent: BrowserWindow | null): Promise<string | null> {
  const options = inLastDirectory<Electron.OpenDialogOptions>({
    title: 'Open a FluidCAD project',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Open project',
  });
  const result =
    parent && !parent.isDestroyed()
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
  const folder = result.canceled ? null : result.filePaths[0] ?? null;
  rememberDirectory(folder);
  return folder;
}

/**
 * Verification hooks, off unless `FLUIDCAD_SMOKE=1`. A GUI otherwise gives an
 * automated check nothing to assert on; these are how the crash banner, the
 * engine restart and the two-window case were verified.
 *
 *   SIGUSR2 → screenshot the focused window to `$FLUIDCAD_SCREENSHOT`
 *
 * Only SIGUSR2: Chromium's browser process installs its own handlers for
 * SIGHUP/SIGINT/SIGTERM and shuts down before a JS listener sees them. Actions
 * inside the page (clicking the crash banner's Restart button, for one) are
 * driven through `--remote-debugging-port` instead.
 */
function installSmokeHooks(): void {
  if (process.env.FLUIDCAD_SMOKE !== '1') {
    return;
  }
  process.on('SIGUSR2', async () => {
    const target = process.env.FLUIDCAD_SCREENSHOT;
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (!target || !window) {
      return;
    }
    const image = await window.webContents.capturePage();
    await fs.promises.writeFile(target, image.toPNG());
  });
}

// ---------------------------------------------------------------------------
// Opening projects
// ---------------------------------------------------------------------------

/**
 * Send an open to the window it belongs in (see `window/registry.ts`): focus
 * the window that already holds the project, open it in the start screen that
 * asked (or an idle one), or open a new window for it.
 */
function requestOpen(request: OpenRequest, options: OpenOptions = {}): void {
  const route = routeOpen(AppWindow.snapshots(), request);
  switch (route.action) {
    case 'focus':
      AppWindow.byId(route.windowId)?.focus();
      return;
    case 'open-in': {
      const window = AppWindow.byId(route.windowId);
      window?.openProject(request.path, options);
      // An OS open may land in a start screen behind other windows.
      window?.focus();
      return;
    }
    case 'new-window':
      AppWindow.create().openProject(request.path, options);
      return;
  }
}

/** A path from outside the app: the command line, a second launch, Finder or Explorer. */
function openFromOs(target: OsTarget): void {
  if (target.kind === 'project') {
    requestOpen({ source: 'os', path: target.path });
    return;
  }
  void openProjectFileFromOs(target.path);
}

/** Where the project goes is asked over a start screen, which the project then takes. */
async function openProjectFileFromOs(file: string): Promise<void> {
  const window = startScreenWindow();
  window.focus();
  await window.whenShown();
  await openProjectFile(file, window.browserWindow, (projectPath) => ({ source: 'start-screen', windowId: window.id, path: projectPath }));
}

/** Ask where the project of a project file goes, as a sheet on `parent`, and open it there as any project. */
async function openProjectFile(file: string, parent: BrowserWindow | null, requestFor: (projectPath: string) => OpenRequest): Promise<void> {
  const choice = await ProjectFileDialogs.choosePlace(parent, file);
  if (choice) {
    const { path: projectPath, ...options } = choice;
    requestOpen(requestFor(projectPath), options);
  }
}

/** File › Open Project File…, as a sheet on the focused window. */
async function openProjectFileFromMenu(): Promise<void> {
  const parent = BrowserWindow.getFocusedWindow();
  const file = await ProjectFileDialogs.pickFile(parent);
  if (file) {
    await openProjectFile(file, parent, (projectPath) => ({ source: 'menu', path: projectPath }));
  }
}

/** Aborted as the app quits, so that no half of a project file is left behind. */
const quitting = new AbortController();

/**
 * Pack the project at `projectPath` into a file the user picks: what is on
 * the disk, after the window that has it open asked about unsaved buffers.
 */
async function exportProjectFile(projectPath: string, asking: AppWindow): Promise<void> {
  const showing = AppWindow.showing(projectPath);
  if (showing && !(await showing.confirmTeardown('export'))) {
    return;
  }
  const parent = asking.browserWindow;
  const file = await ProjectFileDialogs.pickExport(parent, projectPath);
  if (!file) {
    return;
  }
  const showProgress = (fraction: number) => !parent.isDestroyed() && parent.setProgressBar(fraction);
  try {
    await ProjectExport.write(projectPath, file, {
      signal: quitting.signal,
      onPacked: (packed, total) => showProgress(packed / total),
    });
    // As every exported file: the user lands where it went.
    shell.showItemInFolder(file);
  } catch (error) {
    if (!quitting.signal.aborted) {
      await report(parent, 'The project could not be exported.', (error as Error).message);
    }
  } finally {
    showProgress(-1);
  }
}

/** File › Open Project… (null asks, as a sheet on the focused window) and Open Recent. */
async function openFromMenu(target: string | null): Promise<void> {
  const projectPath = target ? projectForPath(target) : await promptForProject(BrowserWindow.getFocusedWindow());
  if (projectPath) {
    requestOpen({ source: 'menu', path: projectPath });
  }
}

/** File › New Project…: the same `fluidcad init` scaffold the start screen offers. */
async function newProjectFromMenu(): Promise<void> {
  const choice = await chooseNewProjectFolder(BrowserWindow.getFocusedWindow());
  if (choice) {
    requestOpen({ source: 'menu', path: choice.path }, { create: choice.create });
  }
}

/**
 * File › New Package…: a native dialog cannot ask the package's name, so the
 * start screen's own dialog does — in the focused window when it shows the
 * start screen, else in a window that does, else in a new one. The native
 * folder dialog then follows from the page, as the bar's button has it.
 */
function newPackageFromMenu(): void {
  const window = startScreenWindow();
  window.focus();
  window.sendStartCommand('new-package');
}

/** A window that shows the start screen: the focused one first, else a new one. */
function startScreenWindow(): AppWindow {
  const focused = AppWindow.focused();
  return (focused?.phase === 'home' ? focused : undefined) ?? AppWindow.all().find((candidate) => candidate.phase === 'home') ?? AppWindow.create();
}

const menuActions: MenuActions = {
  openProject: openFromMenu,
  newProject: newProjectFromMenu,
  newPackage: newPackageFromMenu,
  openProjectFile: openProjectFileFromMenu,
  exportProjectFile: async () => {
    const focused = AppWindow.focused();
    if (focused?.projectPath) {
      await exportProjectFile(focused.projectPath, focused);
    }
  },
  newWindow: () => void AppWindow.create(),
};

/**
 * Something a menu or a start screen shows has changed — a window's phase,
 * the recents, a pin. Coalesced: one burst of changes rebuilds the menu once.
 */
let changePending = false;
function onAppChanged(): void {
  if (changePending) {
    return;
  }
  changePending = true;
  setImmediate(() => {
    changePending = false;
    refreshApplicationMenu(menuActions);
    for (const window of AppWindow.all()) {
      window.notifyStartChanged();
    }
  });
}

// ---------------------------------------------------------------------------
// Renderer bridge
// ---------------------------------------------------------------------------

/** The start screen's data and actions, the same `npx fluidcad` serves; what is desktop about them comes from here. */
const startApi = new StartApi({
  appVersion: app.getVersion(),
  isOpen: (projectPath) => AppWindow.holding(projectPath) !== undefined,
  thumbnailUrl,
  openProjectFor: (projectPath) => AppWindow.showing(projectPath) ?? null,
  changed: () => AppWindow.changed(),
});

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:show-open-dialog', async (event, request) => {
    const browserWindow = BrowserWindow.fromWebContents(event.sender);
    const options = inLastDirectory<Electron.OpenDialogOptions>(request ?? {});
    const result = browserWindow
      ? await dialog.showOpenDialog(browserWindow, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) {
      return null;
    }
    rememberDirectory(result.filePaths[0]);
    return result.filePaths;
  });

  ipcMain.handle('desktop:show-save-dialog', async (event, request) => {
    const browserWindow = BrowserWindow.fromWebContents(event.sender);
    const options = inLastDirectory<Electron.SaveDialogOptions>(request ?? {});
    const result = browserWindow
      ? await dialog.showSaveDialog(browserWindow, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled) {
      return null;
    }
    rememberDirectory(result.filePath);
    return result.filePath ?? null;
  });

  ipcMain.handle('desktop:write-file', async (_event, filePath: string, base64: string) => {
    try {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, Buffer.from(base64, 'base64'));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  });

  ipcMain.handle('desktop:read-file', async (_event, filePath: string) => {
    try {
      const data = await fs.promises.readFile(filePath);
      return { ok: true, base64: data.toString('base64') };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  });

  ipcMain.handle('desktop:show-item-in-folder', (_event, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('desktop:set-title', (event, title: string) => {
    BrowserWindow.fromWebContents(event.sender)?.setTitle(title);
  });

  // A picture of the whole page as the window shows it (a bug report's
  // screenshot): the toolbars and panels around the scene, not the scene alone.
  ipcMain.handle('desktop:capture-window', async (event) => {
    try {
      const image = await event.sender.capturePage();
      return { ok: true, base64: image.toPNG().toString('base64') };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  });

  // A print view of the page's engine (a workspace's quote, say), printed
  // natively from a hidden window: the system print dialog, or a PDF saved
  // where the user picks. See `window/print-window.ts`.
  ipcMain.handle('desktop:print-html', (event, url: unknown, options: unknown) =>
    PrintWindow.print(event.sender, url, options),
  );

  ipcMain.handle('desktop:restart-engine', async (event) => {
    await AppWindow.fromWebContents(event.sender)?.restartEngine();
  });

  // The upgrade prompt drawn onto a project's page. The choice is validated
  // here, not trusted: the page is engine-versioned and could be anything.
  const UPGRADE_CHOICES = new Set<UpgradeChoice>(['upgrade', 'preview', 'keep', 'never', 'dismiss']);
  ipcMain.handle('desktop:engine-upgrade-respond', async (event, choice: unknown) => {
    if (typeof choice === 'string' && UPGRADE_CHOICES.has(choice as UpgradeChoice)) {
      await AppWindow.fromWebContents(event.sender)?.respondToUpgrade(choice as UpgradeChoice);
    }
  });

  registerStartScreenIpc({
    api: startApi,
    openFromStartScreen: (window, target, options) => {
      // A new project's folder is empty, not missing: the dialog only returns folders that exist.
      const projectPath = projectForPath(target);
      if (projectPath) {
        requestOpen({ source: 'start-screen', windowId: window.id, path: projectPath }, options);
      }
    },
    promptForProject: (window) => promptForProject(window.browserWindow),
    promptForNewProject: (window, options) => chooseNewProjectFolder(window.browserWindow, options),
    promptForProjectFile: (window) => ProjectFileDialogs.pickFile(window.browserWindow),
    openProjectFile: (window, file) =>
      openProjectFile(file, window.browserWindow, (projectPath) => ({ source: 'start-screen', windowId: window.id, path: projectPath })),
    exportProjectFile: (window, projectPath) => exportProjectFile(projectPath, window),
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

if (singleInstance) {
  /** A macOS `open-file` that arrived before the app was ready. */
  let pendingOpen: string | null = null;
  /** Unsaved buffers and thumbnails are handled; the next `before-quit` goes through. */
  let quitApproved = false;
  /** A quit is being prepared (a question may be up); further requests wait for it. */
  let quitPending = false;

  const fromArgv = (argv: string[], cwd: string) => osTargetFromArgv(argv, { appPath: app.getAppPath(), execPath: process.execPath, cwd });

  app.on('second-instance', (_event, argv, cwd) => {
    const target = fromArgv(argv, cwd);
    if (target) {
      openFromOs(target);
      return;
    }
    const front = AppWindow.focused() ?? AppWindow.all()[0];
    if (front) {
      front.focus();
    } else {
      AppWindow.create();
    }
  });

  // macOS: double-clicking a model file in Finder, or dropping one on the icon.
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    const target = app.isReady() ? osTargetOf(filePath) : null;
    if (target) {
      openFromOs(target);
    } else if (!app.isReady()) {
      pendingOpen = filePath;
    }
  });

  app.whenReady().then(() => {
    // Engine downloads go through Chromium's network stack, so they follow the
    // system proxy and PAC settings the same way the updater does.
    EngineTransport.use((url, init) => net.fetch(url, init));
    const root = startPageRoot({
      packaged: app.isPackaged,
      env: process.env,
      builtinPackageRoot: builtinEngine()?.packageRoot ?? null,
    });
    handleAppScheme({ start: root, thumbnails: thumbnailsDir() });
    AppWindow.configure({ startPageRoot: root, onChanged: onAppChanged });
    UpgradePrompt.configure({ openProjectFor: (projectPath) => AppWindow.showing(projectPath) ?? null });
    registerIpcHandlers();
    installSmokeHooks();
    buildApplicationMenu(menuActions);
    // The menu's enablement follows the window in front.
    app.on('browser-window-focus', () => refreshApplicationMenu(menuActions));
    // A staged update shows up as a menu item; the menu is a snapshot, so rebuild.
    initAutoUpdate(() => refreshApplicationMenu(menuActions));

    // A launch with a path (the command line, a Finder double-click) opens
    // just that project's window; any other launch starts on the start
    // screen. It never assumes the last project is the one wanted now.
    // A project file asks over the start screen where its project goes.
    const explicit = pendingOpen === null ? fromArgv(process.argv, process.cwd()) : osTargetOf(pendingOpen);
    if (explicit) {
      openFromOs(explicit);
    } else {
      AppWindow.create();
    }

    // Reclaim disk from engines nothing pins any more. Never touches a version
    // a known project pins, or one with a live process against it. Then clear
    // out downloads and copies that an earlier run quit in the middle of.
    try {
      pruneEngines({ keep: 3, protectedVersions: pinnedVersions() });
      EngineScratch.sweep();
    } catch {
      // Housekeeping; never worth a dialog.
    }
  });

  app.on('activate', () => {
    if (AppWindow.all().length === 0) {
      AppWindow.create();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && BrowserWindow.getAllWindows().length === 0) {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (quitApproved) {
      quitting.abort();
      AppWindow.shutdownAll();
      return;
    }
    // Unsaved buffers and thumbnails both need the live pages and engines, so
    // hold the quit: ask each project in turn, capture every preview at once,
    // then quit again with everything in hand. A Cancel anywhere keeps the
    // app running as it was.
    event.preventDefault();
    if (quitPending) {
      return;
    }
    quitPending = true;
    void AppWindow.prepareQuit().then((ok) => {
      quitPending = false;
      if (ok) {
        quitApproved = true;
        app.quit();
      }
    });
  });
}
