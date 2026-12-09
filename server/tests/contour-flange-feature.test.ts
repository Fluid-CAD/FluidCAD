// The sheet metal contour flange — `contourFlange(profile)` and
// `contourFlange(profile, edges)` with their chains — written, read back and
// edited by the server: the statement from its options, where it lands and
// what it imports, the rules it brings into a part that states none when it
// starts the part, its parse into the dialog's values, an edit of one option
// with everything else as written, a re-sourced profile and re-picked
// edges, the preview request and the refusals. The transform is exercised
// on code alone; the routes on a fake server, then on a scene the real
// engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import { line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import { ContourFlange } from '../../lib/features/sheet-metal/contour-flange.js';
import { SheetModel } from '../../lib/features/sheet-metal/sheet-model.js';
import type { Solid } from '../../lib/common/solid.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  sheetMetalRulesFromRequest,
  type ApplyFeatureEditSpec,
  type ContourFlangeEdit,
  type ContourFlangeEditOptions,
  type ContourFlangeOptions,
  type SheetMetalRulesOptions,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { renderContourFlangeStatement } from '../src/apply-feature-edit/features/contour-flange.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { edgeBetween, locatedIn, post, ProfileFeatureRoutes, reach, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/bracket.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

/** `<producer>.<accessor>(<index>)`. */
const bucket = (producer: number, accessor: string, index: number): Part =>
  ({ producer, accessor, indices: [index], filterArgs: null });
const sketchAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'sketch', nameHint: 's', bind: true });
const tabAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'tab', nameHint: 'tb', bind: true });

/** The rules a request's `thickness` stands for. */
function rulesOf(thickness: number | string): SheetMetalRulesOptions {
  const rules = sheetMetalRulesFromRequest({ thickness });
  if ('error' in rules) {
    throw new Error(rules.error);
  }
  return rules;
}

/** A contour flange that starts a part, every other option at its default. */
const BASE: ContourFlangeOptions = {
  op: 'add', extent: { kind: 'one', distance: 120 }, side: 'left', radius: null, kFactor: null,
  placement: { kind: 'full' }, miter: true, gap: null, cornerRelief: null,
};
/** A contour flange along edges, every option at its default. */
const ALONG: ContourFlangeOptions = { ...BASE, extent: null };

/** A part that states rules, with a tab (line 10) and the sketch of a profile (line 11). */
const PART = src(
  `import { part, sketch, line } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  tab().name('Tab 1');`,
  `  sketch('yz', () => {`,
  `    line([0, 2], [0, 32]);`,
  `  }).name('Sketch 2');`,
  `});`,
);

