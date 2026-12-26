import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatch } from '../../server/src/http/dispatch.ts';
import { Router } from '../../server/src/http/router.ts';
import { createEngineTypesRouter } from '../../server/src/routes/engine-types.ts';
import { fetchEngineTypes, fetchOcctTypes } from '../../ui/src/editor/editor-api.ts';
import { engineTransport, setEngineTransport } from '../../ui/src/engine-transport/engine-transport.ts';
import { EditorTypes } from '../build-editor-types.ts';

// The editor's declarations without a server: the files the build writes are
// what the routes answer, and the page finds them where there is no route.

const { version } = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8'));
const http = engineTransport();
let site: string;
let engine: Router;
let asked: string[];

beforeEach(() => {
  site = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-site-'));
  engine = new Router();
  asked = [];
  setEngineTransport({
    servesUrls: false,
    openStream: () => { throw new Error('unused'); },
    fetch: async (url) => {
      const { status, headers, body } = await dispatch(engine, { method: 'GET', url: `/${url}` });
      return new Response(body as string, { status, headers });
    },
  });
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const file = path.join(site, url);
    return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('<!doctype html>', { status: 200 });
  });
});

afterEach(() => {
  setEngineTransport(http);
  vi.unstubAllGlobals();
  fs.rmSync(site, { recursive: true, force: true });
});

describe('the editor\'s declarations as files', () => {
  it('are what the routes answer, and what the page loads where there are none', async () => {
    expect(EditorTypes.write(site).map((file) => path.relative(site, file).replace(/\\/g, '/'))).toEqual(['editor-types/engine.json', 'editor-types/occt.json']);
    const [types, occt] = [await fetchEngineTypes(), await fetchOcctTypes()];
    expect(asked).toEqual(['editor-types/engine.json', 'editor-types/occt.json']);

    engine.use('/api', createEngineTypesRouter(version));
    expect(await fetchEngineTypes()).toEqual(types);
    expect(await fetchOcctTypes()).toEqual(occt);
    expect(asked).toHaveLength(2);
    expect(types.files.length).toBeGreaterThan(300);
  });

  it('that are not there either leave the route\'s own answer', async () => {
    await expect(fetchEngineTypes()).rejects.toMatchObject({ status: 404, message: 'Cannot GET /api/engine/types' });
  });

  it('are not asked for when the route is there and fails', async () => {
    engine.get('/api/engine/types', (_req, res) => {
      res.status(500).json({ error: 'unreadable' });
    });
    await expect(fetchEngineTypes()).rejects.toMatchObject({ status: 500, message: 'unreadable' });
    expect(asked).toEqual([]);
  });
});
