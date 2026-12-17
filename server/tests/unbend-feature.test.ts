// The sheet metal unbend and rebend — `unbend()`, `unbend(<bends>)` with
// its `.fixed(…)`, and `rebend(<unbend>)` — written, read back and edited by
// the server: the statements from their options, where they land and what
// they import, their parse, an edit that keeps what it does not change, the
// bends re-picked or made every bend, the rebend's unbend re-sourced, the
// preview requests and the refusals. The transform is exercised on code
// alone, the routes on a fake server, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import flange from '../../lib/core/sheet-metal/flange.js';
import unbend from '../../lib/core/sheet-metal/unbend.js';
import rebend from '../../lib/core/sheet-metal/rebend.js';
import { line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import type { Face } from '../../lib/common/face.js';
import type { Shape } from '../../lib/common/shape.js';
import type { Scene } from '../../lib/rendering/scene.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { FaceOps } from '../../lib/oc/face-ops.js';
import { Unbend } from '../../lib/features/sheet-metal/unbend.js';
import { Rebend } from '../../lib/features/sheet-metal/rebend.js';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type RebendEdit,
  type UnbendEdit,
  type UnbendEditOptions,
} from '../src/apply-feature-edit/index.ts';
import { renderUnbendStatement, renderRebendStatement } from '../src/apply-feature-edit/features/unbend.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/bracket.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

/** `<producer>.<accessor>(<index>)`. */
const bucket = (producer: number, accessor: string, index: number): Part =>
  ({ producer, accessor, indices: [index], filterArgs: null });
const flangeAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'flange', nameHint: 'fg', bind: true });
const tabAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'tab', nameHint: 'tb', bind: true });
const unbendAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'unbend', nameHint: 'ub', bind: true });

