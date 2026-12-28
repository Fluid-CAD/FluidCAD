// The hub, through the engine (H10's bridge; the UI never calls the hub).

import { engineFetch } from '../engine-transport/engine-transport';
import { JSON_HEADERS } from './internal/http';
import type { PackageInspection, PackageRefusal, PackageResult, PackageTarget } from './packages';

/** What this machine has of a hub package: every installed version (oldest first), the project's pin, and a newer version the hub offers. */
export type HubLocalMarks = { installed: string[]; pinned: string | null; updateAvailable: string | null };

/** `GET /api/hub/status`. */
export type HubStatus = {
  hubUrl: string;
  reachable: boolean;
  /** Who the stored credential is; `handle` null when the hub couldn't say. Null when signed out. */
  signedIn: { handle: string | null } | null;
  /** This engine's FluidCAD version and feature SDK. */
  engine: string;
  sdk: number;
};

export type HubSort = 'relevance' | 'installs' | 'likes' | 'updated' | 'newest';

export type HubOrder = 'asc' | 'desc';

export type HubContents = 'features' | 'parts' | 'assemblies';

export type HubUnits = 'metric' | 'imperial';

/** One package in the search results, as the engine hands it on. */
export type HubSearchRow = {
  fullName: string;
  scope: string;
  name: string;
  version: string;
  description: string | null;
  /** The card image on the engine's proxy path, or null. */
  cardImageUrl: string | null;
  features: { id: string; label: string; iconUrl: string | null }[];
  moreFeatures: number;
  counts: { features: number; parts: number; assemblies: number };
  likes: number;
  installs: number;
  publisher: { handle: string };
  updatedAt: string;
  license: string | null;
  deprecated: string | null;
  minEngine: string;
  /** Absent from a hub older than the H10 follow-up. */
  sdkVersion?: number;
  /** Whether this FluidCAD runs it; null when the search named no engine. */
  compatible: boolean | null;
  local: HubLocalMarks;
};

/** The canonical request a search answer echoes. */
export type HubSearchEcho = {
  q: string;
  words: string[];
  scopes: string[];
  contents: HubContents[];
  keywords: string[];
  units: HubUnits[];
  licenses: string[];
  engine: string | null;
  sdk: number | null;
  compatible: boolean;
  sort: HubSort;
  /** Absent from a hub older than H11. */
  order?: HubOrder;
  page: number;
  limit: number;
};

/** The hub's facets the panel shows (the hub also counts keywords, which the panel doesn't filter by). */
export type HubFacets = {
  contents: { features: number; parts: number; assemblies: number };
  units: { metric: number; imperial: number };
  licenses: { value: string; count: number; label: string }[];
  compatible: { count: number } | null;
};

/** `GET /api/hub/search`. */
export type HubSearchAnswer = {
  request: HubSearchEcho;
  total: number;
  capped: boolean;
  page: number;
  limit: number;
  results: HubSearchRow[];
  facets: HubFacets;
};

/**
 * What the panel asks: the hub's own names; null leaves a value to the hub.
 * No keyword filter: keywords only feed the hub's matching of `q` (the
 * user, 2026-10-12).
 */
export type HubSearchParams = {
  q: string;
  contents: HubContents[];
  units: HubUnits[];
  license: string[];
  sort: HubSort | null;
  order: HubOrder | null;
  page: number;
};

export type HubCatalogFeature = {
  id: string;
  exportName: string;
  label: string;
  description: string | null;
  module: string;
  group: string | null;
  kind: string | null;
  icon: string | null;
  iconUrl: string | null;
  paramCount: number;
};

export type HubCatalogModel = {
  exportName: string;
  name: string;
  module: string;
  folder: 'parts' | 'assemblies';
  kind: 'part' | 'assembly';
  exportKind: 'value' | 'factory';
  paramCount: number;
};

export type HubVersionSummary = {
  version: string;
  status: 'uploading' | 'draft' | 'in_review' | 'rejected' | 'published';
  prerelease: boolean;
  integrity: string | null;
  size: number | null;
  engine: string | null;
  minEngine: string | null;
  sdkVersion: number | null;
  notes: string;
  publishedAt: string | null;
  removed: { at: string; reason: string | null } | null;
  isLatest: boolean;
};

