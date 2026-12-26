import { Router } from '../http/router.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';

/** Reading a query request: the provider it names and the arguments it sends. */
export class QueryRequests {

  /**
   * The provider a request names, from the path after `/query/`. A
   * package's id holds a slash (`@acme/nest:sheets`): sent encoded it is one
   * segment, sent as it is it is several, joined again here.
   */
  static idOf(raw: unknown): string {
    return Array.isArray(raw) ? raw.join('/') : String(raw ?? '');
  }

  /**
   * The arguments a request sends in `args`: JSON, URL-encoded. Undefined
   * when it sends none; `error` says what is wrong with one that does not
   * read. What the arguments must hold is the provider's to say.
   */
  static argsOf(raw: unknown): { args: unknown } | { error: string } {
    if (raw === undefined || raw === '') {
      return { args: undefined };
    }
    if (typeof raw !== 'string') {
      return { error: 'args: send it once, as JSON.' };
    }
    try {
      return { args: JSON.parse(raw) };
    } catch {
      return { error: 'args: it is not JSON.' };
    }
  }
}

/**
 * Named questions about the current scene, which the engine's providers
 * answer (`SceneManager.query`): the one path every surface asks them by.
 *
 * - `GET /api/query` — `{ providers, packages }`: the ids a query may
 *   name, sorted; empty without an engine, and for one that predates
 *   providers. `packages` names the package each package's provider comes
 *   from, by its key (`{ "@acme/nest:sheets": "@acme/nest" }`); FluidCAD's
 *   own are not in it.
 * - `GET /api/query/:id?args=<URL-encoded JSON>` — `{ value }`: what
 *   provider `id` answers about the current scene for `args` (left out:
 *   none), plain JSON. The engine keeps each answer per scene and
 *   arguments, so asking again before the next render gives the same
 *   answer without computing it, and the next render answers afresh.
 *   - 400 `{ error }`: `args` is not JSON, or the provider refuses it
 *     (`ProviderArgsError`, whose message says what is wrong).
 *   - 404 `{ error, providers }`: no provider has that id
 *     (`UnknownProviderError`); `providers` lists the ids there are.
 *   - 404 `{ error }`: nothing is rendered, or the engine predates providers.
 *   - 500 `{ error }`: the provider failed.
 */
export function createQueryRouter(fluidCadServer: Pick<FluidCadServer, 'query' | 'listProviders'> & Partial<Pick<FluidCadServer, 'listProviderPackages'>>): Router {
  const router = new Router();

  router.get('/query', (_req, res) => {
    try {
      res.json({ providers: fluidCadServer.listProviders(), packages: fluidCadServer.listProviderPackages?.() ?? {} });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  router.get('/query/*id', (req, res) => {
    const id = QueryRequests.idOf(req.params.id);
    const asked = QueryRequests.argsOf(req.query.args);
    if ('error' in asked) {
      res.status(400).json({ error: asked.error });
      return;
    }
    try {
      const answer = fluidCadServer.query(id, asked.args);
      if (answer === null) {
        res.status(404).json({ error: 'Nothing is rendered, or the engine predates providers.' });
        return;
      }
      res.json({ value: answer.value ?? null });
    } catch (err: any) {
      if (err?.name === 'ProviderArgsError') {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err?.name === 'UnknownProviderError') {
        res.status(404).json({ error: err.message, providers: Array.isArray(err.known) ? err.known : fluidCadServer.listProviders() });
        return;
      }
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  return router;
}
