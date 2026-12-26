// The scene facts through the server (docs/workspace-panels-plan.md, WP
// 4.1): every render asks the engine's scene manager which facts hold of
// the scene (`sheetMetal`, `mates`, `sectionView`, a provider's) and the
// render's data carries them; every `scene-rendered` the pages get carries
// them too, a rollback's included, for the page's workspaces to wait on. The
// editor hosts' messages do not: no host reads them. An engine that
// predates facts, or fails to tell them, leaves the field out, and the
// render goes on.

import { describe, it, expect, afterEach } from 'vitest';
import http from 'http';
import express from './fixtures/express.ts';
import { FluidCadServer, sceneFactFields, type SceneRenderedData } from '../src/fluidcad-server/index.ts';
import type { SceneHost } from '../src/host/scene-host.ts';
import { createTimelineRouter } from '../src/routes/timeline.ts';
import { broadcastProjectRecompute } from '../src/routes/unit.ts';
import { sceneRenderedBroadcaster } from '../src/routes/configurations.ts';

const FILE = '/ws/tray.part.js';

class FakeHost implements SceneHost {
  buffers = new Map<string, string>();
  async init(): Promise<void> {}
  async loadModule(): Promise<Record<string, any>> {
    return {};
  }
  setBuffer(id: string, code: string): void {
    this.buffers.set(id, code);
  }
  getBuffer(fileName: string): string | null {
    return this.buffers.get(`virtual:live-render:${fileName}`) ?? null;
  }
  invalidateModule(): void {}
  getModuleDependencies(filePath: string): string[] {
    return [filePath.replace('virtual:live-render:', '')];
  }
}

/**
 * A scene manager whose renders are empty scenes, each numbered, and whose
 * `facts` answers what `tell` says of the scene: left out when `tell` is
 * undefined, as an engine that predates facts.
 */
function fakeManager(tell?: (scene: { render: number }) => unknown): { manager: any; asked: number[] } {
  const asked: number[] = [];
  let renders = 0;
  const manager = {
    startScene: () => ({ render: ++renders, unit: 'mm', getRenderedObjects: () => [], getAllSceneObjects: () => [] }),
    setCurrentFile: () => {},
    renderScene: () => {},
    compare: (_prev: any, next: any) => next,
    getAssemblyData: () => null,
    rollbackScene: (_scene: any, index: number) => ({ stop: index, scopePartId: null }),
    ...(tell
      ? {
          facts: (scene: { render: number }) => {
            asked.push(scene.render);
            return tell(scene);
          },
        }
      : {}),
  };
  return { manager, asked };
}

function serverWith(manager: any): FluidCadServer {
  const server = new FluidCadServer(new FakeHost());
  server.setSceneManager(manager);
  return server;
}

