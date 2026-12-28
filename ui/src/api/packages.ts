// Packages (Settings → Packages, the consent dialog, the project's Packages).

import { engineFetch } from '../engine-transport/engine-transport';
import type { UserPreferences } from './common-types';
import { getJson, JSON_HEADERS } from './internal/http';
import type { FeatureMetaSnapshot } from './custom-features';

/** Where a package installs: the user library, or the open project's `packages/` copy. */
export type PackageTarget = 'library' | 'project';

/** A package a catalog entry or a timeline row comes from. `library`: not used by this project yet. */
export type PackageRef = { name: string; version: string; availability?: 'dependency' | 'library' };

/** One feature of a package, as its manifest snapshots it. */
export type PackageManifestFeature = {
  id: string;
  exportName: string;
  module: string;
  meta: FeatureMetaSnapshot;
};

/** One part or assembly of a package. */
export type PackageManifestPart = {
  exportName: string;
  module: string;
  name: string;
  kind: 'part' | 'assembly';
};

/** What the page reads of a package's `manifest.json`. */
export type PackageManifest = {
  name: string;
  version: string;
  description?: string;
  license?: string;
  author?: string;
  homepage?: string;
  /** The engine it was packed and checked on. */
  engine: string;
  minEngine: string;
  sdkVersion: number;
  features: PackageManifestFeature[];
  parts: PackageManifestPart[];
  /**
   * The workspace API its workspaces were packed against, when it has workspaces; an
   * engine whose own (`FRAME_API_VERSION`) is lower refuses the workspaces and
   * loads the rest.
   */
  workspaceApi?: number;
  /**
   * What its workspaces' pages may ask of the app, by name, as the manifest
   * declares them. Written by the package's author: the page reads only
   * the names it knows (`PackageText.workspaceAccess`).
   */
  permissions?: unknown[];
  /** The workspaces it adds, as the manifest declares them; read leniently, every title set as text (`PackageText.workspacesOf`). */
  workspaces?: unknown[];
  /** The commands it adds, as the manifest declares them. */
  commands?: unknown[];
  /**
   * The providers its `providers/` folder exports, as the manifest lists
   * them: their code runs in FluidCAD whenever a project is open
   * (`PackageText.providerCode`).
   */
  providers?: unknown[];
  /** The outputs its `providers/` folder exports, as the manifest lists them. */
  outputs?: unknown[];
  files: string[];
};

/** Something the consent dialog says before an install. */
export type PackageWarning = { code: 'min-engine' | 'sdk-version' | 'workspace-api' | string; message: string };

/**
 * A package archive the engine checked and extracted, waiting for its
 * install: what the hub download answers (H10's `POST /api/hub/inspect`;
 * packages install only from the hub, HD31), whose `token` the install,
 * discard and icon routes take.
 */
export type PackageInspection = {
  token: string;
  manifest: PackageManifest;
  integrity: string;
  warnings: PackageWarning[];
  bytes: number;
  /** Where the "New packages go to" setting sends it (the project only when one is open). */
  defaultTarget: PackageTarget;
};

/** One installed package directory. */
export type InstalledPackage = {
  target: PackageTarget;
  name: string;
  version: string;
  directory: string;
  manifest: PackageManifest | null;
  problem?: string;
  bytes: number;
};

/** One pin of the project, and where it is installed. */
export type PinnedPackage = {
  name: string;
  version: string;
  integrity: string;
  availability: PackageTarget | 'missing';
  directory: string | null;
};

/** A pinned package's marks from the hub (H12): the package's deprecation. */
export type HubPinMarks = {
  deprecated: string;
};

/** A package the project can't load (`code: 'missing'` for a pin installed nowhere). */
export type PackageProblem = { code: string; name: string; version: string | null; message: string };

/** `GET /api/packages`. */
export type PackagesOverview = {
  library: { path: string | null; source: 'env' | 'preference' | 'default'; packages: InstalledPackage[] };
  project: { path: string; packages: InstalledPackage[] } | null;
  pins: PinnedPackage[] | null;
  pinsProblem?: string;
  /**
   * The package this project is (the `package` block of its
   * `fluidcad.json`): what the top bar's Publish button is about. Null for
   * a plain project and outside a project.
   */
  package: { name: string; version: string } | null;
  /**
   * Why the `package` block couldn't be read. The project still counts as
   * a package (the button is Publish, and the dialog opens on this sentence).
   */
  packageProblem?: string;
  /** Pinned name → the newest version above the pin, from the library or the hub (H10). */
  updates?: Record<string, string>;
  /** Where each of `updates` is: `library` when the library holds it, else `hub`. */
  updatesFrom?: Record<string, 'library' | 'hub'>;
  /** Pinned name → what the hub's owner said about it (H12): the package deprecated. Only pins with something to say. */
  hubMarks?: Record<string, HubPinMarks>;
  problems: PackageProblem[];
  defaultTarget: PackageTarget;
  /** What the folder the library just left still holds. */
  libraryOffer?: { path: string; packages: { name: string; version: string }[] } | null;
};

