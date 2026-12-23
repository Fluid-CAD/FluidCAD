import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FluidCadServer as PublishedFluidCadServer } from '../src/api.ts';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { BrowserSceneHost } from '../src/host/browser-scene-host.ts';
import { LocalSceneHost } from '../src/host/local-scene-host.ts';
import type { SceneHost } from '../src/host/scene-host.ts';
import { nextTurn } from '../src/next-turn.ts';
import { normalizePath } from '../src/normalize-path.ts';
import { InProcessEngine } from '../src/packages/in-process-engine.ts';
import { installServerPlatform, serverPlatform } from '../src/platform/index.ts';
import { nodeServerPlatform } from '../src/platform/node.ts';

// What FluidCadServer and a scene host owe each other.

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-scene-host-'));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

/** A host of a project whose `init.js` answers no engine. */
class FakeHost implements SceneHost {
  async init(): Promise<void> {}
  async loadModule(): Promise<Record<string, any>> {
    return {};
  }
  setBuffer(): void {}
  getBuffer(): string | null {
    return null;
  }
  invalidateModule(): void {}
}

/** A second kernel copy the project resolves on its own. */
function installOtherCopy(): void {
  const root = path.join(project, 'node_modules', 'fluidcad');
  fs.mkdirSync(path.join(root, 'lib', 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fluidcad","type":"module","main":"lib/dist/index.js"}\n');
  fs.writeFileSync(path.join(root, 'lib', 'dist', 'index.js'), 'export const other = true;\n');
}

describe('the check that the project loads the library the server does', () => {
  beforeEach(() => {
    fs.writeFileSync(path.join(project, 'init.js'), 'export default null;\n');
    installOtherCopy();
  });

  it('stops a project over the Vite host that loads another copy', async () => {
    const host = new LocalSceneHost();
    try {
      await expect(new FluidCadServer(host).init(project)).rejects.toThrow('Two different copies of the fluidcad library');
    } finally {
      await host.close();
    }
  });

  it('is not made for a host that has no copy to find', async () => {
    await expect(new FluidCadServer(new FakeHost()).init(project)).resolves.toBeUndefined();
  });
});

describe.each<[string, () => LocalSceneHost | BrowserSceneHost]>([
  ['the Vite host', () => new LocalSceneHost(undefined, { linkEngine: false })],
  ['the browser\'s host', () => new BrowserSceneHost()],
])('loadModule of %s', (_, hostOf) => {
  it('lets the event loop go round before it evaluates, on every load, so a later render is heard of first', async () => {
    const host = hostOf();
    const file = normalizePath(path.join(project, 'model.part.js'));
    const seen: boolean[] = [];
    (globalThis as any).sceneHostTurn = { came: false, evaluated: () => seen.push((globalThis as any).sceneHostTurn.came) };
    try {
      await host.init(project);
      host.setBuffer(`virtual:live-render:${file}`, 'globalThis.sceneHostTurn.evaluated();\nexport const a = 1;\n');
      for (let load = 0; load < 5; load++) {
        host.invalidateModule();
        (globalThis as any).sceneHostTurn.came = false;
        void nextTurn().then(() => {
          (globalThis as any).sceneHostTurn.came = true;
        });
        await host.loadModule(`virtual:live-render:${file}`);
      }
      expect(seen).toEqual([true, true, true, true, true]);
    } finally {
      delete (globalThis as any).sceneHostTurn;
      await host.close();
    }
  });
});

describe('the engine of fluidcad/server/api', () => {
  it('works over the project directory when no host is given', () => {
    const engine = new PublishedFluidCadServer();
    expect(engine).toBeInstanceOf(FluidCadServer);
    expect((engine as any).host).toBeInstanceOf(LocalSceneHost);
  });

  it('takes the host given', () => {
    const host = new FakeHost();
    expect((new PublishedFluidCadServer(host) as any).host).toBe(host);
  });
});

describe('an engine beside the running one', () => {
  afterEach(() => installServerPlatform(nodeServerPlatform));

  it('is refused where there can be none', async () => {
    installServerPlatform({ ...serverPlatform, createProjectHost: null });
    await expect(InProcessEngine.boot(project)).rejects.toThrow("can't start a second engine here");
  });
});
