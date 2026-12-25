import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { createEngineApp } from './engine-app.ts';
import { LocalSceneHost } from './host/local-scene-host.ts';
import { toExpress } from './http/express.ts';
import { WebSocketConnections } from './web-socket-connections.ts';
import { createHostGuard, createHostGuardVerifyClient } from './host-guard.ts';
import { loadPreferences, updateAgentPreferences } from './preferences.ts';
import { AgentCredentials } from './agent-credentials.ts';
import { HubAppLogin } from './hub/hub-app-login.ts';
import { HubConfig } from './hub/hub-config.ts';
import { HubCredentials } from './hub/hub-credentials.ts';
import { HubFileCache } from './hub/hub-file-cache.ts';
import { HubPublisher } from './hub/hub-publisher.ts';
import { HubTransport } from './hub/hub-transport.ts';
import { PackageInstaller } from './packages/package-installer.ts';
import { PackageDataWatcher } from './packages/package-data-watcher.ts';
import { PackagePins } from './packages/package-pins.ts';
import { PackageRoots } from './packages/package-roots.ts';
import { createEngineTypesRouter } from './routes/engine-types.ts';
import { ProjectUiStateStore } from './routes/project-state.ts';
import { createAgentRoutes } from './routes/agent.ts';
import type { AgentRenderState } from './agent-host.ts';
import { createProjectWatcher, type ProjectWatcher } from './files/project-watcher.ts';
import { normalizePath } from './normalize-path.ts';
import {
  readProjectConfig,
  describeEnginePinMismatch,
  describeProjectUnitProblem,
  describeProjectPackageProblem,
  describeProjectDependenciesProblem,
} from './project-config.ts';
import { serverPlatform } from './platform/index.ts';
import { writeInstanceFile, deleteInstanceFile } from './instance-file.ts';
import { addInstance, removeInstance } from './global-registry.ts';
import { projectPathFromEnv } from '../../lib/dist/common/project-env.js';

// Load-bearing for every sourceLocation the engine reports: user modules run
// through vite's SSR wrapper, whose transform shifts raw stack lines (+3) and
// mangles columns unless Node applies the inline sourcemaps. Launchers pass
// --enable-source-maps, but this must not depend on how the process was
// forked — a launcher that forgets the flag silently mis-targets every
// call-site-addressed edit (breakpoints, apply-feature, dimensions).
process.setSourceMapsEnabled(true);

const PORT = parseInt(process.env.FLUIDCAD_SERVER_PORT || '3100', 10);
// Loopback only: the server has no authentication, so the network boundary
// is the security boundary (host-guard.ts). Set FLUIDCAD_SERVER_HOST to
// expose it deliberately, which also lifts the Host header check.
const HOST = process.env.FLUIDCAD_SERVER_HOST || '127.0.0.1';
const PROJECT_PATH = normalizePath(projectPathFromEnv((name) => process.env[name]));
const UI_DIST = path.resolve(import.meta.dirname, '../../ui/dist');

const PACKAGE_VERSION = serverPlatform.engineVersion;
const STARTED_AT = new Date().toISOString();

// ---------------------------------------------------------------------------
// Editor host — IPC
// ---------------------------------------------------------------------------

