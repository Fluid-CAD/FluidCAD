// The composite curve — `curve(...parts)` — written, read back and edited
// by the server: the statement from its picks, each an argument of its own
// in pick order, its parse into the pieces, an edit that gives the whole
// new list with the pieces it keeps left as written, the refusals, its
// binding as a curve another tool picks whole, and the preview request. The
// transform is exercised on code alone; the routes on a fake server, then
// on a scene the real engine built.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import { setupOC, render } from '../../lib/tests/setup.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import select from '../../lib/core/select.js';
import bridge from '../../lib/core/bridge.js';
import curve from '../../lib/core/curve.js';
import { line } from '../../lib/core/2d/index.js';
import { edge } from '../../lib/filters/index.js';
import * as core from '../../lib/core/index.js';
import * as filters from '../../lib/filters/index.js';
import * as math from '../../lib/math/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { EdgeOps } from '../../lib/oc/edge-ops.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { Edge } from '../../lib/common/edge.js';
import { CompositeCurve } from '../../lib/features/composite-curve.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  COMPOSITE_CURVE_ROWS,
  editableKindOf,
  parseFeatureStatement,
  placementOf,
  type ApplyFeatureEditSpec,
  type OperandEditPick,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { createApplyFeatureRouter } from '../src/routes/apply-feature/index.ts';
import { createFeatureGhostRouter } from '../src/routes/feature-ghost/index.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** A sketch or a curve picked whole, as the routes send one: hint `c`. */
const wire = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
const surface = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'surface', nameHint: 's', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });
/** The piece the statement has at `sourceIndex`, kept as written. */
const kept = (sourceIndex: number): OperandEditPick => ({ kind: 'verbatim', sourceIndex });

/**
 * A cylinder (line 4), a sketch `s` (line 5), a bridge `br` (line 6), a
 * sketch and a bridge no variable names (lines 7 and 8) and a loaded
 * surface (line 9).
 */
