import { normalizePath } from '../normalize-path.ts';
import type { SceneHost } from '../host/scene-host.ts';
import { FeatureScanner, type FeatureScanSceneManager } from '../feature-catalog/scan.ts';
import { Provider } from '../../../lib/dist/sdk/provider.js';
import { Output } from '../../../lib/dist/sdk/output.js';

/** A provider a module exports, as pack lists it in the manifest. */
export type ScannedProvider = {
  exportName: string;
  /** Its plain id, as its source declares it. */
  id: string;
  /** Whether it tells a scene fact. */
  fact: boolean;
};

/** An output a module exports, as pack lists it in the manifest. */
export type ScannedOutput = {
  exportName: string;
  /** Its plain id. */
  id: string;
  title: string;
  formats: string[];
  /** The plain id of the provider it writes from; absent for an output that writes from its input alone. */
  from?: string;
  /** `true` for an output that takes the data a request hands it (`input: true`). */
  input?: true;
};

/** What one provider module exports, as plain data: what `fluidcad pack` reads (`PackEngine.scanProvidersInFile`). */
export type ProviderScanResult = {
  /** Normalized absolute path of the scanned module. */
  file: string;
  providers: ScannedProvider[];
  outputs: ScannedOutput[];
  /** Why the module did not evaluate: a syntax error, a spec `defineProvider` refused, a blocked import. */
  error?: string;
};

/**
 * One provider module evaluated for the engine to register what it
 * exports: its providers and outputs as the objects its evaluation made, by
 * export name, or why it did not evaluate. `deps` are the project files
 * it was built from (itself included), so an edit to one of them loads it
 * again; empty when it did not evaluate.
 */
export type ProviderModuleLoad = {
  file: string;
  providers: { exportName: string; provider: Provider<any, any> }[];
  outputs: { exportName: string; output: Output<any, any> }[];
  error?: string;
  deps: string[];
};

/**
 * Evaluates the modules of a package's `providers/` folder and finds the
 * providers and outputs they export (lib `Provider`, `Output`).
 *
 * A module is evaluated through the host's own loader, as a model's modules
 * are: the module runner holds the module's owner around its evaluation
 * (`PackageEvaluationScope`), so a provider an installed package's module
 * defines is keyed by that package, and the blocked-import check applies.
 * Each module runs in a throwaway scene under a fresh param registry
 * (`FeatureScanner.isolated`), so a module that builds geometry at its top
 * level cannot touch the live session.
 *
 * The objects come from the kernel copy the module imported, which may be
 * another than this server's own (the tests' module runner gives the server
 * code a copy of its own): they are recognised by their brand
 * (`Provider.is`, `Output.is`), never by `instanceof`.
 *
 * MUST be called with the OCC mutex held (see
 * `FluidCadServer.loadProviderModules` and `scanProvidersInFile`).
 */
export class ProviderScanner {
  /**
   * Evaluate `files` in turn and answer what each exports. The modules are
   * marked stale once, before the first: each is evaluated afresh, and a
   * module two of them import is evaluated once for both, so an output in
   * one module writes from the very provider object another exports.
   */
  static async load(host: SceneHost, sceneManager: FeatureScanSceneManager, files: readonly string[]): Promise<ProviderModuleLoad[]> {
    const out: ProviderModuleLoad[] = [];
    if (typeof host.loadModuleRaw !== 'function') {
      return files.map((file) => ProviderScanner.failed(normalizePath(file), 'This host does not load provider modules.'));
    }
    host.invalidateModule();
    for (const file of files) {
      const absPath = normalizePath(file);
      out.push(await FeatureScanner.isolated(sceneManager, absPath, async (): Promise<ProviderModuleLoad> => {
        let mod: Record<string, unknown>;
        try {
          mod = await host.loadModuleRaw!(absPath);
        } catch (err: any) {
          return ProviderScanner.failed(absPath, err?.message ?? String(err));
        }
        const deps = host.getModuleDependencies?.(absPath) ?? [];
        if (!deps.includes(absPath)) {
          deps.push(absPath);
        }
        return { file: absPath, ...ProviderScanner.exportsOf(mod), deps };
      }));
    }
    return out;
  }

  /** A module that did not evaluate: nothing it would export, and why. */
  private static failed(file: string, error: string): ProviderModuleLoad {
    return { file, providers: [], outputs: [], error, deps: [] };
  }

  /** One module's providers and outputs as plain data, as `fluidcad pack` lists them. */
  static async scanFile(host: SceneHost, sceneManager: FeatureScanSceneManager, file: string): Promise<ProviderScanResult> {
    const [load] = await ProviderScanner.load(host, sceneManager, [file]);
    return ProviderScanner.describe(load);
  }

  /** A load as plain data: plain ids, each provider's fact, each output's formats, the provider it writes from and whether it takes input. */
  static describe(load: ProviderModuleLoad): ProviderScanResult {
    return {
      file: load.file,
      providers: load.providers.map(({ exportName, provider }) => ({ exportName, id: provider.plainId, fact: provider.hasFact })),
      outputs: load.outputs.map(({ exportName, output }) => ({
        exportName,
        id: output.plainId,
        title: output.title,
        formats: [...output.formats],
        ...(output.from ? { from: output.from.plainId } : {}),
        ...(output.takesInput === true ? { input: true as const } : {}),
      })),
      ...(load.error !== undefined ? { error: load.error } : {}),
    };
  }

  /** The providers and outputs a module namespace exports, by export name, in the namespace's order. */
  static exportsOf(namespace: Record<string, unknown>): Pick<ProviderModuleLoad, 'providers' | 'outputs'> {
    const providers: ProviderModuleLoad['providers'] = [];
    const outputs: ProviderModuleLoad['outputs'] = [];
    for (const [exportName, value] of Object.entries(namespace)) {
      if (Provider.is(value)) {
        providers.push({ exportName, provider: value });
      } else if (Output.is(value)) {
        outputs.push({ exportName, output: value });
      }
    }
    return { providers, outputs };
  }
}
