// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { RibFeatureService } from '../src/interactive/create-feature/rib-service';
import { Navbar } from '../src/ui/navbar';
import type { SceneObjectRender } from '../src/types';
import type { Viewer } from '../src/viewer';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// A curve that forks — three or more ends meeting at one point — is refused
// by every tool that reads a curve, with the point. The preview is where the
// user meets it: the Rib dialog says its spine's refusal as the server marks
// it, where it used to show a blank viewport and leave the reason to the
// build after Apply. (The Sweep dialog's is in sweep-curve-path.test.ts,
// the one file that loads that service, behind its api mock.) The dialog
// talks to a stubbed network (FakeSelectionServer): the shared worker would
// bind it to another test file's api mock.

// The toolbar measures itself with a ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof ResizeObserver === 'undefined') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}

let server: FakeSelectionServer;
const services: { exit(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  server = new FakeSelectionServer().install();
});

afterEach(() => {
  for (const service of services.splice(0)) {
    service.exit();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const FILE = '/ws/tee.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

/** A sketch of three lines that meet at one point (a T), a block, and a profile sketch drawn last. */
function scene(): SceneObjectRender[] {
  return [
    { id: 'tee', type: 'sketch', name: 'Sketch 1', isContainer: true, sceneShapes: [], ownShapes: [], sourceLocation: at(2) },
    ...['bar-1', 'bar-2', 'stem'].map((id, index) => ({
      id, type: 'line', parentId: 'tee', ownShapes: [], sourceLocation: at(3 + index),
      sceneShapes: [{ shapeId: `${id}-wire`, shapeType: 'edge', meshes: MESH }],
    })),
    {
      id: 'block', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(7),
      sceneShapes: [{ shapeId: 'block-solid', shapeType: 'solid', meshes: MESH }],
    },
    { id: 'disc', type: 'sketch', name: 'Sketch 2', isContainer: true, sceneShapes: [], ownShapes: [], sourceLocation: at(9) },
    {
      id: 'ring', type: 'circle', parentId: 'disc', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'ring-wire', shapeType: 'edge', meshes: MESH }],
    },
  ] as unknown as SceneObjectRender[];
}

function stubViewer(): Viewer {
  const base: Record<string, unknown> = {
    pickFilter: 'all',
    pickSketchWires: false,
    missedSketchRender: false,
    sceneIsEmpty: false,
    isRegionPicking: false,
    sceneContext: { scene: new Scene(), camera: new PerspectiveCamera(), requestRender: () => {} },
  };
  return new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: (target, key, value) => {
      target[key as string] = value;
      return true;
    },
  }) as unknown as Viewer;
}

function container(): HTMLElement {
  const element = document.createElement('div');
  document.body.appendChild(element);
  return element;
}

const message = (id: string) => document.getElementById(id)!.querySelector('[data-role="message"]')!.textContent;

describe('a spine that forks, in the Rib dialog', () => {
  it('reads in the dialog as the preview refuses it, with its point', async () => {
    const FORK = 'rib spine branches at (-40, 0, 30); a curve cannot fork.';
    server.routes.set('api/feature-ghost', () => ({ success: false, reason: FORK, surface: true }));
    const host = container();
    const service = new RibFeatureService(host, stubViewer(), new Navbar(host));
    services.push(service);
    service.update(scene());
    service.enter();
    expect(service.handleSketchPick('stem-wire')).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(server.bodies('api/feature-ghost').at(-1)).toMatchObject({ feature: 'rib', spine: { line: 2 } });
    expect(message('fluidcad-rib-panel')).toBe(FORK);
  });
});