export type HubMedia = { id: string; url: string; caption: string; isCard: boolean; modelModule: string | null; width: number; height: number; position: number };

/** `GET /api/hub/packages/@s/n`: what the panel reads of the hub's detail. */
export type HubPackage = {
  name: string;
  access: 'public' | 'owner' | 'admin';
  publisher: string | null;
  description: string | null;
  keywords: string[];
  homepage: string | null;
  deprecatedMessage: string | null;
  counts: { installs: number; likes: number; comments: number };
  latestVersion: string | null;
  latest: {
    version: string;
    integrity: string;
    size: number;
    unpackedSize: number;
    engine: string;
    minEngine: string;
    sdkVersion: number;
    unit: string;
    notes: string;
    license: string | null;
    publishedAt: string | null;
    features: HubCatalogFeature[];
    models: HubCatalogModel[];
  } | null;
  versions: HubVersionSummary[];
  compatibility: { engine: string | null; sdk: number | null; latestCompatible: boolean; newestCompatible: string | null } | null;
  listing: { license: string | null; homepageUrl: string | null; repositoryUrl: string | null; media: HubMedia[] };
  updatedAt: string;
  local: HubLocalMarks;
};

/** One value of a feature, as its manifest declares it (the parameter table reads it as data). */
export type HubParamSpec = Record<string, unknown> & { label?: string };

/** `GET /api/hub/packages/@s/n/versions/<v>`: one version's manifest, notes and README path. */
export type HubVersion = {
  name: string;
  version: string;
  status: HubVersionSummary['status'];
  access: 'public' | 'owner' | 'admin';
  integrity: string | null;
  engine: string | null;
  minEngine: string | null;
  sdkVersion: number | null;
  unit: string | null;
  size: number | null;
  notes: string;
  publishedAt: string | null;
  isLatest: boolean;
  /** The README on the engine's file proxy, or null. */
  readmeUrl: string | null;
  manifest: {
    features: { id: string; exportName: string; module: string; meta: Record<string, unknown> & { params?: Record<string, HubParamSpec>; label?: string } }[];
    parts: { exportName: string; module: string; name: string; kind: 'part' | 'assembly'; exportKind: 'value' | 'factory'; params: { name: string; label?: string; type?: string; defaultValue?: unknown }[] }[];
  } | null;
  local: HubLocalMarks;
};

/** `POST /api/hub/inspect`: the inspection the install route's token belongs to, with the hub's sentences. */
export type HubInspection = PackageInspection & {
  notes: string[];
  source: { hub: string; status: string; access: 'public' | 'owner' | 'admin' };
};

/** A refusal from the bridge carries its code: `hub-unreachable` is the offline state. */
export type HubResult<T> = PackageResult<T>;

/**
 * `GET`/`POST`/`DELETE api/hub/login` (H11 follow-up 2): one sign-in from
 * the app, run by the engine as `fluidcad login` runs it. `pending` waits
 * for the browser (`authorizeUrl` is the page to open); the others have
 * ended, `error` saying how for all but `signed-in`.
 */
export type HubLoginState = {
  id: string;
  hub: string;
  status: 'pending' | 'signed-in' | 'denied' | 'expired' | 'cancelled' | 'failed';
  authorizeUrl: string | null;
  startedAt: string;
  expiresAt: string;
  handle: string | null;
  code: string | null;
  error: string | null;
};

/**
 * `POST api/hub/logout` (H11 follow-up 3): signing out from the app, run by
 * the engine as `fluidcad logout` runs it. The saved credentials are gone
 * whatever the outcome; `not-revoked` says the hub couldn't revoke the
 * token (`reason`; `unreachable` when it didn't answer rather than
 * refused), and `envToken` that `FLUIDCAD_HUB_TOKEN` still signs requests.
 */
export type HubLogoutResult = {
  hub: string;
  outcome: 'revoked' | 'already-revoked' | 'not-revoked' | 'not-signed-in';
  handle: string | null;
  email: string | null;
  reason: string | null;
  unreachable: boolean;
  envToken: boolean;
};

