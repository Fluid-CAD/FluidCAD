import { Router } from '../http/router.ts';
import type { LengthUnit } from '../project-config.ts';

/** What some engines have and others do not; the page offers nothing of one that is missing. */
export type EngineFacilities = {
  /** The hub's routes. */
  hub: boolean;
  /** Signing in to the hub, and what needs it: publishing, likes. */
  account: boolean;
  /** An agent runtime. */
  agent: boolean;
  /** Pages of the engine's own for the page to frame or print: HTML views, the workspaces of packages. */
  pages: boolean;
};

/**
 * What `GET /api/health` reports. A host mounting the router (`fluidcad/server/api`)
 * names the project `projectPath`; one written against 0.1.0 or earlier names
 * it `workspacePath`, which still works.
 */
export type HealthInfo = {
  version: string;
  startedAt: string;
  /**
   * The engine version this project pins (`fluidcad.json`), or null when it
   * pins none. `version` is what's actually running; the two disagreeing is
   * the signal that geometry may have moved under the project. Optional
   * because hub mode serves a packed bundle, which has no project to pin.
   */
  enginePin?: string | null;
  /**
   * The project's configured document unit (`fluidcad.json`), or null when
   * it sets none — which means mm. Optional for the same reason as the pin.
   */
  unit?: LengthUnit | null;
  /**
   * Live reader for the project unit. The unit chip rewrites `fluidcad.json`
   * while the server runs, so a startup snapshot would go stale; when given,
   * it wins over `unit`.
   */
  readUnit?: () => LengthUnit | null;
  /** The engine's process, by which a client tells one run from the next; null where there is none. */
  pid?: number | null;
  /** What this engine has beyond its project; left out by a host that says nothing of it. */
  has?: EngineFacilities;
} & ({ projectPath: string } | { /** @deprecated The name of `projectPath` through 0.1.0. */ workspacePath: string });

export function createHealthRouter(info: HealthInfo): Router {
  const router = new Router();

  const projectPath = 'projectPath' in info ? info.projectPath : info.workspacePath;
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      version: info.version,
      projectPath,
      // The field's name through 0.1.0, for a client of that age.
      workspacePath: projectPath,
      startedAt: info.startedAt,
      enginePin: info.enginePin ?? null,
      unit: (info.readUnit ? info.readUnit() : info.unit) ?? null,
      pid: info.pid ?? null,
      ...(info.has ? { has: info.has } : {}),
    });
  });

  return router;
}