const CODE = src(
  `import { sketch, circle, line, extrude, bridge, load, plane } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xz', 30), () => { line([-5, 5], [5, 15]) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `sketch(plane('xz', 40), () => { line([0, 0], [5, 5]) })`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `const wing = load('wing.step')`,
);

/** The import line once the composite curve is written into {@link CODE}. */
const IMPORTS = `import { curve, sketch, circle, line, extrude, bridge, load, plane } from 'fluidcad/core'`;

/** The cylinder, the bridge `br` and the sketch `s` of {@link CODE}, as producers 0, 1 and 2. */
const PRODUCERS = [solid(4, 10), wire(6, 11), wire(5, 10)];

/** A create spec over {@link CODE}: the pieces in pick order. */
function createSpec(parts: OperandPick[], producers: Producer[] = PRODUCERS, selectors: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'curve', filePath: FILE, compositeCurve: { parts }, producers, parts: selectors, imports: [] };
}

/** An edit of the composite curve statement on `line`: the new list of pieces, or none to keep them. */
function editSpec(
  line: number,
  parts: OperandEditPick[] | 'keep' | undefined,
  producers: Producer[] = [],
  selectors: Part[] = [],
): ApplyFeatureEditSpec {
  const compositeCurve = parts === undefined ? {} : { parts: parts === 'keep' ? { kind: 'keep' as const } : { kind: 'picks' as const, picks: parts } };
  return {
    feature: 'curve', filePath: FILE, producers, parts: selectors, imports: [],
    edit: { line, column: 0, compositeCurve },
  };
}

describe('writing a composite curve', () => {
  it('writes curve(e.endEdges(0), br, s) from an edge of a solid, a bridge and a sketch, in pick order, named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec([selector(0), whole(1), whole(2)], PRODUCERS, [bucket(0, 'endEdges', 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(`${CODE.replace(`import { sketch`, `import { curve, sketch`)}curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(result.newCode.startsWith(IMPORTS)).toBe(true);
  });

  it('writes the reverse pick order as the reverse argument order', async () => {
    const result = await applyFeatureEdit(CODE, createSpec([whole(2), whole(1), selector(0)], PRODUCERS, [bucket(0, 'endEdges', 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ncurve(s, br, e.endEdges(0)).name('Composite Curve 1')\n`);
  });

  it('writes every edge as an argument of its own, never a list', async () => {
    const result = await applyFeatureEdit(CODE, createSpec(
      [selector(1), selector(0), selector(2)], [solid(4, 10)],
      [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 0), bucket(0, 'startEdges', 0)],
    ));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ncurve(e.sideEdges(0), e.endEdges(0), e.startEdges(0)).name('Composite Curve 1')\n`);
  });

  it('gives a sketch and a bridge no variable names their const, as any statement picked whole', async () => {
    const result = await applyFeatureEdit(CODE, createSpec([whole(1), whole(0)], [wire(7, 0), wire(8, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = sketch(plane('xz', 40), () => { line([0, 0], [5, 5]) })\n`);
    expect(result.newCode).toContain(`\nconst c2 = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\ncurve(c2, c).name('Composite Curve 1')\n`);
  });

  it('writes a pick given twice once, where it is first given', async () => {
    const result = await applyFeatureEdit(CODE, createSpec(
      [whole(1), selector(0), whole(2), whole(1), selector(0)], PRODUCERS, [bucket(0, 'endEdges', 0)],
    ));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ncurve(br, e.endEdges(0), s).name('Composite Curve 1')\n`);
  });

  it('numbers its name past the composite curves the file already names', async () => {
    const code = CODE + `curve(br, s).name('Composite Curve 4')\n`;
    const result = await applyFeatureEdit(code, createSpec([whole(2), whole(1)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ncurve(s, br).name('Composite Curve 5')\n`);
  });

  it('refuses no piece, a face, a statement that is no curve and a part no pick writes, before anything is written', async () => {
    const none = await applyFeatureEdit(CODE, createSpec([]));
    expect(none.error).toBe('curve: the pieces row is empty — pick a sketch, a curve or edges for it');
    expect(none.newCode).toBe(CODE);

    const face = await applyFeatureEdit(CODE, createSpec([whole(1), selector(0)], PRODUCERS, [bucket(0, 'sideFaces')]));
    expect(face.error).toBe('malformed composite curve edit spec: the pieces row takes curves and edges, not a face');
    expect(face.newCode).toBe(CODE);

    const body = await applyFeatureEdit(CODE, createSpec([whole(0)], [surface(9, 13)]));
    expect(body.error).toBe('malformed composite curve edit spec: the pieces row takes curves and edges: a pick references a statement that is neither');

    const leftOver = await applyFeatureEdit(CODE, createSpec([whole(1)], PRODUCERS, [bucket(0, 'endEdges', 0)]));
    expect(leftOver.error).toBe('malformed composite curve edit spec: every selector part belongs to exactly one pick');

    const missing = await applyFeatureEdit(CODE, { feature: 'curve', filePath: FILE, producers: [], parts: [], imports: [] });
    expect(missing.error).toBe('malformed composite curve edit spec');
  });
});

/** {@link CODE} with composite curves from line 10 on. */
const WRITTEN = src(
  `import { curve, sketch, circle, line, extrude, bridge, load, plane } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xz', 30), () => { line([-5, 5], [5, 15]) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `sketch(plane('xz', 40), () => { line([0, 0], [5, 5]) })`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `const wing = load('wing.step')`,
  `curve(e.endEdges(0), br, s).name('Composite Curve 1')`,
  `const path = curve(s,br ,  /* the rim */ e.endEdges(0)).name('Path')`,
  `curve(...pieces)`,
  `curve(br, ...pieces)`,
  `curve([br, s])`,
  `curve(br, [s])`,
  `curve()`,
  `curve(br)`,
);

describe('reading a composite curve back', () => {
  it('parses the pieces one per argument, in the order written, with the statements they name; the name left out', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: {
        feature: 'curve',
        partsTexts: ['e.endEdges(0)', 'br', 's'],
        partsRefs: [null, { line: 6, column: 11 }, { line: 5, column: 10 }],
        partsArg: 'e.endEdges(0), br, s',
      },
      statement: 'curve(e.endEdges(0), br, s)',
    });
  });

  it('reads the argument list as written, whatever stands between the pieces', async () => {
    const parsed = await parseFeatureStatement(WRITTEN, 11);
    expect(parsed).toMatchObject({
      ok: true,
      parsed: {
        partsTexts: ['s', 'br', 'e.endEdges(0)'],
        partsRefs: [{ line: 5, column: 10 }, { line: 6, column: 11 }, null],
        partsArg: 's,br ,  /* the rim */ e.endEdges(0)',
      },
    });
    expect(await parseFeatureStatement(WRITTEN, 17)).toMatchObject({
      ok: true, parsed: { partsTexts: ['br'], partsArg: 'br' },
    });
  });

  it('refuses a spread, a list and no argument for dialog editing, each with its reason', async () => {
    const spread = 'curve() spreads a list into its pieces, so they cannot be shown one by one — edit it in the source';
    const list = 'curve() is given a list among its pieces, so they cannot be shown one by one — edit it in the source';
    for (const [lineNo, reason] of [
      [12, spread], [13, spread], [14, list], [15, list], [16, 'curve() is given no piece — edit it in the source'],
    ] as const) {
      expect(await parseFeatureStatement(WRITTEN, lineNo), `line ${lineNo}`).toEqual({ ok: false, reason });
    }
  });

  it('is the kind curve by its callee alone, with no placement, and is named Composite Curve n', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 10)!;
    const chain = decomposeChain(call)!;
    expect(editableKindOf(chain, call)).toBe('curve');
    expect(placementOf(chain, call)).toBeNull();
    expect(FeatureNames.chainFor(tree, 'curve', undefined, 'curve')).toBe(`.name('Composite Curve 2')`);
    expect(COMPOSITE_CURVE_ROWS.ordered).toEqual(['parts']);
    expect(COMPOSITE_CURVE_ROWS.kinds).toEqual({ parts: 'curve' });
  });
});

describe('editing a composite curve', () => {
  const LINE_10 = `curve(e.endEdges(0), br, s).name('Composite Curve 1')`;
  const LINE_11 = `const path = curve(s,br ,  /* the rim */ e.endEdges(0)).name('Path')`;

  it('adds a piece by rewriting the argument list alone: the name, the const and every other line as they were', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(0), kept(1), kept(2), whole(0)], [wire(8, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(WRITTEN
      .replace(`bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`, `const c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`)
      .replace(LINE_10, `curve(e.endEdges(0), br, s, c).name('Composite Curve 1')`));
  });

  it('removes a piece by rewriting the argument list alone', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, [kept(0), kept(2)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(WRITTEN.replace(LINE_11, `const path = curve(s, e.endEdges(0)).name('Path')`));
  });

  it('reorders the pieces, each kept as written', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(2), kept(1), kept(0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(WRITTEN.replace(LINE_10, `curve(s, br, e.endEdges(0)).name('Composite Curve 1')`));
  });

  it('writes a new pick between two kept pieces: kept, new, kept', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(
      10, [kept(0), selector(0), kept(2)], [solid(4, 10)], [bucket(0, 'sideEdges', 3)],
    ));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(WRITTEN.replace(LINE_10, `curve(e.endEdges(0), e.sideEdges(3), s).name('Composite Curve 1')`));
  });

  it('writes nothing when the list is left as it is: given back in its order, kept, or left out', async () => {
    for (const parts of [[kept(0), kept(1), kept(2)], 'keep', undefined] as const) {
      for (const lineNo of [10, 11]) {
        const result = await applyFeatureEdit(WRITTEN, editSpec(lineNo, parts as OperandEditPick[] | 'keep' | undefined));
        expect(result.error, `${JSON.stringify(parts)} on line ${lineNo}`).toBeUndefined();
        expect(result.newCode, `${JSON.stringify(parts)} on line ${lineNo}`).toBe(WRITTEN);
      }
    }
  });

  it('gives a bridge no variable names its const when it is picked whole into the list', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, [whole(0), kept(0)], [wire(8, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nconst path = curve(c, s).name('Path')\n`);
  });

  it('writes a piece given twice once: a kept one, a new one', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(1), whole(0), kept(1), whole(0), kept(0)], [wire(7, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ncurve(br, c, e.endEdges(0)).name('Composite Curve 1')\n`);
  });

  it('refuses an empty list, a piece the statement does not have, a face and a statement after its own', async () => {
    const empty = await applyFeatureEdit(WRITTEN, editSpec(10, []));
    expect(empty.error).toBe('curve: the pieces row is empty — pick a sketch, a curve or edges for it');
    expect(empty.newCode).toBe(WRITTEN);

    const beyond = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(0), kept(3)]));
    expect(beyond.error).toBe('malformed composite curve edit spec: the pieces row keeps an operand the statement does not have');

    const face = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(0), selector(0)], [solid(4, 10)], [bucket(0, 'endFaces')]));
    expect(face.error).toBe('malformed composite curve edit spec: the pieces row takes curves and edges, not a face');

    const later = await applyFeatureEdit(WRITTEN, editSpec(10, [kept(0), whole(0)], [wire(11, 13)]));
    expect(later.error).toBe('the input at line 11 does not precede the edited statement — a statement cannot consume itself or later results');

    const spread = await applyFeatureEdit(WRITTEN, editSpec(12, [kept(0)]));
    expect(spread.error).toBe('curve() spreads a list into its pieces, so they cannot be shown one by one — edit it in the source');
  });
});