/**
 * `GET api/hub/packages/@s/n/me` (H13): what only the signed-in account sees
 * about a package: whether it likes it, its lists (each with whether it
 * holds the package) and the package's comments it marked helpful.
 */
export type HubSocialState = {
  package: string;
  liked: boolean;
  lists: { slug: string; title: string; isPublic: boolean; items: number; contains: boolean }[];
  helpful: string[];
};

/** `PUT`/`DELETE api/hub/packages/@s/n/like`: whether the account likes it now, and the package's count after the change. */
export type HubLikeState = { package: string; liked: boolean; likes: number };

/**
 * The bridge's routes as one object the Hub panel is handed (tests give it
 * a fake, `ui/tests/fixtures/fake-hub-client.ts`). Like the packages client,
 * every call answers a result rather than throwing; an aborted search
 * answers a refusal with status 0 and code `aborted`.
 */
export interface HubClient {
  status(): Promise<HubResult<{ status: HubStatus }>>;
  search(params: HubSearchParams, signal?: AbortSignal): Promise<HubResult<{ answer: HubSearchAnswer }>>;
  package(name: string): Promise<HubResult<{ pkg: HubPackage }>>;
  version(name: string, version: string): Promise<HubResult<{ version: HubVersion }>>;
  /** A README (or any text file) through the engine's file proxy. */
  text(url: string): Promise<HubResult<{ text: string }>>;
  inspect(request: { name: string; version: string | null; target: PackageTarget }, signal?: AbortSignal): Promise<HubResult<{ inspection: HubInspection }>>;
  /** Start signing in (or answer the sign-in already waiting); refused with `hub-unreachable` when the hub doesn't answer. */
  login(): Promise<HubResult<{ login: HubLoginState; resumed: boolean }>>;
  /** The sign-in waiting or last ended in the engine; null when there was none. */
  loginState(): Promise<HubResult<{ login: HubLoginState | null }>>;
  /** Stop the waiting sign-in. */
  cancelLogin(): Promise<HubResult<{ login: HubLoginState | null }>>;
  /** Sign this computer out of the hub: the saved token revoked there, then forgotten. */
  logout(): Promise<HubResult<{ logout: HubLogoutResult }>>;
  /**
   * The signed-in account's own state on `name`. It acts as the account:
   * `signed-out` (no sign-in, or one the hub refused), `sign-in-again` (a
   * sign-in older than likes), never an anonymous answer.
   */
  socialState(name: string): Promise<HubResult<{ state: HubSocialState }>>;
  /**
   * Like (`liked`) or stop liking `name`; idempotent. Refused as
   * {@link socialState} is, and with `forbidden`, `not-found`,
   * `rate-limited` or `hub-unreachable`.
   */
  setLiked(name: string, liked: boolean): Promise<HubResult<{ like: HubLikeState }>>;
}

/** {@link HubClient} over the engine's `/api/hub/*` routes. */
/**
 * Per-project UI choices the engine keeps in the project's
 * `.fluidcad/ui-state.json` (H12: `GET`/`PATCH api/project/ui-state`):
 * what a surface remembers for this project across reloads and restarts,
 * in every host (the desktop shell, a browser tab, VS Code's webview and
 * Neovim's page all talk to the same engine). Failures read as nothing
 * remembered and are never thrown: a forgotten choice is a papercut.
 */
export type ProjectUiState = { hubInstallTarget: PackageTarget | null };

export class ProjectUiStateClient {
  async load(): Promise<ProjectUiState | null> {
    try {
      const res = await engineFetch('api/project/ui-state');
      return res.ok ? ((await res.json()) as ProjectUiState) : null;
    } catch {
      return null;
    }
  }

  async save(patch: Partial<ProjectUiState>): Promise<boolean> {
    try {
      const res = await engineFetch('api/project/ui-state', { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(patch) });
      return res.ok;
    } catch {
      return false;
    }
  }
}

export class HttpHubClient implements HubClient {
  async status(): Promise<HubResult<{ status: HubStatus }>> {
    const answer = await HttpHubClient.send('api/hub/status', {});
    return answer.ok === false ? answer : { ok: true, status: answer.body as HubStatus };
  }