/** A part with a parameter block and the sketch of a profile (line 6), stating no rules. */
const NO_RULES = src(
  `import { part, param, sketch, line } from 'fluidcad/core';`,
  ``,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const width = param('Width', 40);`,
  `  sketch('xz', () => {`,
  `    line([0, 0], [width, 0]);`,
  `  }).name('Sketch 1');`,
  `});`,
);

/**
 * A create spec over {@link PART}: one that starts a part from the sketch of
 * line 11, or — `edges` given as the tab's `endEdges` indices — along those
 * edges, each a selector part.
 */
function createSpec(fields: Partial<ContourFlangeEditOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  const tabEdges = fields.edges ?? [];
  const contourFlange: ContourFlangeEditOptions = { ...BASE, ...fields, edges: tabEdges.map((_, at) => at) };
  const along = tabEdges.length > 0;
  return {
    feature: 'contour-flange',
    filePath: FILE,
    contourFlange,
    producers: along ? [sketchAt(11), tabAt(10)] : [sketchAt(11)],
    parts: tabEdges.map(index => bucket(1, 'endEdges', index)),
    imports: [],
    ...extra,
  };
}

describe('writing the contour flange statement', () => {
  it('writes each chain only when it is set, in canonical order', () => {
    const cases: [ContourFlangeOptions, string | null, string][] = [
      [BASE, null, `contourFlange(s).distance(120)`],
      [{ ...BASE, extent: { kind: 'two', distance: 80, distance2: 40 } }, null, `contourFlange(s).distance(80, 40)`],
      [{ ...BASE, extent: { kind: 'symmetric', distance: 'depth' } }, null, `contourFlange(s).distance(depth).symmetric()`],
      [{ ...BASE, side: 'right' }, null, `contourFlange(s).distance(120).side('right')`],
      [{ ...BASE, side: 'center', radius: 1, kFactor: 0.3, op: 'new' }, null, `contourFlange(s).distance(120).side('center').radius(1).kFactor(0.3).new()`],
      [ALONG, 'tb.endEdges(1)', `contourFlange(s, tb.endEdges(1))`],
      [{ ...ALONG, placement: { kind: 'centred', width: 50 } }, 'tb.endEdges(1)', `contourFlange(s, tb.endEdges(1)).width(50)`],
      [{ ...ALONG, placement: { kind: 'end', width: 30, offset: 10 } }, 'e', `contourFlange(s, e).width(30).offset(10, 'end')`],
      [{ ...ALONG, placement: { kind: 'both', start: 10, end: 20 } }, 'e', `contourFlange(s, e).inset(10, 20)`],
      [{ ...ALONG, miter: false, gap: 0.5, cornerRelief: 'round' }, '[a, b]', `contourFlange(s, [a, b]).miter(false).gap(0.5).cornerRelief('round')`],
    ];
    for (const [options, edges, statement] of cases) {
      expect(renderContourFlangeStatement(options, { profile: 's', edges }), statement).toBe(statement);
    }
    expect(renderContourFlangeStatement({ ...BASE, op: 'new' }, { profile: 's', edges: null, rules: 'sm' }))
      .toBe(`contourFlange(s).distance(120).rules(sm).new()`);
  });

  it('writes one that starts a part after its sketch, binds the sketch, names it and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec());
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines[2]).toBe(`import { contourFlange, sheetMetal, tab } from 'fluidcad/sheet-metal';`);
    expect(lines[10]).toBe(`  const s = sketch('yz', () => {`);
    expect(lines).toContain(`  contourFlange(s).distance(120).name('Contour Flange 1');`);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('writes one along the tab\'s edges, one or several, binding the tab', async () => {
    const one = await applyFeatureEdit(PART, createSpec({ ...ALONG, edges: [1] }));
    expect(one.error).toBeUndefined();
    expect(one.newCode).toContain(`  const tb = tab().name('Tab 1');`);
    expect(one.newCode).toContain(`  contourFlange(s, tb.endEdges(1)).name('Contour Flange 1');`);
    const two = await applyFeatureEdit(PART, createSpec({ ...ALONG, edges: [1, 0], placement: { kind: 'both', start: 5, end: 5 } }));
    expect(two.error).toBeUndefined();
    expect(two.newCode).toContain(`  contourFlange(s, [tb.endEdges(1), tb.endEdges(0)]).inset(5, 5).name('Contour Flange 1');`);
  });

  it('numbers the name past the contour flanges the file holds', async () => {
    const first = await applyFeatureEdit(PART, createSpec());
    const second = await applyFeatureEdit(first.newCode, createSpec({ side: 'right' }, { producers: [{ ...sketchAt(11), column: 12 }] }));
    expect(second.error).toBeUndefined();
    expect(second.newCode).toContain(`contourFlange(s).distance(120).side('right').name('Contour Flange 2');`);
  });

  it('refuses a spec that is no contour flange\'s', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ op: 'remove' as never }), 'malformed contour flange edit spec: op must be "add" or "new"'],
      [createSpec({ side: 'up' as never }), 'malformed contour flange edit spec: side must be "left" or "right" or "center"'],
      [createSpec({ extent: null }), 'malformed contour flange edit spec: extent must be {kind: "one"|"symmetric", distance} or {kind: "two", distance, distance2}'],
      [createSpec({ extent: { kind: 'one', distance: 0 } }), 'malformed contour flange edit spec: the distance must be a number greater than 0, or an expression'],
      [createSpec({ extent: { kind: 'two', distance: 0, distance2: 0 } }), 'malformed contour flange edit spec: the two distances must not both be 0'],
      [createSpec({ placement: { kind: 'centred', width: 50 } }), 'malformed contour flange edit spec: a contour flange that starts a part takes no width, mitre, gap or corner relief: those are for edges'],
      [createSpec({ ...ALONG, edges: [1], extent: { kind: 'one', distance: 5 } }), 'malformed contour flange edit spec: along edges a contour flange takes no extent: it runs the length of each edge'],
      [createSpec({ ...ALONG, edges: [1], side: 'right' }), 'malformed contour flange edit spec: along edges a contour flange takes no side: the sheet continues the wall'],
      [createSpec({ ...ALONG, edges: [1], rules: rulesOf(2) }), 'malformed contour flange edit spec: along edges the rules are the part\'s: no thickness is stated with it'],
      [createSpec({ radius: 0 }), 'malformed contour flange edit spec: the bend radius must be a number greater than 0, or an expression'],
      [createSpec({}, { producers: [tabAt(10)] }), 'malformed contour flange edit spec: the profile is no sketch'],
      [createSpec({}, { parts: [bucket(0, 'endEdges', 1)] }), 'malformed contour flange edit spec: every selector part is one of the edges, once'],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

describe('a contour flange that starts a part that states no rules', () => {
  it('writes the rules at the top of the part and the contour flange after its sketch, in one edit', async () => {
    const result = await applyFeatureEdit(NO_RULES, createSpec({ rules: rulesOf(2) }, { producers: [sketchAt(6)] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, param, sketch, line } from 'fluidcad/core';`,
      `import { sheetMetal, contourFlange } from 'fluidcad/sheet-metal';`,
      ``,
      ``,
      `export const bracket = part('Bracket', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2);`,
      `  const s = sketch('xz', () => {`,
      `    line([0, 0], [width, 0]);`,
      `  }).name('Sketch 1');`,
      `  contourFlange(s).distance(120).name('Contour Flange 1');`,
      `});`,
    ));
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('writes no second rules statement where the part states rules', async () => {
    const result = await applyFeatureEdit(PART, createSpec({ rules: rulesOf(3) }));
    expect(result.error).toBeUndefined();
    expect(result.newCode.match(/sheetMetal\(/g)).toHaveLength(1);
  });
});