describe('the scene facts of a render', () => {
  it('are what the engine tells of the rendered scene, asked again for each new render', async () => {
    let facts = ['sheetMetal'];
    const { manager, asked } = fakeManager(() => facts);
    const server = serverWith(manager);
    expect((await server.updateLiveCode(FILE, 'v1'))?.facts).toEqual(['sheetMetal']);
    facts = ['sheetMetal', 'sectionView', '@acme/nest:sheets'];
    expect((await server.updateLiveCode(FILE, 'v2'))?.facts).toEqual(['sheetMetal', 'sectionView', '@acme/nest:sheets']);
    expect(asked).toEqual([1, 2]);
  });

  it('are the whole scene\'s on a rollback, which shows less of it', async () => {
    const { manager, asked } = fakeManager(() => ['sheetMetal']);
    const server = serverWith(manager);
    await server.updateLiveCode(FILE, 'v1');
    const rolled = await server.rollbackFromUI(0);
    expect(rolled?.facts).toEqual(['sheetMetal']);
    // The same scene, asked of again.
    expect(asked).toEqual([1, 1]);
  });

  it('are left out by an engine that predates them, and an empty list is told as one', async () => {
    expect((await serverWith(fakeManager().manager).updateLiveCode(FILE, 'v1'))?.facts).toBeUndefined();
    expect((await serverWith(fakeManager(() => []).manager).updateLiveCode(FILE, 'v1'))?.facts).toEqual([]);
  });

  it('never fail a render: facts the engine cannot tell are left out, and what is not a name is dropped', async () => {
    const warn = console.warn;
    const warned: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warned.push(args);
    };
    try {
      const broken = await serverWith(fakeManager(() => {
        throw new Error('The kernel gave up.');
      }).manager).updateLiveCode(FILE, 'v1');
      expect(broken).not.toBeNull();
      expect(broken?.facts).toBeUndefined();
      expect(warned[0]?.[0]).toBe('Could not tell the scene facts:');
    } finally {
      console.warn = warn;
    }
    expect((await serverWith(fakeManager(() => 'sheetMetal').manager).updateLiveCode(FILE, 'v1'))?.facts).toBeUndefined();
    expect((await serverWith(fakeManager(() => ['mates', 3, null]).manager).updateLiveCode(FILE, 'v1'))?.facts).toEqual(['mates']);
  });
});

describe('the scene facts on the wire', () => {
  const data = (facts?: string[]): SceneRenderedData => ({
    absPath: FILE,
    sceneKind: 'part',
    unit: 'mm',
    declaredUnit: null,
    projectUnit: 'mm',
    result: [],
    rollbackStop: 0,
    objectErrors: [],
    objectWarnings: [],
    ...(facts ? { facts } : {}),
  });

  let closing: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await closing?.();
    closing = null;
  });

  it('are copied into a message by the field every emitter spreads, and left out when there are none', () => {
    const facts = ['sheetMetal'];
    const fields = sceneFactFields(data(facts));
    expect(fields).toEqual({ facts: ['sheetMetal'] });
    expect(fields.facts).not.toBe(facts);
    expect(sceneFactFields(data([]))).toEqual({ facts: [] });
    expect(sceneFactFields(data())).toEqual({});
  });

  it('reach the pages with a project recompute and a configuration render, and not the editor host', () => {
    for (const emit of [
      (send: (msg: any) => void, ui: (msg: any) => void, rendered: SceneRenderedData) => broadcastProjectRecompute({ sendToExtension: send, broadcastToUI: ui }, rendered),
      (send: (msg: any) => void, ui: (msg: any) => void, rendered: SceneRenderedData) => sceneRenderedBroadcaster(send, ui)(rendered),
    ]) {
      const host: any[] = [];
      const pages: any[] = [];
      emit(msg => host.push(msg), msg => pages.push(msg), data(['sheetMetal', 'sectionView']));
      expect(pages[0]).toMatchObject({ type: 'scene-rendered', facts: ['sheetMetal', 'sectionView'] });
      expect(host[0].type).toBe('scene-rendered');
      expect(host[0]).not.toHaveProperty('facts');
    }
  });

  it('reach the pages with a rollback', async () => {
    const pages: any[] = [];
    const host: any[] = [];
    const engine = { rollbackFromUI: async () => data(['sheetMetal']) } as unknown as FluidCadServer;
    const app = express();
    app.use(express.json());
    app.use('/api', createTimelineRouter(engine, msg => host.push(msg), msg => pages.push(msg)));
    const listening = http.createServer(app);
    await new Promise<void>(resolve => listening.listen(0, '127.0.0.1', () => resolve()));
    closing = () => new Promise<void>(resolve => listening.close(() => resolve()));
    const { port } = listening.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/api/rollback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ index: 0, scope: 'part' }),
    });
    expect(res.status).toBe(200);
    expect(pages.find(msg => msg.type === 'scene-rendered')?.facts).toEqual(['sheetMetal']);
    expect(host.find(msg => msg.type === 'scene-rendered')).not.toHaveProperty('facts');
  });
});