  async search(params: HubSearchParams, signal?: AbortSignal): Promise<HubResult<{ answer: HubSearchAnswer }>> {
    const query = HttpHubClient.searchQuery(params);
    const answer = await HttpHubClient.send(`api/hub/search${query ? `?${query}` : ''}`, { signal });
    return answer.ok === false ? answer : { ok: true, answer: answer.body as HubSearchAnswer };
  }

  async package(name: string): Promise<HubResult<{ pkg: HubPackage }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}`, {});
    return answer.ok === false ? answer : { ok: true, pkg: answer.body as HubPackage };
  }

  async version(name: string, version: string): Promise<HubResult<{ version: HubVersion }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/versions/${encodeURIComponent(version)}`, {});
    return answer.ok === false ? answer : { ok: true, version: answer.body as HubVersion };
  }

  async text(url: string): Promise<HubResult<{ text: string }>> {
    try {
      const res = await engineFetch(url);
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, text: await res.text() };
    } catch (err: any) {
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }

  async inspect(request: { name: string; version: string | null; target: PackageTarget }, signal?: AbortSignal): Promise<HubResult<{ inspection: HubInspection }>> {
    const answer = await HttpHubClient.send('api/hub/inspect', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request), signal });
    return answer.ok === false ? answer : { ok: true, inspection: answer.body as HubInspection };
  }

  async login(): Promise<HubResult<{ login: HubLoginState; resumed: boolean }>> {
    const answer = await HttpHubClient.send('api/hub/login', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    if (answer.ok === false) {
      return answer;
    }
    const body = answer.body as { login: HubLoginState; resumed: boolean };
    return { ok: true, login: body.login, resumed: body.resumed };
  }

  async loginState(): Promise<HubResult<{ login: HubLoginState | null }>> {
    const answer = await HttpHubClient.send('api/hub/login', {});
    return answer.ok === false ? answer : { ok: true, login: (answer.body as { login: HubLoginState | null }).login };
  }

  async cancelLogin(): Promise<HubResult<{ login: HubLoginState | null }>> {
    const answer = await HttpHubClient.send('api/hub/login', { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true, login: (answer.body as { login: HubLoginState | null }).login };
  }

  async logout(): Promise<HubResult<{ logout: HubLogoutResult }>> {
    const answer = await HttpHubClient.send('api/hub/logout', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    return answer.ok === false ? answer : { ok: true, logout: (answer.body as { logout: HubLogoutResult }).logout };
  }

  async socialState(name: string): Promise<HubResult<{ state: HubSocialState }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/me`, {});
    return answer.ok === false ? answer : { ok: true, state: answer.body as HubSocialState };
  }

  async setLiked(name: string, liked: boolean): Promise<HubResult<{ like: HubLikeState }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/like`, { method: liked ? 'PUT' : 'DELETE' });
    return answer.ok === false ? answer : { ok: true, like: answer.body as HubLikeState };
  }

  /** The panel's parameters as the bridge reads them: repeated keys for the lists, defaults left out. */
  static searchQuery(params: HubSearchParams): string {
    const query = new URLSearchParams();
    if (params.q.trim() !== '') {
      query.set('q', params.q.trim());
    }
    for (const key of ['contents', 'units', 'license'] as const) {
      for (const value of params[key]) {
        query.append(key, value);
      }
    }
    if (params.sort) {
      query.set('sort', params.sort);
    }
    if (params.order) {
      query.set('order', params.order);
    }
    if (params.page > 1) {
      query.set('page', String(params.page));
    }
    return query.toString();
  }

  /** `@acme/kit` → `@acme/kit` with each part encoded (the scope keeps its `@`). */
  private static namePath(name: string): string {
    return name.split('/').map((part) => encodeURIComponent(part).replace(/^%40/, '@')).join('/');
  }

  private static async send(url: string, init: RequestInit): Promise<{ ok: true; body: unknown } | PackageRefusal> {
    try {
      const res = await engineFetch(url, init);
      const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
      if (!res.ok) {
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, body };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 0, error: 'Cancelled.', code: 'aborted' };
      }
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }
}