/** Statements to read and edit; line numbers are the comments' (1-based). */
const WRITTEN = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { sheetMetal, tab, contourFlange } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const sm = sheetMetal(2);`,
  `  const tb = tab().name('Tab 1');`,
  `  const s = sketch('xz', () => {}).name('Sketch 1');`,
  `  const s2 = sketch('yz', () => {}).name('Sketch 2');`,
  `  contourFlange(s).distance(120);`,
  `  const cf = contourFlange(s).distance(80, 40).side("center").radius(r).kFactor(0.4).rules(sm).new().name('Channel'); // the channel`,
  `  contourFlange(s2, tb.endEdges(1)).width(50).offset(10, "end").miter(false).gap(0.5).cornerRelief("round");`,
  `  contourFlange(s2, [tb.endEdges(1), tb.endEdges(0)])`,
  `    .inset(25, 15)`,
  `    .add();`,
  `  contourFlange(s).distance(120).symmetric();`,
  `  contourFlange(s).distance(120).scope(tb);`,
  `  contourFlange(s).side(where).distance(1);`,
  `  contourFlange(s).distance(1, 2).symmetric();`,
  `  contourFlange(...all);`,
  `  contourFlange(s).symmetric();`,
  `});`,
);

/** The parse of a contour flange, every field at what a bare `contourFlange(s)` reads. */
function parsedContourFlange(fields: Record<string, unknown> = {}) {
  return {
    feature: 'contour-flange', op: 'add', profileText: 's', edgeText: null, extent: null, side: 'left',
    radiusText: null, kFactorText: null, placement: { kind: 'full' }, miter: true, gapText: null, cornerRelief: null,
    rulesText: null,
    ...fields,
  };
}