/** A part with a tab (line 10) and a flange on it (line 11); the part statement is at line 5, column 23. */
const PART = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { flange, sheetMetal, tab } from 'fluidcad/sheet-metal';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  const tb = tab().name('Tab 1');`,
  `  flange(40, tb.endEdges(2)).name('Flange 1');`,
  `});`,
);
const ACTIVE_PART = { line: 5, column: 23 };

/** A create spec over {@link PART}. */
function unbendSpec(fields: Partial<UnbendEditOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'unbend',
    filePath: FILE,
    unbend: { bends: [], fixed: null, ...fields },
    producers: [],
    parts: [],
    imports: [],
    activePart: ACTIVE_PART,
    ...extra,
  };
}

/** The line a create over {@link PART} writes: the one before the part's closing line. */
const writtenLine = (code: string): string => code.split('\n')[11];

describe('writing the unbend and the rebend', () => {
  it('writes every bend bare, picked bends as the argument and a fixed face as its chain, a kept .rules() last', () => {
    const cases: [Parameters<typeof renderUnbendStatement>[0], string][] = [
      [{ bends: null, fixed: null }, `unbend()`],
      [{ bends: 'fg.bendFaces(0)', fixed: null }, `unbend(fg.bendFaces(0))`],
      [{ bends: '[a.bendFaces(0), b.bendFaces(0)]', fixed: null }, `unbend([a.bendFaces(0), b.bendFaces(0)])`],
      [{ bends: null, fixed: 'tb.endFaces(0)' }, `unbend().fixed(tb.endFaces(0))`],
      [{ bends: 'fg', fixed: 'tb.endFaces(0)', rules: 'r' }, `unbend(fg).fixed(tb.endFaces(0)).rules(r)`],
    ];
    for (const [texts, statement] of cases) {
      expect(renderUnbendStatement(texts), statement).toBe(statement);
    }
    expect(renderRebendStatement('ub')).toBe(`rebend(ub)`);
    expect(renderRebendStatement(null)).toBe(`rebend()`);
  });

  it('writes unbend() at the end of the active part, named, and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, unbendSpec());
    expect(result.error).toBeUndefined();
    const before = PART.split('\n');
    expect(result.newCode.split('\n')).toEqual([
      ...before.slice(0, 2),
      `import { unbend, flange, sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ...before.slice(3, 11),
      // Nothing bound: appended like a pick-less sketch, in the file's semicolon style.
      `  unbend().name('Unbend 1');`,
      ...before.slice(11),
    ]);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('writes the picked bends — one bare, several as a list — and the fixed face, binding what names them', async () => {
    const one = await applyFeatureEdit(PART, unbendSpec({ bends: [0] }, {
      producers: [flangeAt(11)], parts: [bucket(0, 'bendFaces', 0)],
    }));
    expect(one.error).toBeUndefined();
    expect(one.newCode.split('\n').slice(10, 13)).toEqual([
      `  const fg = flange(40, tb.endEdges(2)).name('Flange 1');`,
      `  unbend(fg.bendFaces(0)).name('Unbend 1');`,
      `});`,
    ]);

    const fixed = await applyFeatureEdit(PART, unbendSpec({ bends: [0], fixed: 1 }, {
      producers: [flangeAt(11), tabAt(10)], parts: [bucket(0, 'bendFaces', 0), bucket(1, 'endFaces', 0)],
    }));
    expect(fixed.error).toBeUndefined();
    expect(writtenLine(fixed.newCode)).toBe(`  unbend(fg.bendFaces(0)).fixed(tb.endFaces(0)).name('Unbend 1');`);

    const all = await applyFeatureEdit(PART, unbendSpec({ fixed: 0 }, { producers: [tabAt(10)], parts: [bucket(0, 'endFaces', 0)] }));
    expect(writtenLine(all.newCode)).toBe(`  unbend().fixed(tb.endFaces(0)).name('Unbend 1');`);

    const two = await applyFeatureEdit(PART, unbendSpec({ bends: [0, 1] }, {
      producers: [flangeAt(11)], parts: [bucket(0, 'bendFaces', 0), bucket(0, 'bendFaces', 1)],
    }));
    expect(writtenLine(two.newCode)).toBe(`  unbend([fg.bendFaces(0), fg.bendFaces(1)]).name('Unbend 1');`);
  });

  it('writes rebend(ub) after the unbend, binding it, and numbers the names past the file\'s', async () => {
    const unbent = PART
      .replace(`import { flange, sheetMetal, tab }`, `import { flange, sheetMetal, tab, unbend }`)
      .replace(`  flange(40, tb.endEdges(2)).name('Flange 1');\n`, `  flange(40, tb.endEdges(2)).name('Flange 1');\n  unbend().name('Unbend 1');\n`);
    const result = await applyFeatureEdit(unbent, {
      feature: 'rebend', filePath: FILE, rebend: { unbend: 0 }, producers: [unbendAt(12)], parts: [], imports: [],
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(2, 3)).toEqual([`import { rebend, flange, sheetMetal, tab, unbend } from 'fluidcad/sheet-metal';`]);
    expect(result.newCode.split('\n').slice(11, 14)).toEqual([
      `  const ub = unbend().name('Unbend 1');`,
      `  rebend(ub).name('Rebend 1');`,
      `});`,
    ]);
    const second = await applyFeatureEdit(result.newCode, unbendSpec());
    expect(second.newCode.split('\n')[13]).toBe(`  unbend().name('Unbend 2');`);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('refuses a spec that is no unbend\'s or rebend\'s', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [unbendSpec({ bends: [0] }), 'malformed unbend edit spec'],
      [unbendSpec({ bends: 'all' as never }), 'malformed unbend edit spec: the bends must be a list of selector parts, empty for every bend'],
      [unbendSpec({ fixed: 'x' as never }), 'malformed unbend edit spec: the fixed face must be a selector part, or null for none'],
      [{ ...unbendSpec(), unbend: undefined }, 'malformed unbend edit spec: no unbend payload'],
      [{ feature: 'rebend', filePath: FILE, rebend: { unbend: 0 }, producers: [flangeAt(11)], parts: [], imports: [] }, 'malformed rebend edit spec: the unbend is no bound unbend statement'],
      [{ feature: 'rebend', filePath: FILE, rebend: { unbend: 0 }, producers: [{ ...unbendAt(11), bind: false }], parts: [], imports: [] }, 'malformed rebend edit spec: the unbend is no bound unbend statement'],
      [{ feature: 'rebend', filePath: FILE, producers: [unbendAt(11)], parts: [], imports: [] }, 'malformed rebend edit spec'],
    ];
    for (const [spec, error] of cases) {
      const result = await applyFeatureEdit(PART, spec);
      expect(result.newCode, error).toBe(PART);
      expect(result.error, error).toMatch(new RegExp(`^${error.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    }
  });
});

/** Unbends and rebends written by hand in several shapes (lines 8 to 17). */
const WRITTEN = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { flange, rebend, sheetMetal, tab, unbend } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  const tb = tab().name('Tab 1');`,
  `  const fg = flange(40, tb.endEdges(2)).name('Flange 1');`,
  `  unbend();`,
  `  const ub = unbend(fg.bendFaces(0)).fixed(tb.endFaces(0)).name('Flat'); // laid flat`,
  `  const ub2 = unbend(fg)`,
  `    .rules(sheetMetal(2));`,
  `  rebend(ub);`,
  `  rebend();`,
  `  unbend(fg, tb);`,
  `  unbend(fg).fixed();`,
  `  rebend(ub, ub2);`,
  `  unbend(fg).name('Late').fixed(tb.endFaces(0));`,
  `});`,
);

const parsedUnbend = (fields: Record<string, unknown> = {}) => ({
  feature: 'unbend', bendsText: null, fixedText: null, rulesText: null, ...fields,
});

describe('reading the unbend and the rebend', () => {
  it('names its rows Unbend and Rebend', () => {
    expect(displayTypeOf('unbend')).toBe('Unbend');
    expect(displayTypeOf('rebend')).toBe('Rebend');
  });

  it('reads the bends, the fixed face and a .rules() as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 8)).toEqual({ ok: true, parsed: parsedUnbend(), statement: `unbend()` });
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedUnbend({ bendsText: 'fg.bendFaces(0)', fixedText: 'tb.endFaces(0)' }),
      statement: `unbend(fg.bendFaces(0)).fixed(tb.endFaces(0))`,
    });
    const multiline = await parseFeatureStatement(WRITTEN, 10);
    expect(multiline.ok && multiline.parsed).toEqual(parsedUnbend({ bendsText: 'fg', rulesText: 'sheetMetal(2)' }));
    expect(await parseFeatureStatement(WRITTEN, 12)).toEqual({ ok: true, parsed: { feature: 'rebend', unbendText: 'ub' }, statement: `rebend(ub)` });
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({ ok: true, parsed: { feature: 'rebend', unbendText: null }, statement: `rebend()` });
  });

  it('reads back what it writes', async () => {
    const cases: [Parameters<typeof renderUnbendStatement>[0], Record<string, unknown>][] = [
      [{ bends: null, fixed: null }, {}],
      [{ bends: 'fg.bendFaces(0)', fixed: null }, { bendsText: 'fg.bendFaces(0)' }],
      [{ bends: '[a.bendFaces(0), b.bendFaces(1)]', fixed: 'tb.endFaces(0)' }, { bendsText: '[a.bendFaces(0), b.bendFaces(1)]', fixedText: 'tb.endFaces(0)' }],
    ];
    for (const [texts, fields] of cases) {
      const code = src(renderUnbendStatement(texts));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedUnbend(fields));
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [14, 'unbend() takes the bends as its one argument, or none for every bend — edit it in the source'],
      [15, 'the .fixed() chain takes the one face that stays in place — edit it in the source'],
      [16, 'rebend() takes the unbend it folds back, or none for the nearest — edit it in the source'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
    const late = await parseFeatureStatement(WRITTEN, 17);
    expect(late.ok).toBe(false);
  });
});

describe('editing the unbend and the rebend', () => {
  const unbendEdit = (line: number, fields: UnbendEdit = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec => ({
    feature: 'unbend', filePath: FILE, producers: [], parts: [], imports: [], edit: { line, column: 0, unbend: fields }, ...extra,
  });
  const rebendEdit = (line: number, fields: RebendEdit = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec => ({
    feature: 'rebend', filePath: FILE, producers: [], parts: [], imports: [], edit: { line, column: 0, rebend: fields }, ...extra,
  });
  const lineOf = (code: string, line: number) => code.split('\n')[line - 1];

  it('keeps the bends, the fixed face, the rules, the name, the binding and the comment when nothing changes', async () => {
    for (const line of [8, 9, 12, 13]) {
      const spec = WRITTEN.split('\n')[line - 1].includes('rebend') ? rebendEdit(line) : unbendEdit(line);
      const result = await applyFeatureEdit(WRITTEN, spec);
      expect(result.error, `line ${line}`).toBeUndefined();
      expect(result.newCode, `line ${line}`).toBe(WRITTEN);
    }
    const multiline = await applyFeatureEdit(WRITTEN, unbendEdit(10));
    expect(multiline.error).toBeUndefined();
    expect(lineOf(multiline.newCode, 10)).toBe(`  const ub2 = unbend(fg).rules(sheetMetal(2));`);
  });

  it('makes it every bend, drops the fixed face, or re-picks either, the new selector bound', async () => {
    const all = await applyFeatureEdit(WRITTEN, unbendEdit(9, { bends: [] }));
    expect(lineOf(all.newCode, 9)).toBe(`  const ub = unbend().fixed(tb.endFaces(0)).name('Flat'); // laid flat`);
    const loose = await applyFeatureEdit(WRITTEN, unbendEdit(9, { fixed: null }));
    expect(lineOf(loose.newCode, 9)).toBe(`  const ub = unbend(fg.bendFaces(0)).name('Flat'); // laid flat`);
    const repicked = await applyFeatureEdit(WRITTEN, unbendEdit(8, { bends: [0, 1], fixed: 2 }, {
      producers: [flangeAt(7, 13), tabAt(6, 13)],
      parts: [bucket(0, 'bendFaces', 0), bucket(0, 'bendFaces', 1), bucket(1, 'startFaces', 0)],
    }));
    expect(repicked.error).toBeUndefined();
    expect(lineOf(repicked.newCode, 8)).toBe(`  unbend([fg.bendFaces(0), fg.bendFaces(1)]).fixed(tb.startFaces(0));`);
  });

  it('re-sources the rebend to another unbend, bound to its variable', async () => {
    const result = await applyFeatureEdit(WRITTEN, rebendEdit(12, { unbend: 0 }, { producers: [unbendAt(10, 14)] }));
    expect(result.error).toBeUndefined();
    expect(lineOf(result.newCode, 12)).toBe(`  rebend(ub2);`);
    const named = await applyFeatureEdit(WRITTEN, rebendEdit(13, { unbend: 0 }, { producers: [unbendAt(8)] }));
    expect(named.error).toBeUndefined();
    expect(lineOf(named.newCode, 8)).toBe(`  const ub3 = unbend();`);
    expect(lineOf(named.newCode, 13)).toBe(`  rebend(ub3);`);
  });

  it('refuses a malformed edit', async () => {
    expect((await applyFeatureEdit(WRITTEN, unbendEdit(9, { bends: [0] }))).error).toMatch(/^malformed unbend edit spec/);
    expect((await applyFeatureEdit(WRITTEN, rebendEdit(12, { unbend: 0 }, { producers: [flangeAt(7, 13)] }))).error)
      .toBe('malformed rebend edit spec: the unbend is no bound unbend statement');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/** The fake engine host: a pick on the flange's solid synthesizes as `fg.bendFaces(<index>)`, one part per pick; a fixed face (one pick asked as a plane's) as `tb.endFaces(<index>)`. */
const fakeServer = routes.fakeHost((picks, feature) => feature === 'plane'
  ? { producers: [tabAt(10)], parts: picks.map(pick => bucket(0, 'endFaces', pick.sub.index)) }
  : { producers: [flangeAt(11)], parts: picks.map(pick => bucket(0, 'bendFaces', pick.sub.index)) });

beforeEach(() => {
  routes.reset(PART);
});

afterEach(async () => {
  await routes.close();
});

describe('the create routes', () => {
  const activePart = { filePath: FILE, ...ACTIVE_PART };

  it('previews unbend() for every bend, then writes it at the end of the active part', async () => {
    const base = await routes.serve(fakeServer);
    const request = { feature: 'unbend', bends: 'all', activePart };
    expect(await post(`${base}/apply-feature`, { ...request, preview: true })).toEqual({ status: 200, body: { success: true, preview: `unbend()` } });
    expect(routes.relayed).toEqual([]);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({ feature: 'unbend', unbend: { bends: [], fixed: null }, producers: [], parts: [], activePart: ACTIVE_PART });
    expect(writtenLine(await routes.written(base, PART))).toBe(`  unbend().name('Unbend 1');`);
    expect(routes.synthesized).toEqual([]);
  });

  it('synthesizes the picked bends together and the fixed face on its own', async () => {
    const base = await routes.serve(fakeServer);
    const request = {
      feature: 'unbend',
      bends: [{ shapeId: 's1', index: 4 }, { shapeId: 's1', index: 7 }],
      fixed: { shapeId: 's1', index: 0 },
    };
    expect(await routes.previewed(base, request)).toBe(`unbend([fg.bendFaces(4), fg.bendFaces(7)]).fixed(tb.endFaces(0))`);
    expect(routes.synthesized.map(call => [call.feature, call.picks.map(pick => pick.sub)])).toEqual([
      ['flange', [{ type: 'face', index: 4 }, { type: 'face', index: 7 }]],
      ['plane', [{ type: 'face', index: 0 }]],
    ]);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({ unbend: { bends: [0, 1], fixed: 2 } });
    const newCode = await routes.written(base, PART);
    expect(newCode.split('\n').slice(9, 13)).toEqual([
      `  const tb = tab().name('Tab 1');`,
      `  const fg = flange(40, tb.endEdges(2)).name('Flange 1');`,
      `  unbend([fg.bendFaces(4), fg.bendFaces(7)]).fixed(tb.endFaces(0)).name('Unbend 1');`,
      `});`,
    ]);
    expect(await routes.previewed(base, { feature: 'unbend', bends: 'all', fixed: { shapeId: 's1', index: 2 } })).toBe(`unbend().fixed(tb.endFaces(2))`);
  });

  it('previews rebend(ub), binding the unbend, then writes it after the unbend', async () => {
    const unbent = PART.replace(`  flange(40, tb.endEdges(2)).name('Flange 1');\n`, `  flange(40, tb.endEdges(2)).name('Flange 1');\n  unbend().name('Unbend 1');\n`);
    routes.currentCode = unbent;
    const base = await routes.serve(fakeServer);
    const request = { feature: 'rebend', unbend: { filePath: FILE, line: 12, column: 2 } };
    expect(await routes.previewed(base, request)).toBe(`rebend(ub)`);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'rebend', rebend: { unbend: 0 }, producers: [{ line: 12, column: 2, featureType: 'unbend', nameHint: 'ub', bind: true }],
    });
    const newCode = await routes.written(base, unbent);
    expect(newCode.split('\n').slice(11, 14)).toEqual([
      `  const ub = unbend().name('Unbend 1');`,
      `  rebend(ub).name('Rebend 1');`,
      `});`,
    ]);
  });

  it('refuses what no unbend or rebend is made from', async () => {
    const base = await routes.serve(fakeServer);
    const bends = 'bends must be "all" for every bend of the part, or a list of one or more picked faces {shapeId, index}: the curved faces of the bends';
    const fixed = 'fixed must be the picked face {shapeId, index} of the wall that stays in place, or {kind: "none"} (null on a create) for the part\'s first wall';
    const cases: [Record<string, unknown>, string][] = [
      [{ feature: 'unbend' }, bends],
      [{ feature: 'unbend', bends: [] }, bends],
      [{ feature: 'unbend', bends: 'every' }, bends],
      [{ feature: 'unbend', bends: [{ shapeId: 's1' }] }, bends],
      [{ feature: 'unbend', bends: 'all', fixed: { shapeId: 's1', index: -1 } }, fixed],
      [{ feature: 'rebend' }, 'unbend must be the {filePath, line, column} of the unbend() statement to fold back'],
      [{ feature: 'rebend', unbend: { line: 3 } }, 'unbend must be the {filePath, line, column} of the unbend() statement to fold back'],
    ];
    for (const [body, error] of cases) {
      expect(await post(`${base}/apply-feature`, body), JSON.stringify(body)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.relayed).toEqual([]);
  });
});

describe('the edit routes', () => {
  it('reads a written unbend back and edits it: the bends kept verbatim, made every bend, or re-picked; the fixed face dropped', async () => {
    routes.currentCode = WRITTEN;
    const base = await routes.serve(fakeServer);
    const parsed = await post(`${base}/feature/parse`, { line: 9, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedUnbend({ bendsText: 'fg.bendFaces(0)', fixedText: 'tb.endFaces(0)' }),
      statement: `unbend(fg.bendFaces(0)).fixed(tb.endFaces(0))`,
    });
    const edit = {
      feature: 'unbend',
      edit: { filePath: FILE, line: 9, column: 13 },
      expectedStatement: parsed.body.statement,
      before: { index: 4, type: 'unbend', line: 9, column: 13 },
    };
    const cases: [Record<string, unknown>, string][] = [
      [{}, `unbend(fg.bendFaces(0)).fixed(tb.endFaces(0))`],
      [{ bends: { mode: 'keep' }, fixed: { mode: 'keep' } }, `unbend(fg.bendFaces(0)).fixed(tb.endFaces(0))`],
      [{ bends: 'all' }, `unbend().fixed(tb.endFaces(0))`],
      [{ fixed: { kind: 'none' } }, `unbend(fg.bendFaces(0))`],
      [{ bends: [{ shapeId: 's1', index: 5 }] }, `unbend(fg.bendFaces(5)).fixed(tb.endFaces(0))`],
      [{ bends: 'all', fixed: { shapeId: 's1', index: 3 } }, `unbend().fixed(tb.endFaces(3))`],
    ];
    for (const [fields, statement] of cases) {
      const preview = await post(`${base}/apply-feature`, { ...edit, ...fields, preview: true });
      expect(preview.body, JSON.stringify(fields)).toMatchObject({ success: true, preview: statement });
    }
    expect((await post(`${base}/apply-feature`, { ...edit, bends: 'all', fixed: { kind: 'none' } })).status).toBe(200);
    expect(routes.relayed[0].spec.edit.unbend).toEqual({ bends: [], fixed: null });
    expect((await routes.written(base, WRITTEN)).split('\n')[8]).toBe(`  const ub = unbend().name('Flat'); // laid flat`);
  });

  it('reads a written rebend back and re-sources its unbend', async () => {
    routes.currentCode = WRITTEN;
    const base = await routes.serve(fakeServer);
    const parsed = await post(`${base}/feature/parse`, { line: 12, filePath: FILE });
    expect(parsed.body).toEqual({ ok: true, parsed: { feature: 'rebend', unbendText: 'ub' }, statement: `rebend(ub)` });
    const edit = { feature: 'rebend', edit: { filePath: FILE, line: 12, column: 2 }, expectedStatement: parsed.body.statement };
    expect((await post(`${base}/apply-feature`, { ...edit, preview: true })).body).toMatchObject({ success: true, preview: `rebend(ub)` });
    const other = { ...edit, unbend: { filePath: FILE, line: 10, column: 14 } };
    expect((await post(`${base}/apply-feature`, { ...other, preview: true })).body).toMatchObject({ success: true, preview: `rebend(ub2)` });
    expect((await post(`${base}/apply-feature`, other)).status).toBe(200);
    expect(routes.relayed[0].spec.edit.rebend).toEqual({ unbend: 0 });
    expect((await routes.written(base, WRITTEN)).split('\n')[11]).toBe(`  rebend(ub2);`);
  });

  it('refuses a malformed row, another file\'s unbend and a statement that changed', async () => {
    routes.currentCode = WRITTEN;
    const base = await routes.serve(fakeServer);
    const target = { filePath: FILE, line: 9, column: 13 };
    expect(await post(`${base}/apply-feature`, { feature: 'unbend', edit: target, bends: [] })).toEqual({
      status: 400,
      body: { error: 'bends must be "all" for every bend of the part, or a list of one or more picked faces {shapeId, index}: the curved faces of the bends' },
    });
    expect(await post(`${base}/apply-feature`, { feature: 'rebend', edit: { ...target, line: 12 }, unbend: { line: 3 } })).toEqual({
      status: 400, body: { error: 'unbend must be the {filePath, line, column} of the unbend() statement to fold back' },
    });
    const crossFile = await post(`${base}/apply-feature`, { feature: 'rebend', edit: { ...target, line: 12 }, unbend: { filePath: '/ws/other.part.js', line: 3 } });
    expect(crossFile.status).toBe(422);
    const stale = await post(`${base}/apply-feature`, { feature: 'unbend', edit: target, expectedStatement: 'unbend(fg.bendFaces(1))' });
    expect(stale.status).toBe(422);
    expect(stale.body.reason).toBe('the statement changed since the dialog opened — re-open it to edit the current code');
    expect(routes.relayed).toEqual([]);
  });
});

describe('the preview routes', () => {
  it('hands the kernel the picked bends, every bend, the fixed face and the edited statement', async () => {
    const base = await routes.serve(fakeServer);
    expect((await post(`${base}/feature-ghost`, { feature: 'unbend', all: true })).status).toBe(200);
    expect(routes.received).toEqual({ feature: 'unbend', bends: [], all: true, fixed: null });
    await post(`${base}/feature-ghost`, {
      feature: 'unbend', bends: [{ shapeId: 's1', index: 4 }], fixed: { shapeId: 's1', index: 0 }, exclude: { filePath: FILE, line: 9 },
    });
    expect(routes.received).toEqual({
      feature: 'unbend', bends: [{ shapeId: 's1', index: 4 }], all: false, fixed: { shapeId: 's1', index: 0 }, exclude: { filePath: FILE, line: 9 },
    });
    await post(`${base}/feature-ghost`, { feature: 'rebend', unbend: { filePath: FILE, line: 9 }, exclude: { filePath: FILE, line: 12 } });
    expect(routes.received).toEqual({ feature: 'rebend', unbend: { filePath: FILE, line: 9 }, exclude: { filePath: FILE, line: 12 } });
    await post(`${base}/feature-ghost`, { feature: 'rebend' });
    expect(routes.received).toEqual({ feature: 'rebend', unbend: null });
  });

  it('refuses a request no unbend or rebend preview is built from', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ feature: 'unbend' }, 'Invalid unbend bends'],
      [{ feature: 'unbend', bends: [{ shapeId: 's1' }] }, 'Invalid unbend bends'],
      [{ feature: 'unbend', all: 'yes' }, 'Invalid all'],
      [{ feature: 'unbend', all: true, op: 'remove' }, 'Invalid op'],
      [{ feature: 'unbend', all: true, fixed: { shapeId: 's1' } }, 'Invalid fixed face'],
      [{ feature: 'unbend', all: true, exclude: { line: 3 } }, 'Invalid exclude reference'],
      [{ feature: 'rebend', unbend: { line: 3 } }, 'Invalid unbend reference'],
    ];
    for (const [body, reason] of cases) {
      routes.received = undefined;
      expect(await post(`${base}/feature-ghost`, body), JSON.stringify(body)).toEqual({ status: 400, body: { success: false, reason } });
      expect(routes.received, JSON.stringify(body)).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Through the real engine.

describe('through the real engine', () => {
  setupOC();
  const located = locatedIn(FILE);

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick (line 5), with a 40 flange up on one edge (line 6). */
  const STAGED = src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { flange, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `const tb = tab()`,
    `flange(40, tb.endEdges(0))`,
  );

  /** Builds {@link STAGED} — with `unbend()` after it (line 7) when `unbent`, and `rebend(ub)` (line 8) when `rebent` —: the scene, the part's solid, the unbend and the rebend. */
  function stage(unbent = false, rebent = false) {
    getSceneManager()!.startScene();
    located(sheetMetal(2), 3, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 4, 0);
    const base = located(tab(), 5, 0) as any;
    located(flange(40, base.endEdges(0)), 6, 0);
    const laid = unbent ? located(unbend(), 7, 0) as unknown as SceneObject : null;
    const folded = rebent ? located(rebend(laid as never), 8, 0) as unknown as SceneObject : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, solid: partSolid(scene), laid, folded };
  }

  /** The scene's one sheet metal solid. */
  function partSolid(scene: Scene): Shape {
    const solids = scene.getAllSceneObjects().filter(obj => !obj.isContainer()).flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    return solids[0];
  }

  /** A pick of the solid's first curved face (its bend's), its first flat one, or its bottom face (the tab's, at z = 0). */
  function facePick(solid: Shape, which: 'bend' | 'flat' | 'bottom' = 'bend') {
    const faces = Explorer.findFacesWrapped(solid);
    const index = faces.findIndex(one => {
      const plane = FaceOps.tryGetPlane(one as Face);
      return which === 'bend' ? plane === null
        : which === 'flat' ? plane !== null
          : plane !== null && Math.abs(Math.abs(plane.normal.z) - 1) < 1e-9 && Math.abs(plane.origin.z) < 1e-9;
    });
    faces.forEach(one => one.dispose());
    expect(index).toBeGreaterThanOrEqual(0);
    return { shapeId: solid.id, index };
  }

  const fakeHost = () => routes.fakeHost(() => {
    throw new Error('the engine host synthesizes');
  });

  it('previews the part laid flat — every bend or the picked one — and says the build\'s refusal', async () => {
    const { scene, solid } = stage();
    const base = await routes.serve(routes.engineHost(fakeHost(), scene, STAGED));
    const all = await post(`${base}/feature-ghost`, { feature: 'unbend', all: true });
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body.solids.length).toBeGreaterThan(0);
    expect(all.body.derived).toEqual({ bendCount: 1 });
    const picked = await post(`${base}/feature-ghost`, { feature: 'unbend', bends: [facePick(solid)] });
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect(picked.body.derived).toEqual({ bendCount: 1 });

    const flat = await post(`${base}/feature-ghost`, { feature: 'unbend', bends: [facePick(solid, 'flat')] });
    expect(flat.status).toBe(422);
    expect(flat.body.reason).toContain('Pick the curved face of a bend.');
    const built = runFluid((STAGED + `unbend(tb.endFaces(0))\n`).replace(`flange, sheetMetal, tab`, `flange, sheetMetal, tab, unbend`));
    const error = built.getAllSceneObjects().map(obj => obj.getError()).find(Boolean)!;
    expect(error.split('\n')[0]).toBe(flat.body.reason.split('\n')[0]);
  });

  it('names the picked bend, writes the unbend the preview showed, and the written file builds it laid flat', async () => {
    const { scene, solid } = stage();
    const base = await routes.serve(routes.engineHost(fakeHost(), scene, STAGED));
    const request = { feature: 'unbend', bends: [facePick(solid)] };
    const text = await routes.previewed(base, request);
    expect(text).toMatch(/^unbend\(\w+\.\w+Faces\(\d*\)\)$/);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`${text}.name('Unbend 1')\n`);
    expect(newCode).toContain(`import { unbend, flange, sheetMetal, tab } from 'fluidcad/sheet-metal'`);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), text).toEqual([]);
    const unbends = built.getAllSceneObjects().filter((obj): obj is Unbend => obj instanceof Unbend);
    expect(unbends).toHaveLength(1);
    expect(unbends[0].getName()).toBe('Unbend 1');
    expect(unbends[0].serialize()).toMatchObject({ bendCount: 1, open: true });
    // Laid flat: the part is as thin as its sheet.
    expect(reach([partSolid(built)], 'Z')).toEqual([0, 2]);
  });

  it('folds the unbend back with rebend(ub), previewed first, the written file building the part as it stood', async () => {
    const standing = reach([stage().solid], 'Z');
    const { scene } = stage(true);
    const code = (STAGED + `unbend()\n`).replace(`flange, sheetMetal, tab`, `flange, sheetMetal, tab, unbend`);
    const base = await routes.serve(routes.engineHost(fakeHost(), scene, code));
    const ghost = await post(`${base}/feature-ghost`, { feature: 'rebend', unbend: { filePath: FILE, line: 7 } });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    const none = await post(`${base}/feature-ghost`, { feature: 'rebend' });
    expect(none).toEqual({ status: 422, body: { success: false, reason: Rebend.nothingToFold().diagnostic } });

    const request = { feature: 'rebend', unbend: { filePath: FILE, line: 7, column: 0 } };
    expect(await routes.previewed(base, request)).toBe(`rebend(ub)`);
    const applied = await post(`${base}/apply-feature`, request);
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`\nconst ub = unbend()\nrebend(ub).name('Rebend 1')\n`);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(built.getAllSceneObjects().filter(obj => obj instanceof Rebend)).toHaveLength(1);
    expect(reach([partSolid(built)], 'Z')).toEqual(standing);
  });

  it('writes every bend with the picked face kept in place, previewed first, and the written file builds it so', async () => {
    const { scene, solid } = stage();
    const base = await routes.serve(routes.engineHost(fakeHost(), scene, STAGED));
    const request = { feature: 'unbend', bends: 'all', fixed: facePick(solid, 'bottom') };
    const ghost = await post(`${base}/feature-ghost`, { feature: 'unbend', all: true, fixed: request.fixed });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    const text = await routes.previewed(base, request);
    expect(text).toMatch(/^unbend\(\)\.fixed\(tb\.\w+Faces\(\d*\)\)$/);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`\n${text}.name('Unbend 1')\n`);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), text).toEqual([]);
    // The tab stays on the XY plane; the flange is laid flat beside it.
    expect(reach([partSolid(built)], 'Z')).toEqual([0, 2]);
    expect(reach([partSolid(built)], 'X')[1]).toBe(100);
  });

  it('reads an applied unbend and rebend back with their sources', async () => {
    const { scene, laid, folded } = stage(true, true);
    const code = (STAGED + `const ub = unbend()\nrebend(ub)\n`).replace(`flange, sheetMetal, tab`, `flange, rebend, sheetMetal, tab, unbend`);
    const base = await routes.serve(routes.engineHost(fakeHost(), scene, code));
    const unbent = await post(`${base}/feature/sources`, { before: { index: scene.getTimelineObjects().indexOf(laid!), type: 'unbend', line: 7, column: 0 } });
    expect(unbent.status, JSON.stringify(unbent.body)).toBe(200);
    expect(unbent.body).toMatchObject({ ok: true, feature: 'unbend', all: true, fixed: null, bends: { kind: 'entities' } });
    expect(unbent.body.bends.entities).toHaveLength(1);
    const rebent = await post(`${base}/feature/sources`, { before: { index: scene.getTimelineObjects().indexOf(folded!), type: 'rebend', line: 8, column: 0 } });
    expect(rebent.status, JSON.stringify(rebent.body)).toBe(200);
    expect(rebent.body).toMatchObject({ ok: true, feature: 'rebend', unbend: { kind: 'sketch', filePath: FILE, line: 7 } });
  });
});
