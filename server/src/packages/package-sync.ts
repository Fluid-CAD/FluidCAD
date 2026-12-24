import type { FluidCadServer } from '../fluidcad-server/index.ts';
import type { HostSend } from '../host-registry.ts';
import { normalizePath } from '../normalize-path.ts';
import { PROJECT_CONFIG_FILENAME } from '../project-config.ts';
import { broadcastProjectRecompute } from '../routes/unit.ts';
import type { ServerToUIMessage } from '../ws-protocol.ts';
import type { PackageDataWatcher } from './package-data-watcher.ts';
import { PackageData } from './package-data.ts';
import { PackageFileKinds } from './package-file-kinds.ts';
import { PackageProviders } from './package-providers.ts';

export interface PackageSyncDeps {
  /** The open project; empty when the server runs without one. */
  projectPath: string;
  fluidCadServer: FluidCadServer;
  sendToHost: HostSend;
  broadcastToUI: (msg: ServerToUIMessage) => void;
  /** Watches the packages' own folders; null where nothing outside the server writes to them. */
  dataWatcher: Pick<PackageDataWatcher, 'watch'> | null;
}

/** Keeps what the server derives from the project's packages in line with the packages. */
export interface PackageSync {
  projectPackagesChanged(): void;
  syncPackageFileKinds(): void;
  syncPackageProviders(): Promise<void>;
  syncPackageData(): void;
}

export function createPackageSync({ projectPath, fluidCadServer, sendToHost, broadcastToUI, dataWatcher }: PackageSyncDeps): PackageSync {
  /**
   * The project's packages' kinds of document into the file kinds registry
   * (`PackageFileKinds`): at start, and wherever the pins or the installed
   * packages may have changed while the server runs.
   */
  function syncPackageFileKinds(): void {
    try {
      PackageFileKinds.sync(projectPath || null);
    } catch (err) {
      // Never out of a route or the watcher: the kinds stay as they were.
      console.warn('FluidCAD: the packages\' document kinds could not be brought up to date:', err);
    }
  }

  /**
   * The project's packages may have changed (its pins written, a package
   * installed, copied or removed, the page about to read the kinds): their
   * kinds of document follow at once, their providers and outputs as soon as
   * the engine has evaluated them (`syncPackageProviders`).
   */
  function projectPackagesChanged(): void {
    syncPackageFileKinds();
    void syncPackageProviders();
    syncPackageData();
  }

  /** Watch the folders of the packages in use now: at start, and wherever the packages may have changed. Never throws. */
  function syncPackageData(): void {
    try {
      void dataWatcher?.watch(PackageData.packagesInUse(projectPath || null));
    } catch (err) {
      console.warn('FluidCAD: the packages\' data folders could not be watched:', err);
    }
  }

  /**
   * The project's packages' providers and outputs into the engine's
   * registries (`PackageProviders`, workspace-panels WP 5.7a): after the
   * engine starts, and wherever the packages, or the project's own
   * provider modules, may have changed. When anything changed, the page
   * reads the workspace catalog again (a package whose module did not load has
   * its workspaces closed) and the current model renders again, for the facts
   * its scene tells (`SceneFacts`), which name the providers'. Never throws.
   */
  async function syncPackageProviders(): Promise<void> {
    let changed = false;
    try {
      changed = await PackageProviders.sync(projectPath || null, fluidCadServer);
    } catch (err) {
      console.warn('FluidCAD: the packages\' providers could not be brought up to date:', err);
    }
    if (!changed || !projectPath) {
      return;
    }
    broadcastToUI({ type: 'features-changed', absPath: `${normalizePath(projectPath)}/${PROJECT_CONFIG_FILENAME}` });
    try {
      const data = await fluidCadServer.recomputeCurrentFile();
      if (data) {
        broadcastProjectRecompute({ sendToExtension: sendToHost, broadcastToUI }, data);
      }
    } catch (err) {
      console.warn('FluidCAD: the model could not render again after the packages\' providers changed:', err);
    }
  }

  return { projectPackagesChanged, syncPackageFileKinds, syncPackageProviders, syncPackageData };
}