describe('reading the contour flange statement', () => {
  it('reads the arguments and every chain, each value as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedContourFlange({ extent: { kind: 'one', distanceText: '120' } }),
      statement: `contourFlange(s).distance(120)`,
    });
    const channel = await parseFeatureStatement(WRITTEN, 10);
    expect(channel.ok && channel.parsed).toEqual(parsedContourFlange({
      op: 'new', extent: { kind: 'two', distanceText: '80', distance2Text: '40' }, side: 'center',
      radiusText: 'r', kFactorText: '0.4', rulesText: 'sm',
    }));
    const along = await parseFeatureStatement(WRITTEN, 11);
    expect(along.ok && along.parsed).toEqual(parsedContourFlange({
      profileText: 's2', edgeText: 'tb.endEdges(1)', placement: { kind: 'end', widthText: '50', offsetText: '10' },
      miter: false, gapText: '0.5', cornerRelief: 'round',
    }));
    const several = await parseFeatureStatement(WRITTEN, 12);
    expect(several.ok && several.parsed).toEqual(parsedContourFlange({
      profileText: 's2', edgeText: '[tb.endEdges(1), tb.endEdges(0)]', placement: { kind: 'both', startText: '25', endText: '15' },
    }));
    const symmetric = await parseFeatureStatement(WRITTEN, 15);
    expect(symmetric.ok && symmetric.parsed).toEqual(parsedContourFlange({ extent: { kind: 'symmetric', distanceText: '120' } }));
  });

  it('reads back what it writes', async () => {
    const cases: [ContourFlangeOptions, string | null][] = [
      [BASE, null],
      [{ ...BASE, extent: { kind: 'two', distance: 80, distance2: 'back' }, side: 'right', op: 'new' }, null],
      [{ ...BASE, extent: { kind: 'symmetric', distance: 60 }, radius: 1, kFactor: 0.3 }, null],
      [{ ...ALONG, placement: { kind: 'start', width: 30, offset: 'o' }, miter: false, gap: 0.5, cornerRelief: 'closed' }, 'e'],
    ];
    for (const [options, edges] of cases) {
      const code = src(renderContourFlangeStatement(options, { profile: 's', edges }));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok, code).toBe(true);
      const written = parsed.ok ? parsed.parsed as any : null;
      expect(written.edgeText, code).toBe(edges);
      expect(written.side, code).toBe(options.side);
      expect(written.op, code).toBe(options.op);
      expect(written.miter, code).toBe(options.miter);
      expect(written.cornerRelief, code).toBe(options.cornerRelief);
      expect(written.extent?.kind ?? null, code).toBe(options.extent?.kind ?? null);
      expect(written.placement.kind, code).toBe(options.placement.kind);
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [16, 'a contour flange takes no .scope() — edit it in the source'],
      [17, "the .side() argument is not 'left' or 'right' or 'center' — edit it in the source"],
      [18, 'the contour flange chains .symmetric() beside two distances — edit it in the source'],
      [19, 'contourFlange() takes a sketch and, along edges, its edges — edit it in the source'],
      [20, 'the contour flange chains .symmetric() without a .distance() — edit it in the source'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

/** An edit spec of the statement at `line`, every option restated as `fields` give it. */
function editSpec(line: number, fields: Partial<ContourFlangeEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'contour-flange',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, contourFlange: { ...BASE, ...fields } },
    ...extra,
  };
}

describe('editing the contour flange statement', () => {
  const at = (code: string, line: number) => code.split('\n')[line - 1];

  it('changes one option and keeps the profile, the rules, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, {
      op: 'new', extent: { kind: 'two', distance: 80, distance2: 40 }, side: 'right', radius: 'r', kFactor: 0.4,
    }));
    expect(result.error).toBeUndefined();
    expect(at(result.newCode, 10))
      .toBe(`  const cf = contourFlange(s).distance(80, 40).side('right').radius(r).kFactor(0.4).rules(sm).new().name('Channel'); // the channel`);
    expect(result.newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('switches the extent between one distance, two and symmetric', async () => {
    const symmetric = await applyFeatureEdit(WRITTEN, editSpec(9, { extent: { kind: 'symmetric', distance: 120 } }));
    expect(at(symmetric.newCode, 9)).toBe(`  contourFlange(s).distance(120).symmetric();`);
    const two = await applyFeatureEdit(symmetric.newCode, editSpec(9, { extent: { kind: 'two', distance: 60, distance2: 60 } }));
    expect(at(two.newCode, 9)).toBe(`  contourFlange(s).distance(60, 60);`);
  });

  it('edits one along edges: the edge argument kept as written, the width and the corners rewritten', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, { ...ALONG, placement: { kind: 'centred', width: 40 } }));
    expect(result.error).toBeUndefined();
    expect(at(result.newCode, 11)).toBe(`  contourFlange(s2, tb.endEdges(1)).width(40);`);
  });

  it('re-sources the profile to another sketch, and re-picks the edges as a list', async () => {
    const profile = await applyFeatureEdit(WRITTEN, editSpec(9, { profile: { kind: 'sketch', producer: 0 } }, {
      producers: [sketchAt(8, 13)],
    }));
    expect(profile.error).toBeUndefined();
    expect(at(profile.newCode, 9)).toBe(`  contourFlange(s2).distance(120);`);
    const repicked = await applyFeatureEdit(WRITTEN, editSpec(11, { ...ALONG, edges: [0, 1] }, {
      producers: [tabAt(6, 13)],
      parts: [bucket(0, 'endEdges', 2), bucket(0, 'endEdges', 3)],
    }));
    expect(repicked.error).toBeUndefined();
    expect(at(repicked.newCode, 11)).toBe(`  contourFlange(s2, [tb.endEdges(2), tb.endEdges(3)]);`);
  });

  it('rewrites a statement written over several lines as one, .add() left out', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(12, { ...ALONG, miter: false }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  contourFlange(s2, [tb.endEdges(1), tb.endEdges(0)]).miter(false);\n  contourFlange(s).distance(120).symmetric();`);
  });

  it('refuses options of the other form, and a statement it cannot read', async () => {
    const base = await applyFeatureEdit(WRITTEN, editSpec(9, { ...ALONG }));
    expect(base.error).toBe('malformed contour flange edit spec: extent must be {kind: "one"|"symmetric", distance} or {kind: "two", distance, distance2}');
    const along = await applyFeatureEdit(WRITTEN, editSpec(11, { ...BASE }));
    expect(along.error).toBe('malformed contour flange edit spec: along edges a contour flange takes no extent: it runs the length of each edge');
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(16));
    expect(unreadable.error).toBe('a contour flange takes no .scope() — edit it in the source');
  });
});

describe('the kind, name and binding of a contour flange', () => {
  it('is the contour flange dialog kind, named Contour Flange n', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 9)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('contour-flange');
    expect(displayTypeOf('contourFlange', 'contour-flange')).toBe('Contour Flange');
    expect(FeatureNames.chainFor(tree, 'contourFlange', undefined, 'contour-flange')).toBe(`.name('Contour Flange 1')`);
  });

  it('binds as a producer — a later flange picks its endEdges — and as a repeat target', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('contour-flange', 'contourFlange')).toBe(true);
    expect(callees.produces('feature', 'contourFlange')).toBe(true);
    expect(callees.produces('helix', 'contourFlange')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/** The fake engine host: a pick on the tab's solid synthesizes as `tb.endEdges(<index>)`, one part per pick. */
const fakeServer = routes.fakeHost(picks => ({
  producers: [tabAt(10)],
  parts: picks.map(pick => bucket(0, 'endEdges', pick.sub.index)),
}));

const edgePick = (index: number) => ({ kind: 'edge', shapeId: 'tab1', index });
const PROFILE = { filePath: FILE, line: 11, column: 2 };

/** A create request over {@link PART}: starting a part from the sketch of line 11, 120 deep, every option at its default. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'contour-flange', op: 'add', profile: PROFILE, edges: [], extent: { kind: 'one', distance: 120 }, side: 'left',
  radius: null, kFactor: null, placement: { kind: 'full' }, miter: true, gap: null, cornerRelief: null,
  ...fields,
});

beforeEach(() => {
  routes.reset(PART);
});

afterAll(async () => {
  await routes.close();
});

describe('the create route', () => {
  it('previews one that starts a part, then writes it after its sketch, synthesizing nothing', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request())).toBe(`contourFlange(s).distance(120)`);
    expect(routes.relayed).toEqual([]);
    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'contour-flange', filePath: FILE,
      contourFlange: { ...BASE, edges: [] },
      producers: [sketchAt(11)], parts: [],
    });
    expect(await routes.written(base, PART)).toContain(`  contourFlange(s).distance(120).name('Contour Flange 1');`);
  });

  it('takes each extent, each side and a body of its own', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ extent: { kind: 'two', distance: 80, distance2: 40 }, side: 'right' })))
      .toBe(`contourFlange(s).distance(80, 40).side('right')`);
    expect(await routes.previewed(base, request({ extent: { kind: 'symmetric', distance: 100 }, side: 'center', op: 'new', radius: 1 })))
      .toBe(`contourFlange(s).distance(100).symmetric().side('center').radius(1).new()`);
  });

  it('takes edges along a wall: synthesized together as a flange\'s, one or several', async () => {
    const base = await routes.serve(fakeServer);
    const one = request({ edges: [edgePick(1)], extent: null, placement: { kind: 'centred', width: 50 } });
    expect(await routes.previewed(base, one)).toBe(`contourFlange(s, tb.endEdges(1)).width(50)`);
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['flange', [{ shapeId: 'tab1', sub: { type: 'edge', index: 1 } }]],
    ]);
    const two = request({ edges: [edgePick(1), edgePick(0)], extent: null, miter: false, gap: 0.5 });
    expect(await routes.previewed(base, two)).toBe(`contourFlange(s, [tb.endEdges(1), tb.endEdges(0)]).miter(false).gap(0.5)`);
    expect((await post(`${base}/apply-feature`, two)).status).toBe(200);
    expect(await routes.written(base, PART)).toContain(
      `  contourFlange(s, [tb.endEdges(1), tb.endEdges(0)]).miter(false).gap(0.5).name('Contour Flange 1');`);
  });

  it('with a thickness and no rules in the part, previews and writes both statements in one edit', async () => {
    routes.reset(NO_RULES);
    const base = await routes.serve(fakeServer);
    const body = request({ profile: { filePath: FILE, line: 6, column: 2 }, thickness: 2 });
    expect(await routes.previewed(base, body)).toBe(`sheetMetal(2)\ncontourFlange(s).distance(120)`);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const written = await routes.written(base, NO_RULES);
    expect(written).toContain(`  sheetMetal(2);\n  const s = sketch('xz', () => {`);
    expect(written).toContain(`  contourFlange(s).distance(120).name('Contour Flange 1');`);
  });

  it('refuses what no contour flange is made from, before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [request({ profile: { filePath: FILE } }), 'profile must be {filePath, line} of the sketch holding the open profile'],
      [request({ profile: { mode: 'face', shapeId: 'x' } }), 'a contour flange is folded from a sketch, not from a face: profile must be {filePath, line} of the sketch'],
      [request({ edges: [{ kind: 'vertex', shapeId: 'tab1', index: 0 }] }), 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one'],
      [request({ extent: null }), 'extent must be {kind: "one"|"symmetric", distance} or {kind: "two", distance, distance2}'],
      [request({ edges: [edgePick(1)] }), 'along edges a contour flange takes no extent: it runs the length of each edge'],
      [request({ edges: [edgePick(1)], extent: null, thickness: 2 }), 'along edges the thickness is the part\'s rules\': send no thickness'],
      [request({ side: 'up' }), 'side must be "left" or "right" or "center"'],
      [request({ op: 'remove' }), 'op must be "add" or "new"'],
      [request({ thickness: 0 }), 'the thickness must be a number greater than 0, or an expression'],
    ];
    for (const [body, error] of cases) {
      expect(await post(`${base}/apply-feature`, body), error).toEqual({ status: 400, body: { error } });
    }
    expect(routes.synthesized).toEqual([]);
  });
});

describe('the edit route', () => {
  const target = { filePath: FILE, line: 10, column: 13 };
  /** An edit of the channel (line 10 of {@link WRITTEN}), every option restated as it reads. */
  const edit = (fields: Record<string, unknown> = {}) => ({
    feature: 'contour-flange', edit: target,
    op: 'new', extent: { kind: 'two', distance: 80, distance2: 40 }, side: 'center', radius: 'r', kFactor: 0.4,
    placement: { kind: 'full' }, miter: true, gap: null, cornerRelief: null,
    ...fields,
  });
  const channel = (code: string) => code.split('\n')[9];

  beforeEach(() => {
    routes.reset(WRITTEN);
  });

  it('reads a written statement back and edits one option, the rest as written', async () => {
    const base = await routes.serve(fakeServer);
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body.ok).toBe(true);
    const request = edit({ expectedStatement: parsed.body.statement, side: 'left' });
    const expected = `contourFlange(s).distance(80, 40).radius(r).kFactor(0.4).rules(sm).new()`;
    expect((await post(`${base}/apply-feature`, { ...request, preview: true })).body).toMatchObject({ success: true, preview: expected });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    expect(channel(await routes.written(base, WRITTEN))).toBe(`  const cf = ${expected}.name('Channel'); // the channel`);
  });

  it('re-sources the profile to another sketch', async () => {
    const base = await routes.serve(fakeServer);
    const request = edit({ profile: { filePath: FILE, line: 8, column: 13 } });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(channel(await routes.written(base, WRITTEN))).toContain(`const cf = contourFlange(s2).distance(80, 40)`);
  });

  it('re-picks the edges of one along edges against the scene before the statement', async () => {
    // In {@link WRITTEN} the tab is bound at line 6.
    const writtenServer = routes.fakeHost(picks => ({
      producers: [tabAt(6, 13)],
      parts: picks.map(pick => bucket(0, 'endEdges', pick.sub.index)),
    }));
    const base = await routes.serve(writtenServer);
    const before = { index: 6, type: 'contour-flange', line: 11, column: 2 };
    const request = {
      feature: 'contour-flange', edit: { filePath: FILE, line: 11, column: 2 }, before,
      op: 'add', extent: null, side: 'left', radius: null, kFactor: null,
      placement: { kind: 'full' }, miter: true, gap: null, cornerRelief: null, edges: [edgePick(3)],
    };
    expect((await post(`${base}/apply-feature`, { ...request, preview: true })).body.preview).toBe(`contourFlange(s2, tb.endEdges(3))`);
    expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['flange', before]]);
  });

  it('refuses options of the other form and a re-pick without its scene', async () => {
    const base = await routes.serve(fakeServer);
    expect(await post(`${base}/apply-feature`, edit({ edges: [edgePick(1)] }))).toEqual({
      status: 400, body: { error: 'along edges a contour flange takes no extent: it runs the length of each edge' },
    });
    expect(await post(`${base}/apply-feature`, edit({ edges: [edgePick(1)], extent: null, side: 'left' }))).toEqual({
      status: 400, body: { error: 'before is required when an edit re-picks geometry' },
    });
  });
});