/**
 * `POST /api/packages/install`: the package installs under its manifest's
 * name. `upgrade` lets a pin of an older version move to this one (the Hub
 * panel's "Upgrade to X", H11 decision 7).
 */
export type PackageInstallRequest = { token: string; target: PackageTarget; replace?: boolean; pin?: boolean; upgrade?: boolean };

/** `POST /api/packages/install`. */
export type PackageInstallOutcome = {
  target: PackageTarget;
  name: string;
  version: string;
  directory: string;
  integrity: string;
  status: 'installed' | 'unchanged' | 'replaced';
  pin: 'pinned' | 'unchanged' | null;
};

/** One package of a library-folder copy. */
export type PackageFolderCopy = { name: string; version: string; status: 'installed' | 'unchanged' | 'refused'; error?: string };

/** A refusal from a package route: its sentence, and the code (`conflict` offers Replace). */
export type PackageRefusal = { ok: false; status: number; error: string; code?: string };

export type PackageResult<T> = ({ ok: true } & T) | PackageRefusal;

/**
 * The package routes, as one object the package UI is handed (tests give
 * it a fake). Every call answers a result rather than throwing: a refusal
 * carries the server's sentence, which the UI shows as it is.
 */
export interface PackagesClient {
  overview(): Promise<PackagesOverview | null>;
  install(request: PackageInstallRequest): Promise<PackageResult<{ outcome: PackageInstallOutcome }>>;
  discard(token: string): Promise<void>;
  copy(name: string, version: string, to: PackageTarget): Promise<PackageResult<{}>>;
  remove(name: string, version: string, target: PackageTarget): Promise<PackageResult<{ strandedPin: PinnedPackage | null }>>;
  /** Takes a package out of the project altogether: its copy and its pin. */
  drop(name: string): Promise<PackageResult<{}>>;
  copyLibraryOffer(): Promise<PackageResult<{ copies: PackageFolderCopy[] }>>;
  dismissLibraryOffer(): Promise<void>;
  /** Save preferences and hear the answer: a refused library folder comes back with its reason. */
  savePreferences(patch: Partial<UserPreferences>): Promise<PackageResult<{ prefs: UserPreferences }>>;
  /** Where an inspected archive's feature icon is served. */
  inspectedIconUrl(token: string, featureId: string): string;
}

/** {@link PackagesClient} over the engine's HTTP routes. */
export class HttpPackagesClient implements PackagesClient {
  async overview(): Promise<PackagesOverview | null> {
    return getJson<PackagesOverview>('api/packages');
  }

  async install(request: PackageInstallRequest): Promise<PackageResult<{ outcome: PackageInstallOutcome }>> {
    const answer = await HttpPackagesClient.sendJson('api/packages/install', 'POST', request);
    return answer.ok === false ? answer : { ok: true, outcome: answer.body as PackageInstallOutcome };
  }

  async discard(token: string): Promise<void> {
    await HttpPackagesClient.sendJson('api/packages/discard', 'POST', { token });
  }

  async copy(name: string, version: string, to: PackageTarget): Promise<PackageResult<{}>> {
    const answer = await HttpPackagesClient.sendJson('api/packages/copy', 'POST', { name, version, to });
    return answer.ok === false ? answer : { ok: true };
  }

  async remove(name: string, version: string, target: PackageTarget): Promise<PackageResult<{ strandedPin: PinnedPackage | null }>> {
    const answer = await HttpPackagesClient.send(`api/packages/${name}/${encodeURIComponent(version)}?target=${target}`, { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true, strandedPin: (answer.body as { strandedPin?: PinnedPackage | null }).strandedPin ?? null };
  }

  async drop(name: string): Promise<PackageResult<{}>> {
    const answer = await HttpPackagesClient.send(`api/packages/${name}?target=project&unpin=1`, { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true };
  }

  async copyLibraryOffer(): Promise<PackageResult<{ copies: PackageFolderCopy[] }>> {
    const answer = await HttpPackagesClient.send('api/packages/library-offer', { method: 'POST' });
    return answer.ok === false ? answer : { ok: true, copies: (answer.body as { copies: PackageFolderCopy[] }).copies };
  }

  async dismissLibraryOffer(): Promise<void> {
    await HttpPackagesClient.send('api/packages/library-offer', { method: 'DELETE' });
  }

  async savePreferences(patch: Partial<UserPreferences>): Promise<PackageResult<{ prefs: UserPreferences }>> {
    const answer = await HttpPackagesClient.sendJson('api/preferences', 'POST', patch);
    return answer.ok === false ? answer : { ok: true, prefs: answer.body as UserPreferences };
  }

  inspectedIconUrl(token: string, featureId: string): string {
    return `api/packages/inspected-icon?${new URLSearchParams({ token, id: featureId }).toString()}`;
  }

  private static sendJson(url: string, method: string, body: unknown) {
    return HttpPackagesClient.send(url, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
  }

  /** One request: the parsed body on success, the server's sentence (or a network one) otherwise. */
  private static async send(url: string, init: RequestInit): Promise<{ ok: true; body: unknown } | PackageRefusal> {
    try {
      const res = await engineFetch(url, init);
      const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
      if (!res.ok) {
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, body };
    } catch (err: any) {
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }
}