describe('a composite curve picked whole by another tool', () => {
  it('is bound as a curve of its own: an offset curve takes it by a const it gains', async () => {
    const result = await applyFeatureEdit(WRITTEN, {
      feature: 'offset-curve',
      filePath: FILE,
      offsetCurve: { distance: 2, edges: [whole(0)], on: [whole(1)] },
      producers: [wire(10, 0), surface(9, 13)],
      parts: [],
      imports: [],
    });

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(result.newCode).toContain(`\noffset(2, c, { on: wing }).name('Offset Curve 1')\n`);
  });

  it('is a piece of another composite, by its variable', async () => {
    const result = await applyFeatureEdit(WRITTEN, createSpec([whole(0), whole(1)], [wire(11, 13), wire(10, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(result.newCode).toContain(`\ncurve(path, c).name('Composite Curve 2')\n`);
  });

  it('is a sweep path and a repeat target, and binds as c when a later statement takes one of its edges', async () => {
    const code = WRITTEN + `sketch('yz', () => { circle([0, 10], 2) })\n`;
    const swept = await applyFeatureEdit(code, {
      feature: 'sweep',
      filePath: FILE,
      sweep: { op: 'add', thin: null, profile: { producer: 1 }, path: { kind: 'sketch', producer: 0 } },
      producers: [wire(10, 0), { line: 18, column: 0, featureType: 'sketch', nameHint: 'pr', bind: true }],
      parts: [],
      imports: [],
    });
    expect(swept.error).toBeUndefined();
    expect(swept.newCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(swept.newCode).toContain(`sweep(c, pr)`);

    const edgeOf = await applyFeatureEdit(code, {
      feature: 'sweep',
      filePath: FILE,
      sweep: { op: 'add', thin: null, profile: { producer: 1 }, path: { kind: 'selector' } },
      producers: [
        { line: 10, column: 0, featureType: 'curve', nameHint: 'c', bind: true },
        { line: 18, column: 0, featureType: 'sketch', nameHint: 'pr', bind: true },
      ],
      parts: [bucket(0, 'edges', 0)],
      imports: [],
    });
    expect(edgeOf.error).toBeUndefined();
    expect(edgeOf.newCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(edgeOf.newCode).toContain(`sweep(c.edges(0), pr)`);

    const repeated = await applyFeatureEdit(code, {
      feature: 'repeat',
      filePath: FILE,
      repeat: {
        kind: 'linear',
        spacingMode: 'offset',
        directions: [{ axis: { kind: 'standard', axis: 'x' }, count: 2, value: 30 }],
        targets: [{ producer: 0 }],
      },
      producers: [{ line: 10, column: 0, featureType: 'feature', nameHint: 'f', bind: true }],
      parts: [],
      imports: [],
    });
    expect(repeated.error).toBeUndefined();
    expect(repeated.newCode).toContain(`\nconst f = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(repeated.newCode).toContain(`repeat('linear', 'x', { count: 2, offset: 30 }, f)`);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

let relayed: any[];
let received: any;
let synthesized: any[];
let currentCode: string;
let server: http.Server | null = null;

/**
 * A fake of the engine's pick synthesis, as it merges: every edge of one
 * call becomes one selector of the cylinder on line 4 — `e.sideEdges(i, j)`
 * — so only picks synthesized one at a time come back one selector each.
 */
const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  synthesizeApplyFeature: (picks: { shapeId: string; sub: { type: string; index: number } }[], feature: string, _value: unknown, _chains: unknown, _options: unknown, before: unknown) => {
    synthesized.push({ picks, feature, before });
    return {
      ok: true,
      spec: {
        filePath: FILE,
        producers: [solid(4, 10)],
        parts: [bucket(0, 'sideEdges', ...picks.map(pick => pick.sub.index))],
        imports: [],
      },
    };
  },
  featureGhost: async (request: unknown) => {
    received = request;
    return { status: 200, solids: [{ kind: 'wire', meshes: [] }] };
  },
};

/** Mount the apply and preview routes over `host`; answers the API base. */
async function serve(host: unknown): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createApplyFeatureRouter(host as never, (msg: any) => {
    relayed.push(msg);
  }));
  app.use('/api', createFeatureGhostRouter(host as never));
  server = http.createServer(app);
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  return `http://127.0.0.1:${address.port}/api`;
}

async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** Apply the last relayed spec to `code` through the transform endpoint; answers the new code. */
async function written(base: string, code: string): Promise<string> {
  const result = await post(`${base}/code/apply-feature`, { code, spec: relayed[relayed.length - 1].spec });
  expect(result.body.error).toBeUndefined();
  return result.body.newCode;
}

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (index: number, shapeId = 'body') => ({ kind: 'edge', shapeId, index });
/** The piece the statement has at `sourceIndex`, on the wire. */
const keptPiece = (sourceIndex: number) => ({ kind: 'verbatim', sourceIndex });
const target = (line: number) => ({ filePath: FILE, line, column: 0 });

beforeEach(() => {
  relayed = [];
  received = undefined;
  synthesized = [];
  currentCode = CODE;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
});

describe('the routes', () => {
  it('writes whole objects by their variables, in pick order, without synthesis', async () => {
    const base = await serve(fakeServer);
    const request = { feature: 'curve', parts: [statement(6, 11), statement(5, 10)] };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'curve(br, s)' } });
    expect(relayed).toEqual([]);

    const applied = await post(`${base}/apply-feature`, request);
    expect(applied.status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      feature: 'curve',
      compositeCurve: { parts: [{ kind: 'producer', producer: 0 }, { kind: 'producer', producer: 1 }] },
      producers: [
        { line: 6, column: 11, featureType: 'wire', nameHint: 'c', bind: true },
        { line: 5, column: 10, featureType: 'wire', nameHint: 'c', bind: true },
      ],
      parts: [],
    });
    expect(synthesized).toEqual([]);
    expect(await written(base, CODE)).toBe(`${CODE.replace(`import { sketch`, `import { curve, sketch`)}curve(br, s).name('Composite Curve 1')\n`);

    const reversed = await post(`${base}/apply-feature`, { feature: 'curve', parts: [statement(5, 10), statement(6, 11)], preview: true });
    expect(reversed.body.preview).toBe('curve(s, br)');
  });

  it('synthesizes each picked edge on its own, so each is an argument of its own where it was picked', async () => {
    const base = await serve(fakeServer);
    const request = { feature: 'curve', parts: [edgePick(4), statement(6, 11), edgePick(1), edgePick(7), statement(5, 10)] };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({
      status: 200,
      body: { success: true, preview: 'curve(e.sideEdges(4), br, e.sideEdges(1), e.sideEdges(7), s)' },
    });
    expect(synthesized.map(call => call.picks)).toEqual([
      [{ shapeId: 'body', sub: { type: 'edge', index: 4 } }],
      [{ shapeId: 'body', sub: { type: 'edge', index: 1 } }],
      [{ shapeId: 'body', sub: { type: 'edge', index: 7 } }],
    ]);
    expect(synthesized.every(call => call.feature === 'curve')).toBe(true);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(relayed[0].spec.compositeCurve).toEqual({
      parts: [
        { kind: 'selector', part: 0 }, { kind: 'producer', producer: 1 }, { kind: 'selector', part: 1 },
        { kind: 'selector', part: 2 }, { kind: 'producer', producer: 2 },
      ],
    });
    expect(await written(base, CODE)).toContain(`\ncurve(e.sideEdges(4), br, e.sideEdges(1), e.sideEdges(7), s).name('Composite Curve 1')\n`);
  });

  it('gives a statement no variable names its const, and writes a pick given twice once', async () => {
    const base = await serve(fakeServer);
    const request = {
      feature: 'curve',
      parts: [statement(8, 0), edgePick(2), statement(5, 10), statement(8, 0), edgePick(2), statement(5, 10)],
    };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'curve(c, e.sideEdges(2), s)' } });
    expect(synthesized).toHaveLength(1);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await written(base, CODE);
    expect(newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(newCode).toContain(`\ncurve(c, e.sideEdges(2), s).name('Composite Curve 1')\n`);
  });

  it('refuses no piece, a face and a malformed pick before anything is synthesized or written', async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [{ feature: 'curve', parts: [] }, /^parts must be a non-empty list of picks/],
      [{ feature: 'curve' }, /^parts must be a non-empty list of picks/],
      [{ feature: 'curve', parts: [statement(5, 10), { kind: 'face', shapeId: 'body', index: 0 }] }, 'parts takes curves and edges, not a face'],
      [{ feature: 'curve', parts: [{ kind: 'edge', shapeId: 'body' }] }, 'parts holds a edge pick without its {shapeId, index}'],
      [{ feature: 'curve', parts: [keptPiece(0)] }, 'parts holds a pick of an unknown kind'],
    ];
    for (const [body, error] of refusals) {
      const result = await post(`${base}/apply-feature`, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      if (typeof error === 'string') {
        expect(result.body).toEqual({ error });
      } else {
        expect(result.body.error).toMatch(error);
      }
    }
    expect(synthesized).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it("passes on the engine's refusal of a pick", async () => {
    const refusing = {
      ...fakeServer,
      synthesizeApplyFeature: () => ({ ok: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } }),
    };
    const base = await serve(refusing);
    const result = await post(`${base}/apply-feature`, { feature: 'curve', parts: [edgePick(1)] });
    expect(result).toEqual({ status: 422, body: { success: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } } });
    expect(relayed).toEqual([]);
  });

  it('edits by the whole new list without a boundary when no edge is picked: removed, reordered, a statement added', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);
    const body = (parts: unknown[]) => ({
      feature: 'curve', edit: target(10), expectedStatement: 'curve(e.endEdges(0), br, s)', parts,
    });

    const removed = await post(`${base}/apply-feature`, { ...body([keptPiece(0), keptPiece(2)]), preview: true });
    expect(removed).toEqual({ status: 200, body: { success: true, preview: 'curve(e.endEdges(0), s)' } });

    const reordered = await post(`${base}/apply-feature`, { ...body([keptPiece(2), keptPiece(1), keptPiece(0)]), preview: true });
    expect(reordered).toEqual({ status: 200, body: { success: true, preview: 'curve(s, br, e.endEdges(0))' } });

    const added = body([keptPiece(0), statement(8, 0), keptPiece(1), keptPiece(2)]);
    expect(await post(`${base}/apply-feature`, { ...added, preview: true }))
      .toEqual({ status: 200, body: { success: true, preview: 'curve(e.endEdges(0), c, br, s)' } });
    expect((await post(`${base}/apply-feature`, added)).status).toBe(200);
    expect(relayed[0].spec.edit.compositeCurve).toEqual({
      parts: {
        kind: 'picks',
        picks: [
          { kind: 'verbatim', sourceIndex: 0 }, { kind: 'producer', producer: 0 },
          { kind: 'verbatim', sourceIndex: 1 }, { kind: 'verbatim', sourceIndex: 2 },
        ],
      },
    });
    expect(synthesized).toEqual([]);
    expect(await written(base, WRITTEN)).toBe(WRITTEN
      .replace(`bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`, `const c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`)
      .replace(`curve(e.endEdges(0), br, s).name('Composite Curve 1')`, `curve(e.endEdges(0), c, br, s).name('Composite Curve 1')`));
  });

  it('writes nothing for an edit that leaves the list as it is, sent back or left out', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);
    for (const parts of [[keptPiece(0), keptPiece(1), keptPiece(2)], { kind: 'keep' }, undefined]) {
      relayed = [];
      const body = { feature: 'curve', edit: target(11), ...(parts === undefined ? {} : { parts }) };
      const preview = await post(`${base}/apply-feature`, { ...body, preview: true });
      expect(preview, JSON.stringify(parts)).toEqual({
        status: 200, body: { success: true, preview: 'curve(s,br ,  /* the rim */ e.endEdges(0))' },
      });
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(await written(base, WRITTEN), JSON.stringify(parts)).toBe(WRITTEN);
    }
  });

  it('synthesizes each new edge of an edit on its own against the scene before the statement, between the kept pieces', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);
    const before = { index: 7, type: 'curve', line: 10, column: 0 };
    const body = { feature: 'curve', edit: target(10), parts: [keptPiece(0), edgePick(5), keptPiece(2), edgePick(6), edgePick(5)] };

    const unbounded = await post(`${base}/apply-feature`, body);
    expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });

    const preview = await post(`${base}/apply-feature`, { ...body, before, preview: true });
    expect(preview).toEqual({
      status: 200, body: { success: true, preview: 'curve(e.endEdges(0), e.sideEdges(5), s, e.sideEdges(6))' },
    });
    expect(synthesized.map(call => [call.picks.map((pick: any) => pick.sub.index), call.feature, call.before])).toEqual([
      [[5], 'curve', before], [[6], 'curve', before],
    ]);
  });

  it('refuses an edit to an empty list, a face, a piece the statement does not have and a statement the dialog cannot show', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);

    const empty = await post(`${base}/apply-feature`, { feature: 'curve', edit: target(10), parts: [] });
    expect(empty.status).toBe(400);
    expect(empty.body.error).toMatch(/^parts must be a non-empty list of picks/);

    const face = await post(`${base}/apply-feature`, { feature: 'curve', edit: target(10), parts: [keptPiece(0), { kind: 'face', shapeId: 'body', index: 0 }] });
    expect(face).toEqual({ status: 400, body: { error: 'parts takes curves and edges, not a face' } });

    const unplaced = await post(`${base}/apply-feature`, { feature: 'curve', edit: target(10), parts: [{ kind: 'verbatim' }] });
    expect(unplaced).toEqual({ status: 400, body: { error: 'parts keeps an operand without its {sourceIndex}' } });

    const beyond = await post(`${base}/apply-feature`, { feature: 'curve', edit: target(10), parts: [keptPiece(0), keptPiece(3)] });
    expect(beyond).toEqual({
      status: 422,
      body: { success: false, reason: 'malformed composite curve edit spec: the pieces row keeps an operand the statement does not have' },
    });

    const stale = await post(`${base}/apply-feature`, { feature: 'curve', edit: target(10), expectedStatement: 'curve(br, s)', parts: [keptPiece(0)] });
    expect(stale).toEqual({
      status: 422,
      body: { success: false, reason: 'the statement changed since the dialog opened — re-open it to edit the current code' },
    });

    const spread = 'curve() spreads a list into its pieces, so they cannot be shown one by one — edit it in the source';
    expect(await post(`${base}/apply-feature`, { feature: 'curve', edit: target(12), parts: [keptPiece(0)] }))
      .toEqual({ status: 422, body: { success: false, reason: spread } });
    expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: spread } });
    expect(await post(`${base}/feature/parse`, { line: 14, filePath: FILE })).toEqual({
      status: 422,
      body: { error: 'curve() is given a list among its pieces, so they cannot be shown one by one — edit it in the source' },
    });
    expect(await post(`${base}/feature/parse`, { line: 16, filePath: FILE }))
      .toEqual({ status: 422, body: { error: 'curve() is given no piece — edit it in the source' } });
    expect(relayed).toEqual([]);
  });

  it('is picked whole into an offset curve and a bridge: written as the const it gains', async () => {
    currentCode = WRITTEN;
    const base = await serve(fakeServer);

    const offsetCurve = { feature: 'offset-curve', distance: 2, edges: [statement(10, 0)], on: [statement(9, 13)] };
    expect(await post(`${base}/apply-feature`, { ...offsetCurve, preview: true }))
      .toEqual({ status: 200, body: { success: true, preview: 'offset(2, c, { on: wing })' } });
    expect((await post(`${base}/apply-feature`, offsetCurve)).status).toBe(200);
    const offsetCode = await written(base, WRITTEN);
    expect(offsetCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(offsetCode).toContain(`\noffset(2, c, { on: wing }).name('Offset Curve 1')\n`);

    relayed = [];
    const bridged = {
      feature: 'bridge',
      from: { kind: 'curve-end', filePath: FILE, line: 10, column: 0, end: 'start' },
      to: { kind: 'curve-end', filePath: FILE, line: 11, column: 13, end: 'end' },
      startContinuity: 'g1', endContinuity: 'g1', startMagnitude: 1, endMagnitude: 1,
    };
    expect(await post(`${base}/apply-feature`, { ...bridged, preview: true }))
      .toEqual({ status: 200, body: { success: true, preview: 'bridge(c.start(), path.end())' } });
    expect((await post(`${base}/apply-feature`, bridged)).status).toBe(200);
    const bridgeCode = await written(base, WRITTEN);
    expect(bridgeCode).toContain(`\nconst c = curve(e.endEdges(0), br, s).name('Composite Curve 1')\n`);
    expect(bridgeCode).toContain(`\nbridge(c.start(), path.end()).name('Bridge 3')\n`);

    relayed = [];
    const nested = { feature: 'curve', parts: [statement(11, 13), statement(10, 0)] };
    expect((await post(`${base}/apply-feature`, nested)).status).toBe(200);
    expect(await written(base, WRITTEN)).toContain(`\ncurve(path, c).name('Composite Curve 2')\n`);
  });

  it('hands the preview its pieces in the order sent, with no op', async () => {
    const base = await serve(fakeServer);
    const result = await post(`${base}/feature-ghost`, {
      feature: 'curve', parts: [edgePick(2, 's1'), statement(6, 11), edgePick(0, 's1'), statement(5, 10)],
    });
    expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'wire', meshes: [] }] } });
    expect(received).toEqual({
      feature: 'curve',
      parts: [
        { kind: 'edge', shapeId: 's1', index: 2 },
        { kind: 'statement', filePath: FILE, line: 6 },
        { kind: 'edge', shapeId: 's1', index: 0 },
        { kind: 'statement', filePath: FILE, line: 5 },
      ],
    });
  });

  it('refuses a preview with no piece, a face or a malformed pick', async () => {
    const base = await serve(fakeServer);
    for (const parts of [[], undefined, [{ kind: 'face', shapeId: 's1', index: 0 }], [{ kind: 'edge', shapeId: 's1' }], [keptPiece(0)]]) {
      expect(await post(`${base}/feature-ghost`, { feature: 'curve', parts }), JSON.stringify(parts))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid curve pieces' } });
    }
    expect(received).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The routes over a scene the real engine built.

const IMPORT_LINE_RE = /^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm;

/** Execute a .fluid.js source string against the real runtime (fresh scene). */
function runFluid(source: string): Scene {
  getSceneManager()!.startScene();
  const globals: Record<string, unknown> = { ...core, ...filters, ...math };
  const names = Object.keys(globals);
  const fn = new Function(...names, `"use strict";\n${source.replace(IMPORT_LINE_RE, '')}`);
  fn(...names.map(name => globals[name]));
  return render();
}

const located = <T>(value: T, line: number, column: number): T => {
  (value as unknown as SceneObject).setSourceLocation({ filePath: FILE, line, column });
  return value;
};

const rounded = (point: { x: number; y: number; z: number }) => [point.x, point.y, point.z].map(v => +v.toFixed(6) + 0);

/** The index among the body's edges of the one between `p` and `q`. */
function edgeBetween(body: Shape, p: number[], q: number[]): number {
  const near = (at: { x: number; y: number; z: number }, to: number[]) => [at.x, at.y, at.z].every((v, i) => Math.abs(v - to[i]) < 1e-6);
  return Explorer.findEdgesWrapped(body).findIndex(candidate => {
    const [a, b] = EdgeOps.endPoints(candidate);
    return (near(a, p) && near(b, q)) || (near(a, q) && near(b, p));
  });
}

/** A built composite as it is walked: each wire's edges, each from where it starts to where it ends. */
function walkOf(obj: SceneObject): number[][][][] {
  return obj.getShapes().map(wire => (wire as unknown as { getEdges(): Edge[] }).getEdges()
    .map(piece => [rounded(piece.getFirstPoint()), rounded(piece.getLastPoint())]));
}

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 5 block (line 4); a tail
   * `s` from (60, 10, 5) to (80, 10, 5) (line 5); the block's top front
   * edge `rim`, from (0, 0, 5) to (40, 0, 5) (line 6); the bridge `br` from
   * the rim's end to the tail's start (line 7); a line `spur` that leaves
   * the rim's end too, a fork there (line 8); a line `apart` that touches
   * nothing (line 9). With `withCurve`, the composite of rim, bridge and
   * tail on line 10.
   */
  const STAGED = [
    `import { sketch, extrude, plane, line, select, bridge } from 'fluidcad/core'`,
    `import { edge } from 'fluidcad/filters'`,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const e = extrude(5)`,
    `const s = sketch(plane('xy', 5), () => ({ l: line([60, 10], [80, 10]) }))`,
    `const rim = select(edge().onPlane('xy', 5).onPlane('xz', 0))`,
    `const br = bridge(rim.end(), s.geometries.l.start())`,
    `const spur = sketch(plane('xy', 5), () => { line([40, 0], [40, -10]) })`,
    `const apart = sketch(plane('xy', 5), () => { line([0, 30], [10, 30]) })`,
  ];
  const CURVE_LINE = `curve(rim, br, s).name('Composite Curve 1')`;
  /** The block's top front edge and its top left edge, as the pick synthesis writes each. */
  const FRONT = `e.endEdges(edge().onPlane('xz'))`;
  const LEFT = `e.endEdges(edge().onPlane('yz'))`;

  function stage(withCurve = false) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const e = located(extrude(5), 4, 10);
    const s = located(sketch(plane('xy', 5), () => ({ l: line([60, 10], [80, 10]) })), 5, 10);
    const rim = located(select(edge().onPlane('xy', 5).onPlane('xz', 0)), 6, 12);
    const br = located(bridge((rim as any).end(), (s as any).geometries.l.start()), 7, 11);
    located(sketch(plane('xy', 5), () => {
      line([40, 0], [40, -10]);
    }), 8, 13);
    located(sketch(plane('xy', 5), () => {
      line([0, 30], [10, 30]);
    }), 9, 14);
    const composite = withCurve ? located(curve(rim as never, br as never, s as never), 10, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const code = src(
      ...(withCurve ? [STAGED[0].replace('{ sketch', '{ curve, sketch'), ...STAGED.slice(1), CURVE_LINE] : STAGED),
    );
    const body = (e as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    return {
      scene,
      code,
      body,
      front: edgeBetween(body, [0, 0, 5], [40, 0, 5]),
      left: edgeBetween(body, [0, 0, 5], [0, 20, 5]),
      composite: composite as unknown as CompositeCurve | null,
    };
  }

  /** The fake server's half that reads the scene: synthesis, preview and sources from the engine. */
  function engineHost(scene: Scene, code: string) {
    currentCode = code;
    return {
      ...fakeServer,
      synthesizeApplyFeature: (refs: any, feature: any, value: any, chains: any, options: any, before: any) =>
        getSceneManager()!.synthesizeApplyFeature(scene, refs, feature, value, chains, options, before),
      featureGhost: async (ghost: any) => {
        const result = getSceneManager()!.buildFeatureGhost(scene, ghost);
        return result.ok
          ? { status: 200, solids: result.solids }
          : { status: 422, reason: result.reason, surface: result.surface === true || undefined };
      },
      featureSources: (before: any) => getSceneManager()!.resolveFeatureSources(scene, before),
    };
  }

  /** The composite curves the code builds, in statement order, checked to build without an error. */
  function builtCurves(code: string): CompositeCurve[] {
    const built = runFluid(code);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return built.getAllSceneObjects().filter(obj => obj instanceof CompositeCurve) as CompositeCurve[];
  }

  it('writes the picked rim, the bridge and the sketch in pick order, and the curve is one run walked from the rim', async () => {
    const { scene, code, body, front } = stage();
    const base = await serve(engineHost(scene, code));
    const request = {
      feature: 'curve',
      parts: [{ kind: 'edge', shapeId: body.id, index: front }, statement(7, 11), statement(5, 10)],
    };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `curve(${FRONT}, br, s)` } });

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await written(base, code);
    expect(newCode).toBe(`${code.replace(`import { sketch`, `import { curve, sketch`)}curve(${FRONT}, br, s).name('Composite Curve 1')\n`);

    const [composite] = builtCurves(newCode);
    expect(composite.getName()).toBe('Composite Curve 1');
    const walk = walkOf(composite);
    expect(walk).toHaveLength(1);
    expect(walk[0]).toHaveLength(3);
    expect(walk[0][0]).toEqual([[0, 0, 5], [40, 0, 5]]);
    expect(walk[0][1][0]).toEqual([40, 0, 5]);
    expect(walk[0][2]).toEqual([[60, 10, 5], [80, 10, 5]]);
  });

  it('writes the reverse pick order as the reverse argument order, and the curve is walked from the sketch', async () => {
    const { scene, code, body, front } = stage();
    const base = await serve(engineHost(scene, code));
    const request = {
      feature: 'curve',
      parts: [statement(5, 10), statement(7, 11), { kind: 'edge', shapeId: body.id, index: front }],
    };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `curve(s, br, ${FRONT})` } });

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const [composite] = builtCurves(await written(base, code));
    const walk = walkOf(composite);
    expect(walk).toHaveLength(1);
    expect(walk[0][0]).toEqual([[80, 10, 5], [60, 10, 5]]);
    expect(walk[0][2]).toEqual([[40, 0, 5], [0, 0, 5]]);
  });

  it('writes two edges of the block as two arguments, each its own selector', async () => {
    const { scene, code, body, front, left } = stage();
    const base = await serve(engineHost(scene, code));
    const request = {
      feature: 'curve',
      parts: [{ kind: 'edge', shapeId: body.id, index: left }, { kind: 'edge', shapeId: body.id, index: front }],
    };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `curve(${LEFT}, ${FRONT})` } });

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const [composite] = builtCurves(await written(base, code));
    expect(walkOf(composite)).toEqual([[[[0, 20, 5], [0, 0, 5]], [[0, 0, 5], [40, 0, 5]]]]);
  });

  it('reads the statement back from the scene, then edits the list: a piece removed, an edge added in front', async () => {
    const { scene, code, body, front, left, composite } = stage(true);
    const base = await serve(engineHost(scene, code));
    const index = scene.getTimelineObjects().indexOf(composite!);
    const before = { index, type: 'curve', line: 10, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: {
        feature: 'curve',
        partsTexts: ['rim', 'br', 's'],
        partsRefs: [{ line: 6, column: 12 }, { line: 7, column: 11 }, { line: 5, column: 10 }],
        partsArg: 'rim, br, s',
      },
      statement: 'curve(rim, br, s)',
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toEqual({
      ok: true,
      feature: 'curve',
      parts: [
        { kind: 'entities', entities: [{ shapeId: body.id, sub: { type: 'edge', index: front } }] },
        { kind: 'sketch', filePath: FILE, line: 7, column: 11 },
        { kind: 'sketch', filePath: FILE, line: 5, column: 10 },
      ],
    });

    const removal = {
      feature: 'curve', edit: target(10), expectedStatement: 'curve(rim, br, s)', before,
      parts: [keptPiece(0), keptPiece(1)],
    };
    expect(await post(`${base}/apply-feature`, { ...removal, preview: true }))
      .toEqual({ status: 200, body: { success: true, preview: 'curve(rim, br)' } });
    expect((await post(`${base}/apply-feature`, removal)).status).toBe(200);
    const shorter = await written(base, code);
    expect(shorter).toBe(code.replace(CURVE_LINE, `curve(rim, br).name('Composite Curve 1')`));
    const [two] = builtCurves(shorter);
    expect(walkOf(two)).toHaveLength(1);
    expect(walkOf(two)[0]).toHaveLength(2);

    relayed = [];
    const addition = {
      feature: 'curve', edit: target(10), expectedStatement: 'curve(rim, br, s)', before,
      parts: [{ kind: 'edge', shapeId: body.id, index: left }, keptPiece(0), keptPiece(1), keptPiece(2)],
    };
    const preview = await post(`${base}/apply-feature`, { ...addition, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `curve(${LEFT}, rim, br, s)` } });
    expect((await post(`${base}/apply-feature`, addition)).status).toBe(200);
    const longer = await written(base, code);
    expect(longer).toBe(code.replace(CURVE_LINE, `curve(${LEFT}, rim, br, s).name('Composite Curve 1')`));
    const [four] = builtCurves(longer);
    const walk = walkOf(four);
    expect(walk).toHaveLength(1);
    expect(walk[0]).toHaveLength(4);
    expect(walk[0][0]).toEqual([[0, 20, 5], [0, 0, 5]]);
    expect(walk[0][3]).toEqual([[60, 10, 5], [80, 10, 5]]);
  });

  it('previews one run as one wire and two runs as two, and says where the pieces fork', async () => {
    const { scene, code, body, front } = stage();
    const base = await serve(engineHost(scene, code));
    const rim = { kind: 'edge', shapeId: body.id, index: front };

    const one = await post(`${base}/feature-ghost`, { feature: 'curve', parts: [rim, statement(7, 11), statement(5, 10)] });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body.solids.map((ghost: { kind: string }) => ghost.kind)).toEqual(['wire']);

    const two = await post(`${base}/feature-ghost`, { feature: 'curve', parts: [rim, statement(9, 14)] });
    expect(two.status, JSON.stringify(two.body)).toBe(200);
    expect(two.body.solids.map((ghost: { kind: string }) => ghost.kind)).toEqual(['wire', 'wire']);

    const fork = await post(`${base}/feature-ghost`, { feature: 'curve', parts: [rim, statement(7, 11), statement(8, 13)] });
    expect(fork).toEqual({
      status: 422,
      body: { success: false, surface: true, reason: 'curve: the pieces branch at (40, 0, 5); a curve cannot fork.' },
    });

    const gone = await post(`${base}/feature-ghost`, { feature: 'curve', parts: [rim, statement(20, 0)] });
    expect(gone.body).toMatchObject({ success: false, reason: 'Those picks are not in the rendered scene.' });
  });

  it("refuses a face among the picks in the engine's words when it reaches the synthesis", () => {
    const { scene, body, front } = stage();
    const refused = getSceneManager()!.synthesizeApplyFeature(scene, [
      { shapeId: body.id, sub: { type: 'edge', index: front } },
      { shapeId: body.id, sub: { type: 'face', index: 0 } },
    ], 'curve', undefined);
    expect(refused).toMatchObject({ ok: false, reason: 'curve takes edges — pick edges only' });
  });
});