describe('the preview route', () => {
  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line: 11 }, edges: [],
    distance: 120, distance2: null, symmetric: false, side: null, radius: null, thickness: null,
    width: null, offset: null, offsetFrom: 'start', inset: null, miter: true, gap: null, cornerRelief: null,
    ...fields,
  });

  it('hands the kernel the request as sent: the profile, the distances, the side and the edges\' options', async () => {
    const base = await routes.serve(fakeServer);
    const answer = await post(`${base}/feature-ghost`, body());
    expect(answer.status).toBe(200);
    expect(routes.received).toEqual(body());
    const full = {
      op: 'new', edges: [edgePick(1), edgePick(0)], distance: null, side: 'right', radius: 1,
      width: 50, offset: 10, offsetFrom: 'end', miter: false, gap: 0.5, cornerRelief: 'round',
    };
    await post(`${base}/feature-ghost`, body(full));
    expect(routes.received).toEqual(body(full));
    await post(`${base}/feature-ghost`, body({ distance: 80, distance2: 40, thickness: 1.5 }));
    expect(routes.received).toEqual(body({ distance: 80, distance2: 40, thickness: 1.5 }));
  });

  it('refuses a request no contour flange preview is built from', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [body({ profile: { filePath: FILE } }), 'Invalid profile reference'],
      [body({ side: 'up' }), 'Invalid side'],
      [body({ op: 'remove' }), 'Invalid op'],
      [body({ edges: 'all' }), 'Invalid contour flange edges'],
      [body({ inset: [1] }), 'Invalid inset'],
      [body({ cornerRelief: 'tear' }), 'Invalid corner relief'],
      [body({ thickness: 0 }), 'Invalid thickness'],
    ];
    for (const [request, reason] of cases) {
      expect(await post(`${base}/feature-ghost`, request), reason).toEqual({ status: 400, body: { success: false, reason } });
    }
  });
});

