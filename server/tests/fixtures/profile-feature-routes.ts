// The apply and preview routes of a profile feature with a surface mode (extrude, revolve, sweep, loft), mounted over a fake engine host or one reading a scene the real engine built, and what the tests read of that engine.

import { expect } from 'vitest';
import express from './express.ts';
import http from 'http';
import { render } from '../../../lib/tests/setup.js';
import { getSceneManager } from '../../../lib/scene-manager.js';
import * as core from '../../../lib/core/index.js';
import * as filters from '../../../lib/filters/index.js';
import * as math from '../../../lib/math/index.js';
import * as sheetMetal from '../../../lib/core/sheet-metal/index.js';
import { Explorer } from '../../../lib/oc/explorer.js';
import { EdgeOps } from '../../../lib/oc/edge-ops.js';
import { ShapeOps } from '../../../lib/oc/shape-ops.js';
import { BuildError } from '../../../lib/common/build-error.js';
import type { SceneObject } from '../../../lib/common/scene-object.js';
import type { Shape } from '../../../lib/common/shape.js';
import type { ExtrudeBase } from '../../../lib/features/extrude-base.js';
import type { Scene } from '../../../lib/rendering/scene.js';
import type { ApplyFeatureEditSpec } from '../../src/apply-feature-edit/index.ts';
import { createApplyFeatureRouter, type ApplyFeatureRouterOptions } from '../../src/routes/apply-feature/index.ts';
import { createFeatureGhostRouter } from '../../src/routes/feature-ghost/index.ts';

/** One pick as the routes hand it to the engine's synthesis. */
export type SynthesisPick = { shapeId: string; sub: { type: string; index: number } };

/**
 * What a fake synthesis answers for one call's picks under the synthesis
 * kind asked for: the producers and the selector parts it names them by,
 * and the selector arguments as the engine renders them when the route
 * reads them (a revolve's picked axis).
 */
export type FakeSynthesis = (picks: SynthesisPick[], feature: string) =>
  Pick<ApplyFeatureEditSpec, 'producers' | 'parts'> & { args?: string };

/** The calls the apply route makes of the engine, as a host answers them. */
export type RouteHost = Record<string, (...args: any[]) => unknown>;

/**
 * The apply and preview routes over a host — the engine's half of the
 * server — and what the tests read of them: the specs relayed to the
 * editor, the preview request the engine received, the picks handed to
 * synthesis, and the code the host serves. Reset it before each test and
 * close it after.
 */
export class ProfileFeatureRoutes {
  /** The messages the apply route relayed, the spec under `spec`. */
  relayed: any[] = [];
  /** The last request the preview route handed the engine. */
  received: unknown;
  /** Every synthesis call, in order: its picks, the kind asked for, the tangent-chain groups the picks came in and the boundary. */
  synthesized: { picks: SynthesisPick[]; feature: string; chains: unknown; before: unknown }[] = [];
  /** The code the host serves as the open file's. */
  currentCode = '';
  private server: http.Server | null = null;

  constructor(readonly file: string) {}

  /** Clears what the last test recorded and serves `code`. */
  reset(code: string): void {
    this.relayed = [];
    this.received = undefined;
    this.synthesized = [];
    this.currentCode = code;
  }

  /**
   * A fake engine host: the open file is {@link file} with
   * {@link currentCode}, synthesis records each call and answers
   * `synthesis(picks, feature)`, and the preview records its request and
   * answers one surface body.
   */
  fakeHost(synthesis: FakeSynthesis): RouteHost {
    return {
      getCurrentCode: () => this.currentCode,
      getCurrentFileName: () => this.file,
      getParamDefinitions: () => [] as unknown[],
      getRenderedInstances: () => [] as unknown[],
      getRenderedParts: () => [] as unknown[],
      synthesizeApplyFeature: (picks: SynthesisPick[], feature: string, _value: unknown, chains: unknown, _options: unknown, before: unknown) => {
        this.synthesized.push({ picks, feature, chains, before });
        const { args, ...spec } = synthesis(picks, feature);
        return { ok: true, spec: { filePath: this.file, ...spec, imports: [] }, ...(args !== undefined ? { args } : {}) };
      },
      featureGhost: async (request: unknown) => {
        this.received = request;
        return { status: 200, solids: [{ kind: 'surface', meshes: [] }] };
      },
    };
  }

  /**
   * `fake` reading `scene` through the real engine — synthesis, the point
   * synthesis of a picked vertex, the preview with what the build would
   * warn of, the edit sources, and what a statement left in the scene —
   * while it serves `code`.
   */
  engineHost(fake: RouteHost, scene: Scene, code: string): RouteHost {
    this.currentCode = code;
    return {
      ...fake,
      synthesizeApplyFeature: (refs: any, feature: any, value: any, chains: any, options: any, before: any) =>
        getSceneManager()!.synthesizeApplyFeature(scene, refs, feature, value, chains, options, before),
      resolveSelection: (request: any, synthesis: any) => getSceneManager()!.resolveSelection!(scene, request, synthesis),
      featureGhost: async (ghost: any) => {
        const result = getSceneManager()!.buildFeatureGhost(scene, ghost);
        return result.ok
          ? {
            status: 200,
            solids: result.solids,
            ...(result.warnings?.length ? { warnings: result.warnings } : {}),
            ...(result.derived ? { derived: result.derived } : {}),
            ...(typeof result.approximate === 'string' ? { approximate: result.approximate } : {}),
          }
          : { status: 422, reason: result.reason, surface: result.surface === true || undefined };
      },
      featureSources: (before: any) => getSceneManager()!.resolveFeatureSources(scene, before),
      statementProduct: (loc: any) => getSceneManager()!.resolveStatementProduct(scene, loc),
    };
  }

