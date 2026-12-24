import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { StartApi, StartCallError, packageNameArgument, pathArgument, textArgument } from '../../../launcher/src/start/api';
import type { NewProjectChoice } from '../new-project';
import { AppWindow } from '../window/app-window';

/**
 * The shell's side of `window.fluidcadShell.start`. The data and most actions
 * are the launcher's {@link StartApi}, which `npx fluidcad` serves over HTTP
 * too; the calls that concern a window — its state, opening, native dialogs —
 * are the shell's own.
 *
 * Every handler answers only the start screen — the main frame of an app
 * window showing the start page or its fallback
 * ({@link AppWindow.forStartScreenSender}); any other sender gets a rejection.
 * Arguments are checked too, by the start API and here: the page is trusted
 * because of where it comes from, and this is what keeps that true.
 */

export type StartScreenIpcDeps = {
  api: StartApi;
  /** Open `projectPath` for a request made on `window`'s start screen (it may focus another window instead). */
  openFromStartScreen(window: AppWindow, projectPath: string, options?: { create?: boolean; package?: string }): void;
  /** The native folder picker, as a sheet on `window`. */
  promptForProject(window: AppWindow): Promise<string | null>;
  /**
   * The native New Project dialog, as a sheet on `window`: the folder to set
   * a project up in, or null. With `package`, worded for the package of that
   * name, which the page has already asked for.
   */
  promptForNewProject(window: AppWindow, options: { package?: string }): Promise<NewProjectChoice | null>;
  /** The native file dialog for a project file, as a sheet on `window`. */
  promptForProjectFile(window: AppWindow): Promise<string | null>;
  /** Ask where the project of `file` goes, and open it there. */
  openProjectFile(window: AppWindow, file: string): Promise<void>;
  /** Ask for a file, and pack the project into it. */
  exportProjectFile(window: AppWindow, projectPath: string): Promise<void>;
};

function handle(channel: string, answer: (window: AppWindow, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const window = AppWindow.forStartScreenSender(event);
    if (!window) {
      throw new StartCallError(`${channel} answers only the start screen.`);
    }
    return answer(window, ...args);
  });
}

export function registerStartScreenIpc(deps: StartScreenIpcDeps): void {
  const { api } = deps;

  handle('shell:start-hello', (window, protocol) => {
    const reply = api.hello(protocol);
    window.helloReceived(reply.ok);
    return reply;
  });

  handle('shell:start-window-state', (window) => window.pageState());
  handle('shell:start-cancel-open', (window) => window.cancelOpen());
  handle('shell:start-retry-open', (window) => window.retryOpen());
  handle('shell:start-appearance', () => api.appearance());

  handle('shell:start-list', () => api.list());
  handle('shell:start-feed', () => api.feed());
  handle('shell:start-dismiss-notification', (_window, id) => api.dismissNotification(id));

  handle('shell:start-open', (window, projectPath) => {
    deps.openFromStartScreen(window, textArgument(projectPath, 'a project path'));
  });

  handle('shell:start-open-dialog', async (window) => {
    const picked = await deps.promptForProject(window);
    if (picked) {
      deps.openFromStartScreen(window, picked);
    }
  });

  handle('shell:start-new-project', async (window, options) => {
    // The page checked the name already; the main process checks it again before the engine sees it.
    const packageName = packageNameArgument((options as { package?: unknown } | undefined)?.package);
    const picked = await deps.promptForNewProject(window, { package: packageName });
    if (picked) {
      deps.openFromStartScreen(window, picked.path, picked.create ? { create: true, package: picked.package } : { create: false });
    }
  });

  handle('shell:start-open-project-file-dialog', async (window) => {
    const file = await deps.promptForProjectFile(window);
    if (file) {
      await deps.openProjectFile(window, file);
    }
  });

  handle('shell:start-open-project-file', (window, file) => deps.openProjectFile(window, pathArgument(file, 'the path of a file')));

  handle('shell:start-export-project-file', (window, projectPath) => deps.exportProjectFile(window, pathArgument(projectPath, 'a project path')));

  // The window holding the project closes it as File › Close Project would,
  // asking about unsaved buffers itself; the answer here is only that it was asked.
  handle('shell:start-close', (_window, projectPath) => {
    AppWindow.holding(textArgument(projectPath, 'a project path'))?.closeProjectCommand();
    return { ok: true };
  });

  handle('shell:start-forget', (_window, projectPath) => api.forget(projectPath));

  handle('shell:start-open-link', (_window, url) => {
    // The page's sanitizer already enforces this; keep the main process just as picky.
    if (typeof url === 'string' && /^https?:\/\//.test(url)) {
      void shell.openExternal(url);
    }
  });

  handle('shell:start-engine-options', (_window, projectPath) => api.engineOptions(projectPath));

  handle('shell:start-preview-upgrade', (window, projectPath, target) =>
    api.previewUpgrade(projectPath, target, (progress) => window.sendUpgradeProgress(progress)),
  );

  handle('shell:start-apply-pin', (_window, projectPath, target) => api.applyPin(projectPath, target));
}
