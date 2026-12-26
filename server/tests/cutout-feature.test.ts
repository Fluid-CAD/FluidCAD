// The sheet metal cut-out — `cutout(s)` and its chains — written, read back
// and edited by the server: the statement from its options, where it lands
// and what it imports, its parse, an edit of one option with everything
// else as written, the profile and the scope re-sourced, the preview
// request and the refusals. The transform is exercised on code alone, the
// routes on a fake server, and the preview and the written code through
// the real engine.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import http from 'http';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import plane from '../../lib/core/plane.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import { circle, line } from '../../lib/core/2d/index.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { Cutout } from '../../lib/features/sheet-metal/cutout.js';
import {
  applyFeatureEdit,
  CUTOUT_EXTENTS,
  CUTOUT_THROUGHS,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type CutoutEdit,
  type CutoutEditOptions,
} from '../src/apply-feature-edit/index.ts';
import { renderCutoutStatement } from '../src/apply-feature-edit/features/cutout.ts';
import { createApplyFeatureRouter } from '../src/routes/apply-feature/index.ts';
import { createFeatureGhostRouter } from '../src/routes/feature-ghost/index.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { locatedIn, ProfileFeatureRoutes, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/bracket.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

/** A part that states rules, with a tab (line 10) and a sketch over it (line 11). */
const PART = src(
  `import { part, sketch, circle } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  tab().name('Tab 1');`,
  `  sketch('xy', () => {`,
  `    circle([30, 30], 10);`,
  `  }).name('Sketch 2');`,
  `});`,
);

const sketchAt = (line: number, column = 2): ApplyFeatureEditSpec['producers'][number] =>
  ({ line, column, featureType: 'sketch', nameHint: 's', bind: true });
const solidAt = (line: number): ApplyFeatureEditSpec['producers'][number] =>
  ({ line, column: 2, featureType: 'feature', nameHint: 'f', bind: true });

function createSpec(
  sketchLine: number,
  fields: Partial<CutoutEditOptions> = {},
  extra: Partial<ApplyFeatureEditSpec> = {},
): ApplyFeatureEditSpec {
  return {
    feature: 'cutout',
    filePath: FILE,
    cutout: { extent: 'union', through: 'all', ...fields },
    producers: [sketchAt(sketchLine)],
    parts: [],
    imports: [],
    ...extra,
  };
}

function editSpec(line: number, fields: Partial<CutoutEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'cutout',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, cutout: { extent: 'union', through: 'all', ...fields } },
    ...extra,
  };
}