  /**
   * Mounts the apply and preview routes over `host` — the apply routes with
   * `options` (callees read over the scene) — and answers the API base.
   * Closes the routes served before.
   */
  async serve(host: unknown, options: ApplyFeatureRouterOptions = {}): Promise<string> {
    await this.close();
    const app = express();
    app.use(express.json());
    app.use('/api', createApplyFeatureRouter(host as never, (msg: any) => {
      this.relayed.push(msg);
    }, options));
    app.use('/api', createFeatureGhostRouter(host as never));
    const server = http.createServer(app);
    this.server = server;
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as { port: number };
    return `http://127.0.0.1:${address.port}/api`;
  }

  /** Stops the routes served last, if any. */
  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  }

  /** Applies the last relayed spec to `code` through the transform endpoint; answers the new code. */
  async written(base: string, code: string): Promise<string> {
    const result = await post(`${base}/code/apply-feature`, { code, spec: this.relayed[this.relayed.length - 1].spec });
    expect(result.body.error).toBeUndefined();
    return result.body.newCode;
  }

  /** The statement a request would write, as its preview answers it. */
  async previewed(base: string, body: Record<string, unknown>): Promise<string> {
    const result = await post(`${base}/apply-feature`, { ...body, preview: true });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return result.body.preview;
  }

  /**
   * Creates through the routes, writes the code and builds it: the
   * statement written, previewed first and named `name`, and the one
   * feature of `kind` in surface mode it built, with its shapes.
   */
  async createAndBuild<T extends ExtrudeBase>(
    base: string,
    code: string,
    request: Record<string, unknown>,
    kind: FeatureClass<T>,
    name: string,
  ): Promise<{ text: string; surface: T; shapes: Shape[] }> {
    this.relayed = [];
    const text = await this.previewed(base, request);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await this.written(base, code);
    expect(newCode).toContain(`\n${text}.name('${name}')\n`);
    const surfaces = builtSurfaces(newCode, kind);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].getName()).toBe(name);
    return { text, surface: surfaces[0], shapes: surfaces[0].getShapes() };
  }
}

/** POSTs `body` as JSON; answers the status and the JSON answer. */
export async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** What a refusal says before its hint: the words a request's refusal and a preview's reason carry. */
export const said = (error: BuildError): string => error.diagnostic;

/** What the engine's own check says, hint left off: the text a route's refusal and a preview's reason carry. */
export function engineSays(refuse: () => void): string {
  try {
    refuse();
  } catch (error) {
    if (error instanceof BuildError) {
      return said(error);
    }
    throw error;
  }
  throw new Error('the engine refused nothing');
}

const IMPORT_LINE_RE = /^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm;

/** Executes a .fluid.js source string against the real runtime (a fresh scene). */
export function runFluid(source: string): Scene {
  getSceneManager()!.startScene();
  const globals: Record<string, unknown> = { ...core, ...filters, ...math, ...sheetMetal };
  const names = Object.keys(globals);
  const fn = new Function(...names, `"use strict";\n${source.replace(IMPORT_LINE_RE, '')}`);
  fn(...names.map(name => globals[name]));
  return render();
}

/** The errors the real engine builds `code` to, in statement order. */
export function buildErrors(code: string): string[] {
  return runFluid(code).getAllSceneObjects().map(obj => obj.getError()).filter((error): error is string => !!error);
}

/** The first line of the one error `code` builds to: the refusal, hint left off. */
export function buildSays(code: string): string {
  const errors = buildErrors(code);
  expect(errors, code).toHaveLength(1);
  return errors[0].split('\n')[0];
}

/** The class of a profile feature, as `instanceof` reads it. */
type FeatureClass<T extends ExtrudeBase> = abstract new (...args: any[]) => T;

/** The features of `kind` in surface mode `code` builds, in statement order, with every object checked to build without an error and each to hold surfaces alone. */
export function builtSurfaces<T extends ExtrudeBase>(code: string, kind: FeatureClass<T>): T[] {
  const built = runFluid(code);
  expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
  const surfaces = built.getAllSceneObjects().filter((obj): obj is T => obj instanceof kind && obj.isSurface());
  for (const surface of surfaces) {
    expect(surface.getShapes().length).toBeGreaterThan(0);
    expect(surface.getShapes().map(shape => shape.getType())).toEqual(surface.getShapes().map(() => 'surface'));
  }
  return surfaces;
}

/** A function that gives a scene object its call site in `file`, as the statement on `line` would. */
export function locatedIn(file: string): <T>(value: T, line: number, column: number) => T {
  return (value, line, column) => {
    (value as unknown as SceneObject).setSourceLocation({ filePath: file, line, column });
    return value;
  };
}

/** `value` to six decimals, without a negative zero. */
export const round = (value: number) => +value.toFixed(6) + 0;

/** The index among the body's edges of the one between `p` and `q`. */
export function edgeBetween(body: Shape, p: number[], q: number[]): number {
  const near = (at: { x: number; y: number; z: number }, to: number[]) => [at.x, at.y, at.z].every((v, i) => Math.abs(v - to[i]) < 1e-6);
  return Explorer.findEdgesWrapped(body).findIndex(candidate => {
    const [a, b] = EdgeOps.endPoints(candidate);
    return (near(a, p) && near(b, q)) || (near(a, q) && near(b, p));
  });
}

/** Where the shapes reach along one axis, as [min, max]. */
export function reach(shapes: Shape[], axis: 'X' | 'Y' | 'Z'): number[] {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  return [round(Math.min(...boxes.map(box => box[`min${axis}`]))), round(Math.max(...boxes.map(box => box[`max${axis}`])))];
}