/** Returns true when a host process received the message (IPC connected). */
function sendToExtension(msg: any): boolean {
  if (process.send) {
    process.send(msg);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

const app = express();
app.use(createHostGuard(HOST));
app.use(express.json({ limit: '50mb' }));

const httpServer = http.createServer(app);

const hubTransport = new HubTransport({ version: PACKAGE_VERSION, client: 'app' });
const hubCredentials = HubCredentials.store();
const engineApp = createEngineApp({
  projectPath: PROJECT_PATH,
  host: new LocalSceneHost(),
  connections: new WebSocketConnections(httpServer, { verifyClient: createHostGuardVerifyClient(HOST) }),
  startedAt: STARTED_AT,
  pid: process.pid,
  sendToExtension,
  exit: (code) => {
    cleanupDiscovery();
    process.exit(code);
  },
  engineTypes: createEngineTypesRouter(PACKAGE_VERSION),
  hub: {
    transport: hubTransport,
    cache: new HubFileCache(),
    account: {
      credentials: hubCredentials,
      login: new HubAppLogin({ config: () => HubConfig.resolve(), version: PACKAGE_VERSION }),
      publisher: (config, pack) => new HubPublisher({
        config,
        credential: hubCredentials.read(config.origin),
        version: PACKAGE_VERSION,
        transport: hubTransport,
        pack,
      }),
    },
  },
  agentCredentials: new AgentCredentials(),
  watchPackageData: (onChange) => new PackageDataWatcher({ project: PROJECT_PATH || null, onChange }),
});
const { fluidCadServer, projectConfig } = engineApp;

// The in-app agent (agent/), loaded on its first request. On the app itself:
// it streams its events, so its routes are Express's own.
app.use('/api', createAgentRoutes({
  projectPath: PROJECT_PATH,
  port: PORT,
  version: PACKAGE_VERSION,
  startedAt: STARTED_AT,
  currentFile: () => fluidCadServer.getCurrentFileName() || null,
  renderState: agentRenderState,
  unit: () => readProjectConfig(PROJECT_PATH).unit ?? 'mm',
  loadPreferences,
  updateAgentPreferences,
  // The Hub panel's choice for this project first, as its Install dropdown starts.
  installTarget: async () => {
    const target = ProjectUiStateStore.read(PROJECT_PATH).hubInstallTarget ?? (await loadPreferences()).packageInstallTarget;
    return PackageRoots.targetFor(target, PROJECT_PATH);
  },
  modelParams: () => fluidCadServer.getParamDefinitions(),
}));
app.use('/api', toExpress(engineApp.api));

/** How the open model's last render went, as the agent is told each turn (§7.2). */
function agentRenderState(): AgentRenderState {
  const compileError = fluidCadServer.getCompileError();
  if (compileError) {
    return { state: 'compile-error', message: compileError.message };
  }
  const summary = fluidCadServer.getSceneSummary();
  if (!summary) {
    return { state: 'none' };
  }
  const failed = summary.objects.find((o) => o.hasError);
  return failed ? { state: 'build-error', message: failed.errorMessage || 'A feature failed to build.' } : { state: 'rendered' };
}

// Static files — serve UI build, with SPA fallback. index.html goes through
// sendIndexHtml so the saved theme is on <html> before the first paint — the
// UI's async /api/preferences fetch lands after render and would flash the
// built-in dark default.
async function sendIndexHtml(res: express.Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-cache');
  try {
    const html = await fs.promises.readFile(path.join(UI_DIST, 'index.html'), 'utf8');
    const prefs = await loadPreferences();
    const theme = prefs.theme.replace(/[^\w-]/g, '') || 'fluidcad-dark';
    // A control size the user said outright rides beside the theme, for the
    // same reason. Auto is not written: only the page knows its pointers, and
    // it settles that itself before it builds anything (ui/src/ui/density.ts).
    const density = prefs.uiDensity === 'compact' || prefs.uiDensity === 'comfortable' ? ` data-density="${prefs.uiDensity}"` : '';
    res.type('html').send(html.replace('data-theme="fluidcad-dark"', `data-theme="${theme}"${density}`));
  } catch {
    res.sendFile(path.join(UI_DIST, 'index.html'));
  }
}
app.get(['/', '/index.html'], (_req, res) => {
  void sendIndexHtml(res);
});
app.use(express.static(UI_DIST, {
  index: false,
  setHeaders(res, filePath) {
    if (path.extname(filePath) === '.html') {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
app.get('*splat', (_req, res) => {
  void sendIndexHtml(res);
});

// Listen for IPC messages from the parent process
process.on('message', (msg: any) => {
  engineApp.handleExtensionMessage(msg);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

let projectWatcher: ProjectWatcher | null = null;

httpServer.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  // Name the engine that is actually running, not just the port. A project can
  // pin a version (P0-4) and the whole point of the pin is that which kernel
  // built the geometry is worth stating out loud.
  console.log(`FluidCAD engine ${PACKAGE_VERSION} listening on ${url}`);

  // Warned here rather than in `bin/commands/serve.js` so that every host
  // reaches it: the desktop launcher forks this file directly and never runs
  // the CLI, and `serve` pipes our stdout through to the terminal anyway.
  const pinWarning = describeEnginePinMismatch(projectConfig, PACKAGE_VERSION);
  if (pinWarning) {
    console.warn(pinWarning);
  }
  const unitWarning = describeProjectUnitProblem(projectConfig);
  if (unitWarning) {
    console.warn(unitWarning);
  }
  const packageWarning = describeProjectPackageProblem(projectConfig);
  if (packageWarning) {
    console.warn(packageWarning);
  }
  const dependenciesWarning = describeProjectDependenciesProblem(projectConfig);
  if (dependenciesWarning) {
    console.warn(dependenciesWarning);
  }
  for (const warning of PackagePins.describeProblems(PROJECT_PATH || null)) {
    console.warn(warning);
  }

  // What an install killed mid-way left in the package roots' scratch
  // (`<root>/.tmp/<pid>-…` of a process that is gone). Housekeeping only.
  try {
    PackageInstaller.sweep(PROJECT_PATH || null);
  } catch {
    // An unreadable root sweeps on a later start.
  }

  // Tell the page about edits made outside it. Announcement only — the CLI's
  // watcher still owns re-rendering on an external change, so nothing here
  // changes what an existing host sees.
  if (PROJECT_PATH) {
    try {
      projectWatcher = createProjectWatcher(PROJECT_PATH, engineApp.noteProjectFileEvent);
    } catch (err: any) {
      console.warn(`Failed to watch the project: ${err?.message ?? err}`);
    }
  }

  // Publish this instance so a standalone MCP process can discover us.
  // Discovery is best-effort: an MCP-less workflow must keep working even if
  // we can't write the file (read-only FS, permissions, …).
  if (PROJECT_PATH) {
    try {
      writeInstanceFile({
        schemaVersion: 1,
        port: PORT,
        pid: process.pid,
        projectPath: PROJECT_PATH,
        version: PACKAGE_VERSION,
        startedAt: STARTED_AT,
        unit: projectConfig.unit,
      });
    } catch (err: any) {
      console.warn(`Failed to write instance file: ${err?.message ?? err}`);
    }
    try {
      addInstance({
        projectPath: PROJECT_PATH,
        port: PORT,
        pid: process.pid,
        version: PACKAGE_VERSION,
        startedAt: STARTED_AT,
      });
    } catch (err: any) {
      console.warn(`Failed to update global registry: ${err?.message ?? err}`);
    }
  }
  // The packages' own folders, the project's and the FluidCAD folder's:
  // after the registry, whose write makes the FluidCAD folder on a first start.
  engineApp.syncPackageData();

  // Signal ready immediately so the parent can open the viewport
  sendToExtension({ type: 'ready', port: PORT, url });

  // Initialize FluidCAD server in the background.
  void engineApp.start();
});

// ---------------------------------------------------------------------------
// Shutdown — clean up the instance file and registry entry
// ---------------------------------------------------------------------------

let cleanedUp = false;
function cleanupDiscovery(): void {
  if (cleanedUp || !PROJECT_PATH) {
    return;
  }
  cleanedUp = true;
  projectWatcher?.close();
  projectWatcher = null;
  engineApp.close();
  deleteInstanceFile(PROJECT_PATH, process.pid);
  try {
    removeInstance(PROJECT_PATH, process.pid);
  } catch {
    // Registry cleanup is best-effort; stale entries are pruned by readers.
  }
}

process.on('exit', cleanupDiscovery);
process.on('SIGINT', () => {
  cleanupDiscovery();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanupDiscovery();
  process.exit(0);
});
// Every host that forks the engine (the desktop shell, `fluidcad serve`, the
// editor extensions) holds the IPC channel for the engine's lifetime, so the
// channel closing means the host is gone — crashed, killed, or quit before
// this engine finished starting. Nothing is served to nobody; exit rather
// than linger as an orphan on the port.
if (process.send) {
  process.on('disconnect', () => {
    cleanupDiscovery();
    process.exit(0);
  });
}