describe('writing the cut-out statement', () => {
  it('offers the engine\'s words, the default first', () => {
    expect(CUTOUT_EXTENTS).toEqual(Cutout.EXTENTS);
    expect(CUTOUT_THROUGHS).toEqual(Cutout.THROUGHS);
  });

  it('writes each chain only when it is not the default, in canonical order', () => {
    const cases: [Parameters<typeof renderCutoutStatement>, string][] = [
      [[{ extent: 'union', through: 'all' }, 's', []], `cutout(s)`],
      [[{ extent: 'union', through: 'all' }, null, []], `cutout()`],
      [[{ extent: 'near', through: 'all' }, 's', []], `cutout(s).extent('near')`],
      [[{ extent: 'far', through: 'all' }, 's', []], `cutout(s).extent('far')`],
      [[{ extent: 'middle', through: 'all' }, 's', []], `cutout(s).extent('middle')`],
      [[{ extent: 'union', through: 'first' }, 's', []], `cutout(s).through('first')`],
      [[{ extent: 'union', through: 'all' }, 's', ['tb']], `cutout(s).scope(tb)`],
      [[{ extent: 'middle', through: 'first' }, 's', ['a', 'b']], `cutout(s).extent('middle').through('first').scope(a, b)`],
    ];
    for (const [args, statement] of cases) {
      expect(renderCutoutStatement(...args), statement).toBe(statement);
    }
  });

  it('binds the sketch, writes cutout(s) after it, named, and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec(11));
    expect(result.error).toBeUndefined();
    const before = PART.split('\n');
    expect(result.newCode.split('\n')).toEqual([
      ...before.slice(0, 2),
      `import { cutout, sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ...before.slice(3, 10),
      `  const s = sketch('xy', () => {`,
      ...before.slice(11, 13),
      `  cutout(s).name('Cut-out 1');`,
      ...before.slice(13),
    ]);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('adds the import line to a file that has none', async () => {
    const code = src(
      `import { sketch } from 'fluidcad/core';`,
      `sketch('xy', () => {});`,
    );
    const result = await applyFeatureEdit(code, createSpec(2, {}, { producers: [sketchAt(2, 0)] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { sketch } from 'fluidcad/core';`,
      `import { cutout } from 'fluidcad/sheet-metal';`,
      `const s = sketch('xy', () => {});`,
      `cutout(s).name('Cut-out 1');`,
    ));
  });

  it('writes each option, and binds the solids of its scope', async () => {
    const cases: [Partial<CutoutEditOptions>, ApplyFeatureEditSpec['producers'], string][] = [
      [{ extent: 'near' }, [], `  cutout(s).extent('near').name('Cut-out 1');`],
      [{ extent: 'far' }, [], `  cutout(s).extent('far').name('Cut-out 1');`],
      [{ extent: 'middle' }, [], `  cutout(s).extent('middle').name('Cut-out 1');`],
      [{ through: 'first' }, [], `  cutout(s).through('first').name('Cut-out 1');`],
      [{ scope: [1] }, [solidAt(10)], `  cutout(s).scope(f).name('Cut-out 1');`],
      [{ extent: 'far', through: 'first', scope: [1] }, [solidAt(10)], `  cutout(s).extent('far').through('first').scope(f).name('Cut-out 1');`],
    ];
    for (const [fields, more, line] of cases) {
      const spec = createSpec(11, fields);
      spec.producers.push(...more);
      const result = await applyFeatureEdit(PART, spec);
      expect(result.error, line).toBeUndefined();
      expect(result.newCode.split('\n'), line).toContain(line);
    }
    const scoped = createSpec(11, { scope: [1] });
    scoped.producers.push(solidAt(10));
    expect((await applyFeatureEdit(PART, scoped)).newCode).toContain(`  const f = tab().name('Tab 1');`);
  });

  it('numbers the name past the cut-outs the file holds', async () => {
    const first = await applyFeatureEdit(PART, createSpec(11));
    const second = await applyFeatureEdit(first.newCode, createSpec(7));
    expect(second.error).toBeUndefined();
    expect(second.newCode).toContain(`cutout(s2).name('Cut-out 2');`);
  });

  it('refuses a spec that is no cut-out\'s', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec(11, { extent: 'outer' as never }), 'malformed cutout edit spec: extent must be "union" or "near" or "far" or "middle"'],
      [createSpec(11, { through: 'last' as never }), 'malformed cutout edit spec: through must be "all" or "first"'],
      [createSpec(11, {}, { producers: [solidAt(10)] }), 'malformed cutout edit spec'],
      [createSpec(11, {}, { producers: [] }), 'malformed cutout edit spec'],
      [createSpec(11, {}, { producers: [{ ...sketchAt(11), bind: false }] }), 'malformed cutout edit spec'],
      [createSpec(11, { scope: [0] }), 'malformed cutout edit spec'],
      [createSpec(11, { scope: [1] }, { producers: [sketchAt(11), sketchAt(7)] }), 'malformed cutout edit spec'],
      [createSpec(11, {}, { parts: [{ producer: 0, accessor: 'endFaces', indices: null, filterArgs: null }] }), 'malformed cutout edit spec'],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

/** Cut-outs written by hand in several shapes (lines 9 to 17). */
const WRITTEN = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { sheetMetal, tab, cutout } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  const tb = tab().name('Tab 1');`,
  `  const s = sketch('xy', () => {}).name('Sketch 1');`,
  `  const s2 = sketch('xy', () => {}).name('Sketch 2');`,
  `  cutout();`,
  `  const co = cutout(s).through('first').extent('middle').scope(tb).name('Holes'); // the holes`,
  `  cutout(s)`,
  `    .extent('far');`,
  `  cutout(s, tb);`,
  `  cutout(s).thin(1);`,
  `  cutout(s).remove();`,
  `  cutout(s).extent('outer');`,
  `  cutout(s).name('Slot').through('first');`,
  `});`,
);

const parsedCutout = (fields: Record<string, unknown> = {}) => ({
  feature: 'cutout', profileText: null, extent: 'union', through: 'all', scopeTexts: [], scopeRefs: [], ...fields,
});

describe('reading the cut-out statement', () => {
  it('reads the profile and every chain, in any order', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({ ok: true, parsed: parsedCutout(), statement: `cutout()` });
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: parsedCutout({
        profileText: 's', extent: 'middle', through: 'first',
        scopeTexts: ['tb'], scopeRefs: [{ line: 6, column: 13 }],
      }),
      statement: `cutout(s).through('first').extent('middle').scope(tb)`,
    });
    const multiline = await parseFeatureStatement(WRITTEN, 11);
    expect(multiline.ok && multiline.parsed).toEqual(parsedCutout({ profileText: 's', extent: 'far' }));
  });

  it('reads back what it writes', async () => {
    const cases: [Parameters<typeof renderCutoutStatement>, Record<string, unknown>][] = [
      [[{ extent: 'union', through: 'all' }, 's', []], { profileText: 's' }],
      [[{ extent: 'union', through: 'all' }, null, []], {}],
      [[{ extent: 'near', through: 'all' }, 's', []], { profileText: 's', extent: 'near' }],
      [[{ extent: 'union', through: 'first' }, 's', []], { profileText: 's', through: 'first' }],
      [[{ extent: 'far', through: 'first' }, 's', ['a', 'b']], { profileText: 's', extent: 'far', through: 'first', scopeTexts: ['a', 'b'], scopeRefs: [null, null] }],
    ];
    for (const [args, fields] of cases) {
      const code = src(renderCutoutStatement(...args));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedCutout(fields));
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [13, 'cutout() takes one sketch — edit it in the source'],
      [14, 'a cut-out takes no .thin() — edit it in the source'],
      [15, 'a cut-out takes no .remove() — edit it in the source'],
      [16, `the .extent() argument is not 'union' or 'near' or 'far' or 'middle' — edit it in the source`],
      [17, 'a .through() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

describe('editing the cut-out statement', () => {
  /** The lines of `after` that differ from `before`'s, by index. */
  const changed = (before: string, after: string): number[] => {
    const a = before.split('\n');
    const b = after.split('\n');
    expect(b.length).toBe(a.length);
    return a.flatMap((line, i) => (line === b[i] ? [] : [i + 1]));
  };

  it('changes one option and keeps the profile, the scope, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, { extent: 'near', through: 'first' }));
    expect(result.error).toBeUndefined();
    expect(changed(WRITTEN, result.newCode)).toEqual([10]);
    expect(result.newCode.split('\n')[9])
      .toBe(`  const co = cutout(s).extent('near').through('first').scope(tb).name('Holes'); // the holes`);
  });

  it('adds a chain to a bare cutout() and takes it away again', async () => {
    const near = await applyFeatureEdit(WRITTEN, editSpec(9, { extent: 'near' }));
    expect(changed(WRITTEN, near.newCode)).toEqual([9]);
    expect(near.newCode.split('\n')[8]).toBe(`  cutout().extent('near');`);
    const plain = await applyFeatureEdit(near.newCode, editSpec(9));
    expect(plain.newCode).toBe(WRITTEN);
  });

  it('replaces the scope, or drops it when emptied', async () => {
    const kept = await applyFeatureEdit(WRITTEN, editSpec(10, { scope: [{ kind: 'verbatim', sourceIndex: 0 }] }));
    expect(kept.newCode.split('\n')[9]).toBe(`  const co = cutout(s).scope(tb).name('Holes'); // the holes`);
    const emptied = await applyFeatureEdit(WRITTEN, editSpec(10, { scope: [] }));
    expect(emptied.newCode.split('\n')[9]).toBe(`  const co = cutout(s).name('Holes'); // the holes`);
  });

  it('re-sources the profile to another sketch', async () => {
    const spec = editSpec(10, { extent: 'middle', through: 'first', profile: { kind: 'sketch', producer: 0 } }, {
      producers: [{ line: 8, column: 13, featureType: 'sketch', nameHint: 's', bind: true }],
    });
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n')[9])
      .toBe(`  const co = cutout(s2).extent('middle').through('first').scope(tb).name('Holes'); // the holes`);
  });

  it('gives cutout() the sketch it now names', async () => {
    const spec = editSpec(9, { profile: { kind: 'sketch', producer: 0 } }, {
      producers: [{ line: 7, column: 12, featureType: 'sketch', nameHint: 's', bind: true }],
    });
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n')[8]).toBe(`  cutout(s);`);
  });

  it('rewrites a statement written over several lines as one', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, { extent: 'near' }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  cutout(s).extent('near');\n  cutout(s, tb);`);
  });

  it('refuses a stale statement, another kind of statement, a bad option and a statement it cannot read', async () => {
    const stale = await applyFeatureEdit(WRITTEN, editSpec(9, {}, {
      edit: { line: 9, column: 0, cutout: { extent: 'union', through: 'all' }, expectedStatement: 'cutout(s)' },
    }));
    expect(stale).toEqual({ newCode: WRITTEN, error: 'the statement changed since the dialog opened — re-open it to edit the current code' });
    const other = await applyFeatureEdit(WRITTEN, editSpec(6));
    expect(other.error).toMatch(/the statement at line 6 is a tab, expected a cutout/);
    expect(await applyFeatureEdit(WRITTEN, editSpec(9, { extent: 'outer' as never })))
      .toEqual({ newCode: WRITTEN, error: 'malformed cutout edit spec: extent must be "union" or "near" or "far" or "middle"' });
    expect(await applyFeatureEdit(WRITTEN, editSpec(9, { through: 'last' as never })))
      .toEqual({ newCode: WRITTEN, error: 'malformed cutout edit spec: through must be "all" or "first"' });
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(13));
    expect(unreadable.error).toBe('cutout() takes one sketch — edit it in the source');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

let relayed: any[];
let ghosted: any;
let ghostAnswer: any;
let currentCode: string;
let server: http.Server | null = null;

const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  synthesizeApplyFeature: () => {
    throw new Error('a cut-out synthesizes no pick');
  },
  featureGhost: async (request: unknown) => {
    ghosted = request;
    return ghostAnswer;
  },
};

async function serve(): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createApplyFeatureRouter(fakeServer as never, (msg: any) => {
    relayed.push(msg);
  }));
  app.use('/api', createFeatureGhostRouter(fakeServer as never));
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

beforeEach(() => {
  relayed = [];
  ghosted = undefined;
  ghostAnswer = { status: 200, solids: [] };
  currentCode = PART;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
});

describe('the create route', () => {
  const profile = { filePath: FILE, line: 11, column: 2 };

  it('previews the statement, then writes it after the sketch, bound', async () => {
    const base = await serve();
    const request = { feature: 'cutout', profile };

    const preview = await post(`${base}/apply-feature`, { ...request, preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `cutout(s)` } });
    expect(relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      feature: 'cutout',
      cutout: { extent: 'union', through: 'all', scope: [] },
      producers: [{ line: 11, column: 2, featureType: 'sketch', bind: true }],
      parts: [],
    });
    const newCode = await written(base, PART);
    expect(newCode.split('\n')[10]).toBe(`  const s = sketch('xy', () => {`);
    expect(newCode.split('\n')[13]).toBe(`  cutout(s).name('Cut-out 1');`);
    expect(newCode).toContain(`import { cutout, sheetMetal, tab } from 'fluidcad/sheet-metal';`);
  });

  it('writes each option only when it is not the default, and a scope', async () => {
    const base = await serve();
    const cases: [Record<string, unknown>, string][] = [
      [{ extent: 'union', through: 'all' }, `cutout(s)`],
      [{ extent: null, through: null }, `cutout(s)`],
      [{ extent: 'near' }, `cutout(s).extent('near')`],
      [{ extent: 'far' }, `cutout(s).extent('far')`],
      [{ extent: 'middle', through: 'first' }, `cutout(s).extent('middle').through('first')`],
      [{ through: 'first' }, `cutout(s).through('first')`],
      [{ scope: [{ filePath: FILE, line: 10, column: 2 }] }, `cutout(s).scope(f)`],
    ];
    for (const [fields, statement] of cases) {
      const preview = await post(`${base}/apply-feature`, { feature: 'cutout', profile, ...fields, preview: true });
      expect(preview.body, statement).toEqual({ success: true, preview: statement });
    }
  });

  it('refuses what no cut-out is made from', async () => {
    const base = await serve();
    const ok = { feature: 'cutout', profile };
    const cases: [Record<string, unknown>, string][] = [
      [{ extent: 'outer' }, 'extent must be "union" or "near" or "far" or "middle"'],
      [{ through: 'last' }, 'through must be "all" or "first"'],
      [
        { profile: { mode: 'face', entity: { shapeId: 'a', sub: { type: 'face', index: 0 } } } },
        'a cut-out is cut from a sketch, not from a face: profile must be {filePath, line} of the sketch — draw the sketch on the face instead',
      ],
      [{ profile: undefined }, 'profile must be {filePath, line} of the sketch holding the closed profile'],
      [{ profile: { ...profile, feature: 'extrude' } }, 'profile must be {filePath, line} of the sketch holding the closed profile'],
      [{ scope: [{ filePath: FILE, line: 10 }, { filePath: FILE, line: 10 }] }, 'the same solid was picked twice — each scope target must be different'],
      [{ scope: 'all' }, 'scope must be 0-16 solid statements'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, { ...ok, ...fields }), JSON.stringify(fields))
        .toEqual({ status: 400, body: { error } });
    }
    const crossFile = await post(`${base}/apply-feature`, { ...ok, scope: [{ filePath: '/ws/other.part.js', line: 3 }] });
    expect(crossFile.status).toBe(422);
    expect(relayed).toEqual([]);
  });
});

describe('the edit route', () => {
  it('reads a written statement back and edits one option, the rest as written', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedCutout({
        profileText: 's', extent: 'middle', through: 'first',
        scopeTexts: ['tb'], scopeRefs: [{ line: 6, column: 13 }],
      }),
      statement: `cutout(s).through('first').extent('middle').scope(tb)`,
    });

    const edit = {
      feature: 'cutout',
      edit: { filePath: FILE, line: 10, column: 13 },
      expectedStatement: parsed.body.statement,
      extent: 'far', through: 'first',
    };
    const preview = await post(`${base}/apply-feature`, { ...edit, preview: true });
    expect(preview.body).toMatchObject({ success: true, preview: `cutout(s).extent('far').through('first').scope(tb)` });

    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    expect(relayed[0].spec.edit.cutout).toEqual({ extent: 'far', through: 'first' });
    const newCode = await written(base, WRITTEN);
    expect(newCode.split('\n')[9])
      .toBe(`  const co = cutout(s).extent('far').through('first').scope(tb).name('Holes'); // the holes`);
    expect(newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('re-sources the profile, and replaces the scope', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const edit = {
      feature: 'cutout',
      edit: { filePath: FILE, line: 10, column: 13 },
      extent: 'middle', through: 'all',
      profile: { filePath: FILE, line: 8, column: 13 },
      scope: [],
    };
    expect((await post(`${base}/apply-feature`, { ...edit, preview: true })).body)
      .toMatchObject({ success: true, preview: `cutout(s2).extent('middle')` });
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    expect(relayed[0].spec.edit.cutout).toEqual({
      extent: 'middle', through: 'all', scope: [], profile: { kind: 'sketch', producer: 0 },
    });
    expect((await written(base, WRITTEN)).split('\n')[9]).toBe(`  const co = cutout(s2).extent('middle').name('Holes'); // the holes`);
    const kept = await post(`${base}/apply-feature`, {
      ...edit, preview: true, profile: { mode: 'keep' }, scope: [{ kind: 'verbatim', sourceIndex: 0 }],
    });
    expect(kept.body).toMatchObject({ success: true, preview: `cutout(s).extent('middle').scope(tb)` });
    const repicked = await post(`${base}/apply-feature`, {
      ...edit, preview: true, profile: undefined, scope: [{ kind: 'feature', filePath: FILE, line: 6, column: 13 }],
    });
    expect(repicked.body).toMatchObject({ success: true, preview: `cutout(s).extent('middle').scope(tb)` });
  });

  it('refuses a bad word, a face as the profile and a statement that changed', async () => {
    currentCode = WRITTEN;
    const base = await serve();
    const target = { filePath: FILE, line: 10, column: 13 };
    const ok = { feature: 'cutout', edit: target, extent: 'union', through: 'all' };
    const cases: [Record<string, unknown>, string][] = [
      [{ extent: 'outer' }, 'extent must be "union" or "near" or "far" or "middle"'],
      [{ through: 'last' }, 'through must be "all" or "first"'],
      [
        { profile: { mode: 'face', entity: { shapeId: 'a', sub: { type: 'face', index: 0 } } } },
        'a cut-out is cut from a sketch, not from a face: profile must be {filePath, line} of the sketch — draw the sketch on the face instead',
      ],
      [{ scope: [{ kind: 'all' }] }, 'each scope target must be {kind: "verbatim"|"feature", …}'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, { ...ok, ...fields }), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    const stale = await post(`${base}/apply-feature`, { ...ok, expectedStatement: 'cutout(s)' });
    expect(stale.status).toBe(422);
    expect(stale.body.reason).toBe('the statement changed since the dialog opened — re-open it to edit the current code');
  });
});

describe('the preview route', () => {
  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'cutout', profile: { filePath: FILE, line: 11 }, ...fields,
  });

  it('hands the kernel the profile, its words — the defaults when absent — and its scope', async () => {
    const base = await serve();
    expect((await post(`${base}/feature-ghost`, body())).body).toEqual({ success: true, solids: [] });
    expect(ghosted).toEqual({
      feature: 'cutout', profile: { filePath: FILE, line: 11 }, extent: 'union', through: 'all', scope: [],
    });
    await post(`${base}/feature-ghost`, body({
      op: 'remove', extent: 'middle', through: 'first', scope: [{ filePath: FILE, line: 10 }], exclude: { filePath: FILE, line: 14 },
    }));
    expect(ghosted).toEqual({
      feature: 'cutout', profile: { filePath: FILE, line: 11 }, extent: 'middle', through: 'first',
      scope: [{ filePath: FILE, line: 10 }], exclude: { filePath: FILE, line: 14 },
    });
  });

  it('passes on what the kernel derived and what it refuses', async () => {
    const base = await serve();
    ghostAnswer = { status: 200, solids: [], derived: { tilted: true } };
    expect((await post(`${base}/feature-ghost`, body())).body).toEqual({ success: true, solids: [], derived: { tilted: true } });
    ghostAnswer = { status: 422, reason: 'The cut-out crosses a bend.', surface: true };
    expect(await post(`${base}/feature-ghost`, body())).toEqual({
      status: 422, body: { success: false, reason: 'The cut-out crosses a bend.', surface: true },
    });
  });

  it('refuses a request no cut-out preview is built from', async () => {
    const base = await serve();
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'add' }, 'Invalid op'],
      [{ op: 'new' }, 'Invalid op'],
      [{ extent: 'outer' }, 'Invalid extent'],
      [{ through: 'last' }, 'Invalid through'],
      [{ profile: { kind: 'face', shapeId: 'a', index: 0 } }, 'Invalid profile reference'],
      [{ profile: undefined }, 'Invalid profile reference'],
      [{ scope: [{ line: 3 }] }, 'Invalid scope references'],
      [{ exclude: { line: 3 } }, 'Invalid exclude reference'],
    ];
    for (const [fields, reason] of cases) {
      ghosted = undefined;
      const answer = await post(`${base}/feature-ghost`, body(fields));
      expect(answer, JSON.stringify(fields)).toEqual({ status: 400, body: { success: false, reason } });
      expect(ghosted, JSON.stringify(fields)).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Through the real engine.

describe('through the real engine', () => {
  setupOC();
  const located = locatedIn(FILE);
  const routes = new ProfileFeatureRoutes(FILE);

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick, with a circle over it (line 6) and one on a plane tilted 30° (line 7). */
  const STAGED = src(
    `import { sketch, line, circle, plane } from 'fluidcad/core'`,
    `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `tab()`,
    `sketch(plane('xy', { offset: 10 }), () => { circle([30, 30], 10) })`,
    `sketch(plane('xy', { offset: 10, rotateX: 30 }), () => { circle([50, 20], 10) })`,
    `sketch(plane('xy', { offset: 10 }), () => { line([10, 10], [40, 10]) })`,
  );

  function stage() {
    getSceneManager()!.startScene();
    located(sheetMetal(2), 3, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 4, 0);
    located(tab(), 5, 0);
    located(sketch(plane('xy', { offset: 10 }), () => { circle([30, 30], 10); }), 6, 0);
    located(sketch(plane('xy', { offset: 10, rotateX: 30 }), () => { circle([50, 20], 10); }), 7, 0);
    located(sketch(plane('xy', { offset: 10 }), () => { line([10, 10], [40, 10]); }), 8, 0);
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return scene;
  }

  const fakeHost = () => routes.fakeHost(() => {
    throw new Error('a cut-out synthesizes no pick');
  });

  afterEach(async () => {
    await routes.close();
  });

  it('previews the removed volume, says whether the sketch is tilted, and says the build\'s refusal', async () => {
    const base = await routes.serve(routes.engineHost(fakeHost(), stage(), STAGED));
    const flat = await post(`${base}/feature-ghost`, { feature: 'cutout', profile: { filePath: FILE, line: 6 } });
    expect(flat.status, JSON.stringify(flat.body)).toBe(200);
    expect(flat.body.solids.length).toBeGreaterThan(0);
    expect(flat.body.derived).toEqual({ tilted: false });
    for (const extent of CUTOUT_EXTENTS) {
      const tilted = await post(`${base}/feature-ghost`, { feature: 'cutout', profile: { filePath: FILE, line: 7 }, extent });
      expect(tilted.status, extent).toBe(200);
      expect(tilted.body.solids.length, extent).toBeGreaterThan(0);
      expect(tilted.body.derived, extent).toEqual({ tilted: true });
    }
    const open = await post(`${base}/feature-ghost`, { feature: 'cutout', profile: { filePath: FILE, line: 8 } });
    expect(open).toEqual({ status: 422, body: { success: false, reason: 'cutout() needs a closed profile.', surface: true } });
  });

  it('writes the statement the preview showed, and the written file builds the cut-out without an error', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ profile: { filePath: FILE, line: 6, column: 0 } }, `cutout(s)`],
      [{ profile: { filePath: FILE, line: 7, column: 0 }, extent: 'middle' }, `cutout(s).extent('middle')`],
      [{ profile: { filePath: FILE, line: 7, column: 0 }, extent: 'near', through: 'first', scope: [{ filePath: FILE, line: 5, column: 0 }] }, `cutout(s).extent('near').through('first').scope(f)`],
    ];
    for (const [fields, statement] of cases) {
      routes.relayed = [];
      const base = await routes.serve(routes.engineHost(fakeHost(), stage(), STAGED));
      const request = { feature: 'cutout', ...fields };
      expect(await routes.previewed(base, request)).toBe(statement);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      const newCode = await routes.written(base, STAGED);
      expect(newCode, statement).toContain(`\n${statement}.name('Cut-out 1')\n`);
      expect(newCode).toContain(`import { cutout, sheetMetal, tab } from 'fluidcad/sheet-metal'`);

      const built = runFluid(newCode);
      expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), statement).toEqual([]);
      const cutouts = built.getAllSceneObjects().filter((obj): obj is Cutout => obj instanceof Cutout);
      expect(cutouts).toHaveLength(1);
      expect(cutouts[0].getName()).toBe('Cut-out 1');
      expect(cutouts[0].serialize().tilted, statement).toBe(fields.extent ? true : undefined);
    }
  });
});