describe('through the real engine', () => {
  setupOC();
  const located = locatedIn(FILE);

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick (line 5), and an L on the side plane (line 6). */
  const STAGED = src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `tab()`,
    `sketch('yz', () => { line([0, 2], [0, 32]); line([0, 32], [-20, 32]) })`,
  );

  /** Builds {@link STAGED}: the scene, and the base's solid. */
  function stage() {
    located(sheetMetal(2), 3, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 4, 0);
    const base = located(tab(), 5, 0) as unknown as SceneObject;
    located(sketch('yz', () => {
      line([0, 2], [0, 32]);
      line([0, 32], [-20, 32]);
    }), 6, 0);
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, body: base.getShapes().find(shape => shape.isSolid())! };
  }

  it('previews the L along the picked edge, names the edge through its tab and builds the statement it writes', async () => {
    const { scene, body } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const edge = { kind: 'edge', shapeId: body.id, index: edgeBetween(body, [0, 0, 2], [100, 0, 2]) };

    const ghost = await post(`${base}/feature-ghost`, {
      feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line: 6 }, edges: [edge], width: 50,
    });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    expect(ghost.body.derived).toMatchObject({ originX: 0, originY: 0, originZ: 2, alongX: 1, edgeLength: 100, spanStart: 25, spanLength: 50 });

    const create = {
      feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line: 6, column: 0 }, edges: [edge],
      placement: { kind: 'centred', width: 50 },
    };
    const text = await routes.previewed(base, create);
    expect(text).toMatch(/^contourFlange\(s, tb\.\w+Edges\(\d+\)\)\.width\(50\)$/);
    expect((await post(`${base}/apply-feature`, create)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`import { contourFlange, sheetMetal, tab } from 'fluidcad/sheet-metal'`);

    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const flanges = built.getAllSceneObjects().filter((obj): obj is ContourFlange => obj instanceof ContourFlange);
    expect(flanges).toHaveLength(1);
    expect(flanges[0].getName()).toBe('Contour Flange 1');
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(reach(solids, 'Z')).toEqual([0, 32]);
    const model = SheetModel.of(solids[0] as Solid, built);
    expect(SheetModel.isFailure(model) ? model.reason : [model.walls.length, model.bends.length]).toEqual([3, 2]);
  });

  it('previews and writes one that starts a part from the profile, and the engine refuses a closed one in its words', async () => {
    const { scene } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const ghost = await post(`${base}/feature-ghost`, {
      feature: 'contour-flange', op: 'new', profile: { filePath: FILE, line: 6 }, distance: 40, side: 'right',
    });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    const closed = await post(`${base}/feature-ghost`, {
      feature: 'contour-flange', op: 'add', profile: { filePath: FILE, line: 4 }, distance: 40,
    });
    expect(closed).toEqual({ status: 422, body: { success: false, reason: 'contourFlange() needs an open profile.', surface: true } });

    const create = { ...request({ profile: { filePath: FILE, line: 6, column: 0 }, extent: { kind: 'one', distance: 40 }, op: 'new' }) };
    expect(await routes.previewed(base, create)).toBe(`contourFlange(s).distance(40).new()`);
    expect((await post(`${base}/apply-feature`, create)).status).toBe(200);
    const built = runFluid(await routes.written(base, STAGED));
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(built.getAllSceneObjects().filter(obj => obj instanceof ContourFlange)).toHaveLength(1);
  });
});
