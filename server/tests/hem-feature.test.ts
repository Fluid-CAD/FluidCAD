// The sheet metal hem — `hem(length, edges)`, `hem(edges)` for a roll, and
// its chains — written, read back and edited by the server: the statement
// from its options for each of the four types, where it lands and what it
// imports, its parse into the dialog's values, an edit of one option with
// everything else as written, re-picked edges, a hem switched to a roll and
// back, the preview request and the refusals. The transform is exercised on
// code alone; the routes on a fake server, then on a scene the real engine
// built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import hem from '../../lib/core/sheet-metal/hem.js';
import { line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import { Hem } from '../../lib/features/sheet-metal/hem.js';
import { HemSections } from '../../lib/oc/sheet-metal/hem-section.js';
import { SheetMetalRules } from '../../lib/features/sheet-metal/rules.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  HEM_POSITIONS,
  HEM_TYPES,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type HemEdit,
  type HemEditOptions,
  type HemOptions,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { renderHemStatement } from '../src/apply-feature-edit/features/hem.ts';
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
/** `<producer>.<accessor>()`: the whole bucket. */
const wholeBucket = (producer: number, accessor: string): Part =>
  ({ producer, accessor, indices: null, filterArgs: null });
const tabAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'tab', nameHint: 'tb', bind: true });
const hemAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'hem', nameHint: 'hm', bind: true });

/** The options a dialog left alone: a closed hem, inside, on the whole edge. */
const DEFAULTS: HemOptions = {
  type: 'closed', gap: null, radius: null, angle: null, flip: false, position: 'inside',
  kFactor: null, placement: { kind: 'full' }, relief: null, miter: true,
};

/** A part that states rules, with an unnamed tab (line 10) and a plane (line 11). */
const PART = src(
  `import { part, sketch, plane } from 'fluidcad/core';`,
  `import { rect } from 'fluidcad/shapes';`,
  `import { sheetMetal, tab } from 'fluidcad/sheet-metal';`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 60);`,
  `  }).name('Sketch 1');`,
  `  tab().name('Tab 1');`,
  `  const p = plane('xy', 30).name('Plane 1');`,
  `});`,
);

/** A create spec over {@link PART}: a closed hem 8 long on the tab's `endEdges(1)`. */
function createSpec(fields: Partial<HemEditOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'hem',
    filePath: FILE,
    hem: { ...DEFAULTS, edges: [0], length: 8, ...fields },
    producers: [tabAt(10)],
    parts: [bucket(0, 'endEdges', 1)],
    imports: [],
    ...extra,
  };
}

/** The line the hem is written on, after the plane. */
const writtenLine = (code: string) => code.split('\n')[11];

describe('the hem vocabulary', () => {
  it('is the engine\'s: its types and positions in its order, the default first', () => {
    expect(HEM_TYPES).toEqual(HemSections.TYPES);
    expect(HEM_POSITIONS).toEqual(HemSections.POSITIONS);
  });
});

describe('writing the hem statement', () => {
  const texts = { edge: 'tb.endEdges(1)', length: '8' };
  const written = (fields: Partial<HemOptions>, over: Partial<Parameters<typeof renderHemStatement>[1]> = {}) =>
    renderHemStatement({ ...DEFAULTS, ...fields }, { ...texts, ...over });

  it('writes the length and the edge alone for a closed hem, and the edges alone for a roll', () => {
    expect(written({})).toBe(`hem(8, tb.endEdges(1))`);
    expect(written({ type: 'open' })).toBe(`hem(8, tb.endEdges(1)).type('open')`);
    expect(written({ type: 'teardrop' })).toBe(`hem(8, tb.endEdges(1)).type('teardrop')`);
    expect(written({ type: 'rolled', radius: 2 }, { length: null })).toBe(`hem(tb.endEdges(1)).type('rolled').radius(2)`);
  });

  it('writes each chained option', () => {
    const cases: [Partial<HemOptions>, string][] = [
      [{ type: 'open', gap: 1 }, `.type('open').gap(1)`],
      [{ type: 'teardrop', radius: 1.5, gap: 0.5 }, `.type('teardrop').gap(0.5).radius(1.5)`],
      [{ type: 'rolled', radius: 'r', angle: 200 }, `.type('rolled').radius(r).angle(200)`],
      [{ type: 'rolled', angle: 270 }, `.type('rolled').angle(270)`],
      [{ flip: true }, `.flip()`],
      [{ position: 'outside' }, `.position('outside')`],
      [{ position: 'inside' }, ``],
      [{ kFactor: 0.4 }, `.kFactor(0.4)`],
      [{ kFactor: 'k' }, `.kFactor(k)`],
      [{ miter: false }, `.miter(false)`],
      [{ miter: true }, ``],
    ];
    for (const [fields, chain] of cases) {
      expect(written(fields), chain).toBe(`hem(8, tb.endEdges(1))${chain}`);
    }
  });

  it('writes each width placement and relief as the flange does', () => {
    const cases: [Partial<HemOptions>, string][] = [
      [{ placement: { kind: 'centred', width: 50 } }, `.width(50)`],
      [{ placement: { kind: 'start', width: 50, offset: 10 } }, `.width(50).offset(10)`],
      [{ placement: { kind: 'end', width: 50, offset: 10 } }, `.width(50).offset(10, 'end')`],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, `.inset(25, 15)`],
      [{ relief: { type: 'tear', depth: null, width: null } }, `.relief('tear')`],
      [{ relief: { type: 'obround', depth: 1, width: 2 } }, `.relief('obround', { depth: 1, width: 2 })`],
      [{ relief: { type: 'rectangle', depth: null, width: 2 } }, `.relief('rectangle', { width: 2 })`],
    ];
    for (const [fields, chain] of cases) {
      expect(written(fields), chain).toBe(`hem(8, tb.endEdges(1))${chain}`);
    }
  });

  it('writes the chains in canonical order, a kept .rules() last', () => {
    const everything: HemOptions = {
      type: 'teardrop', gap: 0.5, radius: 1.5, angle: 200, flip: true, position: 'outside', kFactor: 0.4,
      placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 2 }, miter: false,
    };
    expect(renderHemStatement(everything, { ...texts, rules: 'sm' })).toBe(
      `hem(8, tb.endEdges(1)).type('teardrop').gap(0.5).radius(1.5).angle(200).flip().position('outside').kFactor(0.4)`
      + `.width(50).offset(10, 'end').miter(false).relief('obround', { depth: 1, width: 2 }).rules(sm)`,
    );
  });

  it('writes it at the end of the part, named, binds the tab it folds and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec());
    expect(result.error).toBeUndefined();
    const before = PART.split('\n');
    expect(result.newCode.split('\n')).toEqual([
      ...before.slice(0, 2),
      `import { hem, sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ...before.slice(3, 9),
      `  const tb = tab().name('Tab 1');`,
      before[10],
      `  hem(8, tb.endEdges(1)).name('Hem 1');`,
      ...before.slice(11),
    ]);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('writes each type, its options, and a variable the dialog declared for a value before the statement', async () => {
    const cases: [Partial<HemEditOptions>, string][] = [
      [{}, `  hem(8, tb.endEdges(1)).name('Hem 1');`],
      [{ type: 'open', gap: 1 }, `  hem(8, tb.endEdges(1)).type('open').gap(1).name('Hem 1');`],
      [{ type: 'teardrop', radius: 1.5, gap: 0.5 }, `  hem(8, tb.endEdges(1)).type('teardrop').gap(0.5).radius(1.5).name('Hem 1');`],
      [{ type: 'rolled', length: null, radius: 2, angle: 200 }, `  hem(tb.endEdges(1)).type('rolled').radius(2).angle(200).name('Hem 1');`],
      [{ flip: true, position: 'outside' }, `  hem(8, tb.endEdges(1)).flip().position('outside').name('Hem 1');`],
      [{ kFactor: 0.4, miter: false }, `  hem(8, tb.endEdges(1)).kFactor(0.4).miter(false).name('Hem 1');`],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, `  hem(8, tb.endEdges(1)).inset(25, 15).name('Hem 1');`],
      [{ relief: { type: 'tear', depth: null, width: null } }, `  hem(8, tb.endEdges(1)).relief('tear').name('Hem 1');`],
      [{ length: 'len * 2' }, `  hem(len * 2, tb.endEdges(1)).name('Hem 1');`],
      [{ type: 'rolled', length: null, radius: 'r', angle: 'a' }, `  hem(tb.endEdges(1)).type('rolled').radius(r).angle(a).name('Hem 1');`],
    ];
    for (const [fields, statement] of cases) {
      const result = await applyFeatureEdit(PART, createSpec(fields));
      expect(result.error, statement).toBeUndefined();
      expect(writtenLine(result.newCode), statement).toBe(statement);
    }
    const declared = await applyFeatureEdit(PART, createSpec({ length: 'fold' }, { newVariables: [{ name: 'fold', initializer: '8' }] }));
    expect(declared.newCode.split('\n').slice(11, 13)).toEqual([
      `  const fold = 8;`,
      `  hem(fold, tb.endEdges(1)).name('Hem 1');`,
    ]);
  });

  it('writes several edges as a list, an outline picked whole as its accessor, and a hem on an earlier hem\'s edge through that hem', async () => {
    const two = await applyFeatureEdit(PART, createSpec({ edges: [0, 1] }, { parts: [bucket(0, 'endEdges', 1), bucket(0, 'endEdges', 0)] }));
    expect(two.error).toBeUndefined();
    expect(writtenLine(two.newCode)).toBe(`  hem(8, [tb.endEdges(1), tb.endEdges(0)]).name('Hem 1');`);

    const outline = await applyFeatureEdit(PART, createSpec({ miter: false }, { parts: [wholeBucket(0, 'endEdges')] }));
    expect(outline.error).toBeUndefined();
    expect(writtenLine(outline.newCode)).toBe(`  hem(8, tb.endEdges()).miter(false).name('Hem 1');`);

    const first = await applyFeatureEdit(PART, createSpec());
    const second = await applyFeatureEdit(first.newCode, createSpec({ type: 'rolled', length: null, radius: 2 }, {
      producers: [hemAt(12)],
      parts: [bucket(0, 'endEdges', 0)],
    }));
    expect(second.error).toBeUndefined();
    expect(second.newCode.split('\n').slice(11, 13)).toEqual([
      `  const hm = hem(8, tb.endEdges(1)).name('Hem 1');`,
      `  hem(hm.endEdges(0)).type('rolled').radius(2).name('Hem 2');`,
    ]);
  });

  it('refuses a spec that is no hem\'s', async () => {
    const malformed = 'malformed hem edit spec';
    const roll: Partial<HemEditOptions> = { type: 'rolled', length: null };
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec({}, { hem: undefined }), malformed],
      [createSpec({ type: 'flat' as never }), `${malformed}: type must be "closed" or "open" or "teardrop" or "rolled"`],
      [createSpec({ position: 'middle' as never }), `${malformed}: position must be "inside" or "outside"`],
      [createSpec({ flip: 'yes' as never }), `${malformed}: flip must be a boolean`],
      [createSpec({ miter: 'no' as never }), `${malformed}: miter must be a boolean`],
      [createSpec({ type: 'rolled', radius: 2 }), `${malformed}: a rolled hem takes no length`],
      [createSpec({ length: null }), `${malformed}: a hem needs a length`],
      [createSpec({ type: 'teardrop', length: null }), `${malformed}: a hem needs a length`],
      [createSpec({ ...roll, gap: 1 }), `${malformed}: a rolled hem takes no gap: a closed, open or teardrop hem does`],
      [createSpec({ radius: 1 }), `${malformed}: a closed hem takes no radius: a teardrop or rolled hem does`],
      [createSpec({ type: 'open', radius: 1 }), `${malformed}: an open hem takes no radius: a teardrop or rolled hem does`],
      [createSpec({ type: 'teardrop', angle: 200 }), `${malformed}: a teardrop hem takes no angle: a rolled hem does`],
      [createSpec({ angle: 200 }), `${malformed}: a closed hem takes no angle: a rolled hem does`],
      [createSpec({ gap: 0 }), `${malformed}: the gap must be a number greater than 0, or an expression`],
      [createSpec({ type: 'open', gap: -1 }), `${malformed}: the gap must be a number greater than 0, or an expression`],
      [createSpec({ type: 'teardrop', radius: 0 }), `${malformed}: the radius must be a number greater than 0, or an expression`],
      [createSpec({ ...roll, radius: 2, angle: 180 }), `${malformed}: the angle must be a number more than 180 and less than 360, or an expression`],
      [createSpec({ ...roll, radius: 2, angle: 360 }), `${malformed}: the angle must be a number more than 180 and less than 360, or an expression`],
      [createSpec({ kFactor: 1.5 }), `${malformed}: the K-factor must be a number from 0 to 1, or an expression`],
      [createSpec({ length: 0 }), `${malformed}: the length must be a number greater than 0, or an expression`],
      [createSpec({ edges: [] }), `${malformed}: edges must be a list of one or more selector parts`],
      [createSpec({ edges: [1] }), `${malformed}: every selector part is one of the edges, once`],
      [createSpec({ edges: [0, 0] }), `${malformed}: every selector part is one of the edges, once`],
      [createSpec({ placement: { kind: 'centred', width: 0 } }), `${malformed}: the width must be a number greater than 0, or an expression`],
      [createSpec({ relief: { type: 'tear', depth: 1, width: null } }), `${malformed}: a tear relief takes no depth and no width`],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

/** Hems written by hand in several shapes (lines 8 to 28). */
const WRITTEN = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { sheetMetal, tab, hem } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const sm = sheetMetal(2);`,
  `  sketch('xy', () => {}).name('Sketch 1');`,
  `  const tb = tab().name('Tab 1');`,
  `  hem(8, tb.endEdges(1));`,
  `  const hm = hem(len, tb.endEdges(0)).type("teardrop").radius(r).gap(0.5).flip().position("outside").kFactor(0.4).width(50).offset(10, "end").relief("obround", { depth: 1, width: w / 2 }).miter(false).rules(sm).name('Lip'); // the lip`,
  `  hem(tb.startEdges(0)).type('rolled').radius(2).angle(200);`,
  `  hem(8, tb.endEdges(2))`,
  `    .gap(1)`,
  `    .type('open')`,
  `    .inset(5, 5);`,
  `  hem(8, [tb.endEdges(1), tb.endEdges(2)]).name('Pair');`,
  `  hem(8, tb.endEdges(1)).from('outer');`,
  `  hem(8, tb.endEdges(1)).upTo(p);`,
  `  hem(8, tb.endEdges(1)).cornerRelief('round');`,
  `  hem(8, tb.endEdges(1)).new();`,
  `  hem(8, tb.endEdges(1)).add();`,
  `  hem(8, tb.endEdges(1)).remove();`,
  `  hem(8, tb.endEdges(1)).scope(tb);`,
  `  hem();`,
  `  hem(8, e, 3);`,
  `  hem(8, ...edges);`,
  `  hem(8, tb.endEdges(1)).type(kind);`,
  `  hem(8, tb.endEdges(1)).position('middle');`,
  `  hem(8, tb.endEdges(1)).name('Ear').flip();`,
  `  hem(8, tb.endEdges(3)).type('rolled').radius(2);`,
  `});`,
);

const parsedHem = (fields: Record<string, unknown> = {}) => ({
  feature: 'hem', edgeText: 'tb.endEdges(1)', lengthText: '8', type: 'closed', gapText: null, radiusText: null, angleText: null,
  flip: false, position: 'inside', kFactorText: null, placement: { kind: 'full' }, relief: null, miter: true, rulesText: null, ...fields,
});

/** The lip on line 9 of {@link WRITTEN}, as it reads. */
const LIP_PARSED = parsedHem({
  edgeText: 'tb.endEdges(0)', lengthText: 'len', type: 'teardrop', radiusText: 'r', gapText: '0.5', flip: true,
  position: 'outside', kFactorText: '0.4', placement: { kind: 'end', widthText: '50', offsetText: '10' },
  relief: { type: 'obround', depthText: '1', widthText: 'w / 2' }, miter: false, rulesText: 'sm',
});

describe('reading the hem statement', () => {
  it('reads each type with its arguments and every chain, each value as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 8)).toEqual({ ok: true, parsed: parsedHem(), statement: `hem(8, tb.endEdges(1))` });
    const lip = await parseFeatureStatement(WRITTEN, 9);
    expect(lip.ok && lip.parsed).toEqual(LIP_PARSED);
    const roll = await parseFeatureStatement(WRITTEN, 10);
    expect(roll.ok && roll.parsed).toEqual(parsedHem({
      edgeText: 'tb.startEdges(0)', lengthText: null, type: 'rolled', radiusText: '2', angleText: '200',
    }));
    // Over several lines, the chains in another order.
    const open = await parseFeatureStatement(WRITTEN, 11);
    expect(open.ok && open.parsed).toEqual(parsedHem({
      edgeText: 'tb.endEdges(2)', type: 'open', gapText: '1', placement: { kind: 'both', startText: '5', endText: '5' },
    }));
    const pair = await parseFeatureStatement(WRITTEN, 15);
    expect(pair.ok && pair.parsed).toEqual(parsedHem({ edgeText: '[tb.endEdges(1), tb.endEdges(2)]' }));
  });

  it('reads back every statement it writes, of each type', async () => {
    const cases: [Partial<HemOptions>, string | null, Record<string, unknown>][] = [
      [{}, '8', {}],
      [{ type: 'open', gap: 1 }, '8', { type: 'open', gapText: '1' }],
      [{ type: 'teardrop', radius: 1.5, gap: 'g' }, '8', { type: 'teardrop', radiusText: '1.5', gapText: 'g' }],
      [{ type: 'rolled', radius: 2, angle: 270 }, null, { type: 'rolled', lengthText: null, radiusText: '2', angleText: '270' }],
      [{ flip: true, position: 'outside', kFactor: 'k' }, '8', { flip: true, position: 'outside', kFactorText: 'k' }],
      [{ placement: { kind: 'centred', width: 50 } }, '8', { placement: { kind: 'centred', widthText: '50' } }],
      [{ placement: { kind: 'start', width: 50, offset: 10 } }, '8', { placement: { kind: 'start', widthText: '50', offsetText: '10' } }],
      [{ placement: { kind: 'end', width: 50, offset: 10 } }, '8', { placement: { kind: 'end', widthText: '50', offsetText: '10' } }],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, '8', { placement: { kind: 'both', startText: '25', endText: '15' } }],
      [{ relief: { type: 'obround', depth: 1, width: null } }, '8', { relief: { type: 'obround', depthText: '1', widthText: null } }],
      [{ relief: { type: 'tear', depth: null, width: null } }, '8', { relief: { type: 'tear', depthText: null, widthText: null } }],
      [{ miter: false }, '8', { miter: false }],
    ];
    for (const [fields, length, read] of cases) {
      const code = src(renderHemStatement({ ...DEFAULTS, ...fields }, { edge: 'tb.endEdges(1)', length }));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedHem(read));
    }
    const kept = await parseFeatureStatement(src(renderHemStatement(DEFAULTS, { edge: 'e', length: '8', rules: 'sm' })), 1);
    expect(kept.ok && kept.parsed).toEqual(parsedHem({ edgeText: 'e', rulesText: 'sm' }));
  });

  it('reads a statement the build refuses — a roll given a length — as written, so an edit can mend it', async () => {
    const parsed = await parseFeatureStatement(WRITTEN, 29);
    expect(parsed.ok && parsed.parsed).toEqual(parsedHem({ edgeText: 'tb.endEdges(3)', type: 'rolled', radiusText: '2' }));
  });

  it('refuses the chains a hem does not take and the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [16, 'a hem takes no .from() — edit it in the source'],
      [17, 'a hem takes no .upTo() — edit it in the source'],
      [18, 'a hem takes no .cornerRelief() — edit it in the source'],
      [19, 'a hem takes no .new() — edit it in the source'],
      [20, 'a hem takes no .add() — edit it in the source'],
      [21, 'a hem takes no .remove() — edit it in the source'],
      [22, 'a hem takes no .scope() — edit it in the source'],
      [23, 'hem() takes a length and its edges, or its edges alone for a roll — edit it in the source'],
      [24, 'hem() takes a length and its edges, or its edges alone for a roll — edit it in the source'],
      [25, 'hem() takes a length and its edges, or its edges alone for a roll — edit it in the source'],
      [26, `the .type() argument is not 'closed' or 'open' or 'teardrop' or 'rolled' — edit it in the source`],
      [27, `the .position() argument is not 'inside' or 'outside' — edit it in the source`],
      [28, 'a .flip() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
    ];
    for (const [at, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, at), `line ${at}`).toEqual({ ok: false, reason });
    }
    const more: [string, string][] = [
      [`hem(8, e).gap();`, 'the .gap() argument is not a plain number or expression — edit it in the source'],
      [`hem(e).type('rolled').angle('a', 2);`, 'the .angle() argument is not a plain number or expression — edit it in the source'],
      [`hem(8, e).relief(kind);`, `the .relief() type is not 'rectangle' or 'obround' or 'tear' — edit it in the source`],
      [`hem(8, e).offset(10);`, 'the hem chains .offset() without a .width() — edit it in the source'],
      [`hem(8, e).inset(5, 5).width(20);`, 'the hem chains .inset() beside .width() or .offset() — edit it in the source'],
      [`hem(8, e).miter('off');`, 'the .miter() argument is not true or false — edit it in the source'],
      [`hem(8, e).flip(true);`, 'the .flip() chain has arguments the dialog cannot edit'],
      [`hem(8, e).rules();`, 'the .rules() chain takes the one rules statement — edit it in the source'],
      [`hem(8, e).gap(1).gap(2);`, 'the statement chains .gap() twice'],
    ];
    for (const [statement, reason] of more) {
      expect(await parseFeatureStatement(src(statement), 1), statement).toEqual({ ok: false, reason });
    }
  });
});

/** The options line 9 of {@link WRITTEN} reads as, restated as an edit sends them. */
const LIP: HemOptions = {
  type: 'teardrop', gap: 0.5, radius: 'r', angle: null, flip: true, position: 'outside', kFactor: 0.4,
  placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 'w / 2' }, miter: false,
};

function editSpec(at: number, fields: Partial<HemEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'hem',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line: at, column: 0, hem: { ...DEFAULTS, ...fields } },
    ...extra,
  };
}

describe('editing the hem statement', () => {
  /** The lines of `after` that differ from `before`'s, by index. */
  const changed = (before: string, after: string): number[] => {
    const a = before.split('\n');
    const b = after.split('\n');
    expect(b.length).toBe(a.length);
    return a.flatMap((text, i) => (text === b[i] ? [] : [i + 1]));
  };
  const lineOf = (code: string, at: number) => code.split('\n')[at - 1];

  it('changes one option and keeps the edges, the length, the rules, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(9, { ...LIP, flip: false }));
    expect(result.error).toBeUndefined();
    expect(changed(WRITTEN, result.newCode)).toEqual([9]);
    expect(lineOf(result.newCode, 9)).toBe(
      `  const hm = hem(len, tb.endEdges(0)).type('teardrop').gap(0.5).radius(r).position('outside').kFactor(0.4)`
      + `.width(50).offset(10, 'end').miter(false).relief('obround', { depth: 1, width: w / 2 }).rules(sm).name('Lip'); // the lip`,
    );
  });

  it('takes options away again: back to a closed hem, the rules and the name left as written', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(9));
    expect(result.error).toBeUndefined();
    expect(lineOf(result.newCode, 9)).toBe(`  const hm = hem(len, tb.endEdges(0)).rules(sm).name('Lip'); // the lip`);
  });

  it('adds a chain to a bare hem and takes it away again, and replaces or keeps the length', async () => {
    const flipped = await applyFeatureEdit(WRITTEN, editSpec(8, { flip: true }));
    expect(changed(WRITTEN, flipped.newCode)).toEqual([8]);
    expect(lineOf(flipped.newCode, 8)).toBe(`  hem(8, tb.endEdges(1)).flip();`);
    expect((await applyFeatureEdit(flipped.newCode, editSpec(8))).newCode).toBe(WRITTEN);
    const replaced = await applyFeatureEdit(WRITTEN, editSpec(8, { length: 'len / 2', type: 'open' }));
    expect(lineOf(replaced.newCode, 8)).toBe(`  hem(len / 2, tb.endEdges(1)).type('open');`);
  });

  it('turns a closed hem into a roll, its length dropped, and a roll back into a hem with the length the edit gives', async () => {
    const rolled = await applyFeatureEdit(WRITTEN, editSpec(8, { type: 'rolled', radius: 2 }));
    expect(rolled.error).toBeUndefined();
    expect(changed(WRITTEN, rolled.newCode)).toEqual([8]);
    expect(lineOf(rolled.newCode, 8)).toBe(`  hem(tb.endEdges(1)).type('rolled').radius(2);`);

    const closed = await applyFeatureEdit(WRITTEN, editSpec(10, { length: 6 }));
    expect(closed.error).toBeUndefined();
    expect(lineOf(closed.newCode, 10)).toBe(`  hem(6, tb.startEdges(0));`);
    const teardrop = await applyFeatureEdit(WRITTEN, editSpec(10, { type: 'teardrop', length: 'len', radius: 1.5 }));
    expect(lineOf(teardrop.newCode, 10)).toBe(`  hem(len, tb.startEdges(0)).type('teardrop').radius(1.5);`);

    // A roll the build refuses for its length is mended by an edit that keeps it a roll.
    const mended = await applyFeatureEdit(WRITTEN, editSpec(29, { type: 'rolled', radius: 2 }));
    expect(lineOf(mended.newCode, 29)).toBe(`  hem(tb.endEdges(3)).type('rolled').radius(2);`);
  });

  it('re-picks the edges: the new selector in place of the argument, its producer bound', async () => {
    const code = src(
      `import { tab, hem } from 'fluidcad/sheet-metal';`,
      `tab().name('Tab 1');`,
      `const lid = tab();`,
      `hem(8, lid.endEdges(1)).flip().name('Lip');`,
    );
    const spec = editSpec(4, { flip: true, edges: [0] }, { producers: [tabAt(2, 0)], parts: [bucket(0, 'startEdges', 2)] });
    const result = await applyFeatureEdit(code, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(1, 4)).toEqual([
      `const tb = tab().name('Tab 1');`,
      `const lid = tab();`,
      `hem(8, tb.startEdges(2)).flip().name('Lip');`,
    ]);
    const list = await applyFeatureEdit(WRITTEN, editSpec(15, { edges: [0, 1] }, {
      producers: [tabAt(7, 13)], parts: [bucket(0, 'endEdges', 0), wholeBucket(0, 'startEdges')],
    }));
    expect(list.error).toBeUndefined();
    expect(lineOf(list.newCode, 15)).toBe(`  hem(8, [tb.endEdges(0), tb.startEdges()]).name('Pair');`);
  });

  it('rewrites a statement written over several lines as one', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, { type: 'open', gap: 1.5, placement: { kind: 'both', start: 5, end: 5 } }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  hem(8, tb.endEdges(2)).type('open').gap(1.5).inset(5, 5);\n  hem(8, [tb.endEdges(1), tb.endEdges(2)]).name('Pair');`);
  });

  it('refuses a stale statement, another kind of statement, a bad option, a length it cannot write and a statement it cannot read', async () => {
    const malformed = 'malformed hem edit spec';
    const stale = await applyFeatureEdit(WRITTEN, editSpec(8, {}, {
      edit: { line: 8, column: 0, hem: { ...DEFAULTS }, expectedStatement: 'hem(6, tb.endEdges(1))' },
    }));
    expect(stale).toEqual({ newCode: WRITTEN, error: 'the statement changed since the dialog opened — re-open it to edit the current code' });
    const other = await applyFeatureEdit(WRITTEN, editSpec(7));
    expect(other.error).toMatch(/the statement at line 7 is a tab, expected a hem/);
    const cases: [number, Partial<HemEdit>, string][] = [
      [8, { type: 'flat' as never }, `${malformed}: type must be "closed" or "open" or "teardrop" or "rolled"`],
      [8, { length: 0 }, `${malformed}: the length must be a number greater than 0, or an expression`],
      [8, { type: 'rolled', length: 8 }, `${malformed}: a rolled hem takes no length`],
      [8, { radius: 2 }, `${malformed}: a closed hem takes no radius: a teardrop or rolled hem does`],
      [8, { edges: [0] }, `${malformed}: every selector part is one of the edges, once`],
      [8, { edges: [] }, `${malformed}: edges must be a list of one or more selector parts`],
      // A roll has no length to keep.
      [10, {}, `${malformed}: a hem needs a length`],
      [10, { type: 'open', gap: 1 }, `${malformed}: a hem needs a length`],
    ];
    for (const [at, fields, error] of cases) {
      expect(await applyFeatureEdit(WRITTEN, editSpec(at, fields)), error).toEqual({ newCode: WRITTEN, error });
    }
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(22));
    expect(unreadable.error).toBe('a hem takes no .scope() — edit it in the source');
  });
});

describe('the kind, name and binding of a hem', () => {
  it('is the hem dialog kind, named Hem n', async () => {
    expect(displayTypeOf('hem', 'hem')).toBe('Hem');
    const tree = (await getJavaScriptParser()).parse(PART);
    expect(FeatureNames.chainFor(tree, 'hem', undefined, 'hem')).toBe(`.name('Hem 1')`);
    const written = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(written, splitLines(WRITTEN), 8)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('hem');
  });

  it('binds as a producer — a later hem or flange picks its endEdges — and as a repeat target', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('hem', 'hem')).toBe(true);
    expect(callees.produces('feature', 'hem')).toBe(true);
    expect(callees.produces('helix', 'hem')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * The fake engine host: a pick on the tab's solid synthesizes as
 * `tb.endEdges(<index>)` or `tb.sideFaces(<index>)`, one part per pick.
 */
const fakeServer = routes.fakeHost(picks => ({
  producers: [tabAt(10)],
  parts: picks.map(pick => bucket(0, pick.sub.type === 'edge' ? 'endEdges' : 'sideFaces', pick.sub.index)),
}));

/** The fake engine host over {@link PART} for a picked outline: its four edges synthesize as the tab's whole bucket. */
const outlineServer = routes.fakeHost(picks => ({
  producers: [tabAt(10)],
  parts: picks.length === 4 ? [wholeBucket(0, 'endEdges')] : picks.map(pick => bucket(0, 'endEdges', pick.sub.index)),
}));

const edgePick = (index: number) => ({ kind: 'edge', shapeId: 'tab1', index });
const facePick = (index: number) => ({ kind: 'face', shapeId: 'tab1', index });

/** A create request over {@link PART}: a closed hem 8 long on the picked edge 1, every option at its default. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'hem', edges: [edgePick(1)], length: 8, type: 'closed', gap: null, radius: null, angle: null,
  flip: false, position: 'inside', kFactor: null, placement: { kind: 'full' }, relief: null, miter: true,
  ...fields,
});
/** A roll's request: no length. */
const roll = (fields: Record<string, unknown> = {}) => request({ type: 'rolled', length: null, radius: 2, ...fields });

const EDGES_SHAPE = 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one';

beforeEach(() => {
  routes.reset(PART);
});

afterAll(async () => {
  await routes.close();
});

describe('the create route', () => {
  it('previews the statement, then writes it at the end of the part', async () => {
    const base = await routes.serve(fakeServer);
    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `hem(8, tb.endEdges(1))` } });
    expect(routes.relayed).toEqual([]);
    // The edges are synthesized together, by the flange's kind: a whole outline names its accessor.
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['flange', [{ shapeId: 'tab1', sub: { type: 'edge', index: 1 } }]],
    ]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'hem',
      filePath: FILE,
      hem: { ...DEFAULTS, edges: [0], length: 8 },
      producers: [tabAt(10)],
      parts: [bucket(0, 'endEdges', 1)],
    });
    expect(routes.relayed[0].spec.hem).not.toHaveProperty('op');
    expect(writtenLine(await routes.written(base, PART))).toBe(`  hem(8, tb.endEdges(1)).name('Hem 1');`);
  });

  it('writes each of the four types', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [request(), `hem(8, tb.endEdges(1))`],
      [request({ type: 'open', gap: 1 }), `hem(8, tb.endEdges(1)).type('open').gap(1)`],
      [request({ type: 'teardrop', radius: 1.5, gap: 0.5 }), `hem(8, tb.endEdges(1)).type('teardrop').gap(0.5).radius(1.5)`],
      [roll({ angle: 200 }), `hem(tb.endEdges(1)).type('rolled').radius(2).angle(200)`],
    ];
    for (const [body, statement] of cases) {
      routes.relayed = [];
      expect(await routes.previewed(base, body), statement).toBe(statement);
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(writtenLine(await routes.written(base, PART)), statement).toBe(`  ${statement}.name('Hem 1');`);
    }
    // The fields a request leaves out are the defaults: a closed hem, inside, mitred.
    expect(await routes.previewed(base, { feature: 'hem', edges: [edgePick(1)], length: 8 })).toBe(`hem(8, tb.endEdges(1))`);
    expect(await routes.previewed(base, { feature: 'hem', edges: [edgePick(1)], type: 'rolled', radius: 2 })).toBe(`hem(tb.endEdges(1)).type('rolled').radius(2)`);
    // `add`, the only thing a hem does, may be said.
    expect(await routes.previewed(base, request({ op: 'add' }))).toBe(`hem(8, tb.endEdges(1))`);
  });

  it('takes several edges: a list of their selectors, or an outline picked whole as its accessor', async () => {
    const base = await routes.serve(outlineServer);
    const two = await routes.previewed(base, request({ edges: [edgePick(1), edgePick(0)] }));
    expect(two).toBe(`hem(8, [tb.endEdges(1), tb.endEdges(0)])`);
    expect(routes.synthesized.map(call => [call.feature, call.picks.length])).toEqual([['flange', 2]]);

    const outline = roll({ edges: [0, 1, 2, 3].map(edgePick), miter: false });
    expect(await routes.previewed(base, outline)).toBe(`hem(tb.endEdges()).type('rolled').radius(2).miter(false)`);
    expect((await post(`${base}/apply-feature`, outline)).status).toBe(200);
    expect(routes.relayed[0].spec.hem).toMatchObject({ edges: [0], type: 'rolled', length: null, miter: false });
    expect(writtenLine(await routes.written(base, PART))).toBe(`  hem(tb.endEdges()).type('rolled').radius(2).miter(false).name('Hem 1');`);
  });

  it('takes a narrow face for the edge, every option, and a value the dialog declared', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ edges: [facePick(0)] }, `hem(8, tb.sideFaces(0))`],
      [{ edges: [edgePick(1), facePick(2)] }, `hem(8, [tb.endEdges(1), tb.sideFaces(2)])`],
      [{ flip: true }, `hem(8, tb.endEdges(1)).flip()`],
      [{ position: 'outside' }, `hem(8, tb.endEdges(1)).position('outside')`],
      [{ kFactor: '0.4' }, `hem(8, tb.endEdges(1)).kFactor(0.4)`],
      [{ miter: false }, `hem(8, tb.endEdges(1)).miter(false)`],
      [{ placement: { kind: 'centred', width: 50 } }, `hem(8, tb.endEdges(1)).width(50)`],
      [{ placement: { kind: 'start', width: 50, offset: 10 } }, `hem(8, tb.endEdges(1)).width(50).offset(10)`],
      [{ placement: { kind: 'end', width: 50, offset: 10 } }, `hem(8, tb.endEdges(1)).width(50).offset(10, 'end')`],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, `hem(8, tb.endEdges(1)).inset(25, 15)`],
      [{ relief: { type: 'obround' } }, `hem(8, tb.endEdges(1)).relief('obround')`],
      [{ relief: { type: 'obround', depth: 1, width: 2 } }, `hem(8, tb.endEdges(1)).relief('obround', { depth: 1, width: 2 })`],
      [{ relief: { type: 'tear' } }, `hem(8, tb.endEdges(1)).relief('tear')`],
      [{ type: 'teardrop', radius: 'r', gap: 'g / 2' }, `hem(8, tb.endEdges(1)).type('teardrop').gap(g / 2).radius(r)`],
      [{ length: 'fold', newVariables: [{ name: 'fold', initializer: '8' }] }, `hem(fold, tb.endEdges(1))`],
      [{
        type: 'open', gap: 1, flip: true, position: 'outside', kFactor: 0.4, placement: { kind: 'end', width: 50, offset: 10 },
        miter: false, relief: { type: 'rectangle', width: 2 },
      }, `hem(8, tb.endEdges(1)).type('open').gap(1).flip().position('outside').kFactor(0.4).width(50).offset(10, 'end').miter(false).relief('rectangle', { width: 2 })`],
    ];
    for (const [fields, statement] of cases) {
      expect(await routes.previewed(base, request(fields)), statement).toBe(statement);
    }
  });

  it('refuses what no hem is made from, before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ edges: undefined }, EDGES_SHAPE],
      [{ edges: [] }, EDGES_SHAPE],
      [{ edges: edgePick(0) }, EDGES_SHAPE],
      [{ edges: [edgePick(0), { kind: 'vertex', shapeId: 'tab1', index: 0 }] }, EDGES_SHAPE],
      [{ edges: [{ kind: 'edge', shapeId: 'tab1' }] }, EDGES_SHAPE],
      [{ op: 'new' }, 'op must be "add" or left out: a hem joins the part its edges are on'],
      [{ op: 'remove' }, 'op must be "add" or left out: a hem joins the part its edges are on'],
      [{ type: 'flat' }, 'type must be "closed" or "open" or "teardrop" or "rolled"'],
      [{ position: 'middle' }, 'position must be "inside" or "outside"'],
      [{ position: 'material-inside' }, 'position must be "inside" or "outside"'],
      [{ flip: 'yes' }, 'flip must be a boolean'],
      [{ miter: 'no' }, 'miter must be a boolean'],
      [{ type: 'rolled', radius: 2 }, 'a rolled hem takes no length'],
      [{ type: 'rolled', radius: 2, length: 0 }, 'a rolled hem takes no length'],
      [{ length: null }, 'a hem needs a length'],
      [{ length: undefined, type: 'teardrop' }, 'a hem needs a length'],
      [{ length: 0 }, 'length must be a positive number or expression'],
      [{ length: -5 }, 'length must be a positive number or expression'],
      [{ type: 'rolled', length: null, gap: 1, radius: 2 }, 'a rolled hem takes no gap: a closed, open or teardrop hem does'],
      [{ radius: 2 }, 'a closed hem takes no radius: a teardrop or rolled hem does'],
      [{ type: 'open', radius: 2 }, 'an open hem takes no radius: a teardrop or rolled hem does'],
      [{ angle: 200 }, 'a closed hem takes no angle: a rolled hem does'],
      [{ type: 'teardrop', angle: 200 }, 'a teardrop hem takes no angle: a rolled hem does'],
      [{ gap: 0 }, 'the gap must be a number greater than 0, or an expression'],
      [{ type: 'open', gap: -0.5 }, 'the gap must be a number greater than 0, or an expression'],
      [{ type: 'teardrop', radius: 0 }, 'the radius must be a number greater than 0, or an expression'],
      [{ type: 'rolled', length: null, radius: -1 }, 'the radius must be a number greater than 0, or an expression'],
      [{ type: 'rolled', length: null, radius: 2, angle: 180 }, 'the angle must be a number more than 180 and less than 360, or an expression'],
      [{ type: 'rolled', length: null, radius: 2, angle: 90 }, 'the angle must be a number more than 180 and less than 360, or an expression'],
      [{ type: 'rolled', length: null, radius: 2, angle: 360 }, 'the angle must be a number more than 180 and less than 360, or an expression'],
      [{ kFactor: 2 }, 'the K-factor must be a number from 0 to 1, or an expression'],
      [{ kFactor: -0.1 }, 'the K-factor must be a number from 0 to 1, or an expression'],
      [{ relief: { type: 'tear', depth: 1 } }, 'a tear relief takes no depth and no width'],
      [{ relief: { type: 'round' } }, 'relief must be null or {type: "rectangle"|"obround"|"tear", depth?, width?}'],
      [{ relief: { type: 'obround', width: 0 } }, 'the relief width must be a number greater than 0, or an expression'],
      [
        { placement: { kind: 'middle', width: 50 } },
        'placement must be {kind: "full"}, {kind: "centred", width}, {kind: "start"|"end", width, offset} or {kind: "both", start, end}',
      ],
      [{ placement: { kind: 'centred', width: 0 } }, 'the width must be a number greater than 0, or an expression'],
      [{ placement: { kind: 'both', start: 5 } }, 'the inset from the end must be a number that is 0 or more, or an expression'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, request(fields)), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });
});

/** The fake engine host of {@link WRITTEN}: a pick synthesizes on its tab `tb` (line 7). */
const writtenServer = routes.fakeHost(picks => ({
  producers: [tabAt(7, 13)],
  parts: picks.map(pick => bucket(0, pick.sub.type === 'edge' ? 'endEdges' : 'sideFaces', pick.sub.index)),
}));

describe('the edit route', () => {
  const target = { filePath: FILE, line: 9, column: 13 };
  const before = { index: 4, type: 'hem', line: 9, column: 13 };
  /** An edit of the lip (line 9 of {@link WRITTEN}), every option restated as it reads. */
  const edit = (fields: Record<string, unknown> = {}) => ({
    feature: 'hem', edit: target,
    type: 'teardrop', gap: 0.5, radius: 'r', angle: null, flip: true, position: 'outside', kFactor: 0.4,
    placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 'w / 2' }, miter: false,
    ...fields,
  });
  const lip = (code: string) => code.split('\n')[8];
  const preview = async (base: string, body: Record<string, unknown>) => (await post(`${base}/apply-feature`, { ...body, preview: true })).body;

  beforeEach(() => {
    routes.reset(WRITTEN);
  });

  it('reads a written statement back and edits one option, the rest as written', async () => {
    const base = await routes.serve(writtenServer);
    const parsed = await post(`${base}/feature/parse`, { line: 9, filePath: FILE });
    expect(parsed.body.ok).toBe(true);
    expect(parsed.body.parsed).toEqual(LIP_PARSED);

    const request = edit({ expectedStatement: parsed.body.statement, flip: false });
    const expected = `hem(len, tb.endEdges(0)).type('teardrop').gap(0.5).radius(r).position('outside').kFactor(0.4)`
      + `.width(50).offset(10, 'end').miter(false).relief('obround', { depth: 1, width: w / 2 }).rules(sm)`;
    expect(await preview(base, request)).toMatchObject({ success: true, preview: expected });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    const newCode = await routes.written(base, WRITTEN);
    expect(lip(newCode)).toBe(`  const hm = ${expected}.name('Lip'); // the lip`);
    expect(newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('re-picks the edges against the scene before the statement, synthesized together', async () => {
    const base = await routes.serve(writtenServer);
    const repick = edit({ edges: [edgePick(3)], before });
    expect((await preview(base, repick)).preview).toContain(`hem(len, tb.endEdges(3)).type('teardrop')`);
    expect(routes.synthesized.map(call => [call.feature, call.picks, call.before])).toEqual([
      ['flange', [{ shapeId: 'tab1', sub: { type: 'edge', index: 3 } }], before],
    ]);
    expect((await post(`${base}/apply-feature`, repick)).status).toBe(200);
    expect(routes.relayed[0].spec.edit.hem.edges).toEqual([0]);
    expect(lip(await routes.written(base, WRITTEN))).toContain(`const hm = hem(len, tb.endEdges(3)).type('teardrop')`);

    const two = edit({ edges: [edgePick(3), facePick(2)], before });
    expect((await preview(base, two)).preview).toContain(`hem(len, [tb.endEdges(3), tb.sideFaces(2)]).type('teardrop')`);

    const unbounded = await post(`${base}/apply-feature`, edit({ edges: [edgePick(3)] }));
    expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
  });

  it('switches between a hem and a roll: the roll drops the length, the hem takes the one sent or keeps its own', async () => {
    const base = await routes.serve(writtenServer);
    const closed = { feature: 'hem', edit: { filePath: FILE, line: 8, column: 2 } };
    const rolled = { feature: 'hem', edit: { filePath: FILE, line: 10, column: 2 } };

    expect(await preview(base, { ...closed, type: 'rolled', radius: 2 }))
      .toMatchObject({ success: true, preview: `hem(tb.endEdges(1)).type('rolled').radius(2)` });
    expect(await preview(base, { ...closed, type: 'open', gap: 1 }))
      .toMatchObject({ success: true, preview: `hem(8, tb.endEdges(1)).type('open').gap(1)` });
    expect(await preview(base, { ...rolled, length: 6 }))
      .toMatchObject({ success: true, preview: `hem(6, tb.startEdges(0))` });
    expect(await preview(base, { ...rolled, type: 'rolled', radius: 3, angle: 250 }))
      .toMatchObject({ success: true, preview: `hem(tb.startEdges(0)).type('rolled').radius(3).angle(250)` });

    expect((await post(`${base}/apply-feature`, { ...rolled, type: 'teardrop', length: 8, radius: 1.5 })).status).toBe(200);
    expect((await routes.written(base, WRITTEN)).split('\n')[9]).toBe(`  hem(8, tb.startEdges(0)).type('teardrop').radius(1.5);`);
  });

  it('refuses a bad option, a length it cannot write, a re-pick without its scene and a statement that changed', async () => {
    const base = await routes.serve(writtenServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ type: 'flat' }, 'type must be "closed" or "open" or "teardrop" or "rolled"'],
      [{ position: 'material-outside' }, 'position must be "inside" or "outside"'],
      [{ op: 'new' }, 'op must be "add" or left out: a hem joins the part its edges are on'],
      [{ edges: [{ kind: 'vertex', shapeId: 'tab1', index: 0 }] }, EDGES_SHAPE],
      [{ edges: [] }, EDGES_SHAPE],
      [{ miter: 1 }, 'miter must be a boolean'],
      [{ type: 'rolled', gap: null, length: 8 }, 'a rolled hem takes no length'],
      [{ type: 'rolled', gap: 0.5 }, 'a rolled hem takes no gap: a closed, open or teardrop hem does'],
      [{ length: 0 }, 'length must be a positive number or expression'],
      [{ relief: { type: 'tear', depth: 1 } }, 'a tear relief takes no depth and no width'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, edit(fields)), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    const refused: [Record<string, unknown>, string][] = [
      [{ expectedStatement: 'hem(8, tb.endEdges(0))' }, 'the statement changed since the dialog opened — re-open it to edit the current code'],
      [{ edit: { filePath: FILE, line: 10, column: 2 }, type: 'closed', gap: null, radius: null }, 'malformed hem edit spec: a hem needs a length'],
    ];
    for (const [fields, reason] of refused) {
      const answer = await post(`${base}/apply-feature`, edit(fields));
      expect(answer, JSON.stringify(fields)).toEqual({ status: 422, body: { success: false, reason } });
    }
    expect(await post(`${base}/feature/parse`, { line: 16, filePath: FILE }))
      .toEqual({ status: 422, body: { error: 'a hem takes no .from() — edit it in the source' } });
  });
});

describe('the preview route', () => {
  /** What the engine settles from the pick, as its answer carries it. */
  const derived = {
    originX: 0, originY: 0, originZ: 2, alongX: 1, alongY: 0, alongZ: 0, outwardX: 0, outwardY: -1, outwardZ: 0,
    upX: 0, upY: 0, upZ: 1, edgeLength: 100, spanStart: 0, spanLength: 100,
  };
  let received: any;
  let answer: any;
  const host = { ...fakeServer, featureGhost: async (ghost: unknown) => {
    received = ghost;
    return answer;
  } };

  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'hem', edges: [edgePick(1)], length: 8, type: 'closed', gap: null, radius: null, angle: null,
    flip: false, position: 'inside', kFactor: null,
    width: null, offset: null, offsetFrom: 'start', inset: null, relief: null, reliefDepth: null, reliefWidth: null, miter: true,
    ...fields,
  });
  /** The request the kernel receives for {@link body}. */
  const kernel = (fields: Record<string, unknown> = {}) => ({ ...body(), ...fields });

  beforeEach(() => {
    received = undefined;
    answer = { status: 200, solids: [], derived };
  });

  it('hands the kernel the request of each type as sent and answers what it derived from the edge', async () => {
    const base = await routes.serve(host);
    expect(await post(`${base}/feature-ghost`, body())).toEqual({ status: 200, body: { success: true, solids: [], derived } });
    expect(received).toEqual(kernel());

    const types: Record<string, unknown>[] = [
      { type: 'open', gap: 1 },
      { type: 'teardrop', radius: 1.5, gap: 0.5 },
      { type: 'rolled', length: null, radius: 2, angle: 200 },
    ];
    for (const fields of types) {
      expect((await post(`${base}/feature-ghost`, body(fields))).body).toEqual({ success: true, solids: [], derived });
      expect(received, JSON.stringify(fields)).toEqual(kernel(fields));
    }

    const full = {
      edges: [facePick(4), edgePick(2)], type: 'teardrop', gap: 0.5, radius: 1.5, flip: true, position: 'outside', kFactor: 0.4,
      width: 50, offset: 10, offsetFrom: 'end', relief: 'obround', reliefDepth: 1, reliefWidth: 2, miter: false,
    };
    await post(`${base}/feature-ghost`, body(full));
    expect(received).toEqual(kernel(full));
    await post(`${base}/feature-ghost`, body({ inset: [25, 15] }));
    expect(received).toEqual(kernel({ inset: [25, 15] }));
    // `add`, the only thing a hem does, may be said, and is not passed on.
    await post(`${base}/feature-ghost`, body({ op: 'add' }));
    expect(received).toEqual(kernel());
  });

  it('reads the fields a request leaves out as the statement\'s defaults, and resolves a value where the statement will sit', async () => {
    routes.currentCode = src(
      `import { part, param } from 'fluidcad/core';`,
      `export const bracket = part('Bracket', () => {`,
      `  const fold = param('Fold', 6);`,
      `});`,
    );
    const base = await routes.serve(host);
    await post(`${base}/feature-ghost`, {
      feature: 'hem', edges: [edgePick(1)], length: 'fold + 2', type: 'teardrop', radius: 'fold / 4', gap: 'fold / 12', inset: ['fold', 4],
      valueScope: { kind: 'append', filePath: FILE, line: 2, column: 23 },
    });
    expect(received).toEqual(kernel({ length: 8, type: 'teardrop', radius: 1.5, gap: 0.5, inset: [6, 4] }));
    await post(`${base}/feature-ghost`, { feature: 'hem', edges: [edgePick(1)], type: 'rolled', radius: 2, angle: '90 * 3' });
    expect(received).toEqual(kernel({ length: null, type: 'rolled', radius: 2, angle: 270 }));
  });

  it('passes the kernel\'s refusal through, in the build\'s words', async () => {
    const base = await routes.serve(host);
    answer = { status: 422, reason: 'A rolled hem needs a radius.', surface: true };
    expect(await post(`${base}/feature-ghost`, body({ type: 'rolled', length: null }))).toEqual({
      status: 422, body: { success: false, reason: 'A rolled hem needs a radius.', surface: true },
    });
  });

  it('refuses a request no hem preview is built from', async () => {
    const base = await routes.serve(host);
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'new' }, 'Invalid op'],
      [{ op: 'remove' }, 'Invalid op'],
      [{ edges: undefined }, 'Invalid hem edges'],
      [{ edges: [] }, 'Invalid hem edges'],
      [{ edges: edgePick(1) }, 'Invalid hem edges'],
      [{ edges: [{ kind: 'vertex', shapeId: 'tab1', index: 0 }] }, 'Invalid hem edges'],
      [{ type: 'flat' }, 'Invalid hem type'],
      [{ type: 3 }, 'Invalid hem type'],
      [{ position: 'middle' }, 'Invalid position'],
      [{ position: 'material-inside' }, 'Invalid position'],
      [{ flip: 'yes' }, 'Invalid flip'],
      [{ miter: 'yes' }, 'Invalid miter'],
      [{ offsetFrom: 'middle' }, 'Invalid offset end'],
      [{ inset: [5] }, 'Invalid inset'],
      [{ inset: 5 }, 'Invalid inset'],
      [{ relief: 'round' }, 'Invalid relief'],
      [{ length: {} }, 'Invalid dimension'],
      [{ gap: [] }, 'Invalid dimension'],
      [{ kFactor: {} }, 'Invalid dimension'],
      [{ angle: {} }, 'Invalid dimension'],
      [{ radius: [] }, 'Invalid dimension'],
    ];
    for (const [fields, reason] of cases) {
      received = undefined;
      expect(await post(`${base}/feature-ghost`, body(fields)), JSON.stringify(fields)).toEqual({ status: 400, body: { success: false, reason } });
      expect(received, JSON.stringify(fields)).toBeUndefined();
    }
    // An expression the server cannot evaluate draws nothing and refuses nothing.
    const unknown = await post(`${base}/feature-ghost`, body({ length: 'nope' }));
    expect(unknown).toEqual({ status: 200, body: { success: false, reason: 'That value is not a number the preview can resolve.' } });
    expect(received).toBeUndefined();
  });
});

describe('through the real engine', () => {
  setupOC();
  const located = locatedIn(FILE);
  const T = 2;
  const GAP = SheetMetalRules.DEFAULT_GAP_MM;

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick, on the XY plane (line 5). */
  const STAGED = src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `tab()`,
  );

  /** Builds {@link STAGED} — with a hem on its first top edge (line 6) when `applied` —: the scene, the tab's solid and the hem. */
  function stage(applied = false) {
    getSceneManager()!.startScene();
    located(sheetMetal(2), 3, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 4, 0);
    const base = located(tab(), 5, 0) as any;
    const applyHem = applied ? located(hem(8, base.endEdges(0)), 6, 0) as unknown as SceneObject : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, body: (base as SceneObject).getShapes().find(shape => shape.isSolid())!, applyHem };
  }

  /** The top edge along y = 0, from x = 0 to x = 100, of the tab's solid. */
  const frontEdge = (body: ReturnType<typeof stage>['body']) => ({ kind: 'edge', shapeId: body.id, index: edgeBetween(body, [0, 0, 2], [100, 0, 2]) });

  it('previews each type along the picked edge with the edge\'s frame, and says the build\'s refusal', async () => {
    const { scene, body } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const edge = frontEdge(body);
    const types: Record<string, unknown>[] = [
      { length: 8 },
      { length: 8, type: 'open', gap: 1 },
      { length: 8, type: 'teardrop', radius: 1.5, gap: 0.5 },
      { type: 'rolled', radius: 2, angle: 200 },
    ];
    for (const fields of types) {
      const ghost = await post(`${base}/feature-ghost`, { feature: 'hem', edges: [edge], ...fields });
      expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
      expect(ghost.body.success, JSON.stringify(fields)).toBe(true);
      expect(ghost.body.solids.length, JSON.stringify(fields)).toBeGreaterThan(0);
      expect(ghost.body.derived, JSON.stringify(fields)).toMatchObject({ edgeCount: 1, originZ: 2, edgeLength: 100, spanStart: 0, spanLength: 100 });
    }
    const narrow = await post(`${base}/feature-ghost`, { feature: 'hem', edges: [edge], length: 8, inset: [25, 15] });
    expect(narrow.body.derived).toMatchObject({ edgeLength: 100, spanStart: 25, spanLength: 60 });

    const refused = await post(`${base}/feature-ghost`, { feature: 'hem', edges: [edge], type: 'rolled' });
    expect(refused).toEqual({ status: 422, body: { success: false, reason: 'A rolled hem needs a radius.', surface: true } });
    const bad = await post(`${base}/feature-ghost`, { feature: 'hem', edges: [edge], length: 8, type: 'flat' });
    expect(bad).toEqual({ status: 400, body: { success: false, reason: 'Invalid hem type' } });
  });

  it('names the picked edge through its tab and writes each type, the written file building without an error', async () => {
    const cases: [Record<string, unknown>, RegExp, number[]][] = [
      [{ length: 8 }, /^hem\(8, tb\.\w+Edges\(\d+\)\)$/, [0, T + GAP + T]],
      [{ length: 8, type: 'open', gap: 1 }, /^hem\(8, tb\.\w+Edges\(\d+\)\)\.type\('open'\)\.gap\(1\)$/, [0, T + 1 + T]],
      [{ length: 8, type: 'teardrop', radius: 1.5, gap: 0.5 }, /^hem\(8, tb\.\w+Edges\(\d+\)\)\.type\('teardrop'\)\.gap\(0\.5\)\.radius\(1\.5\)$/, [0, T + 3 + T]],
      [{ type: 'rolled', radius: 2 }, /^hem\(tb\.\w+Edges\(\d+\)\)\.type\('rolled'\)\.radius\(2\)$/, [0, T + 4 + T]],
    ];
    for (const [fields, shape, rise] of cases) {
      const { scene, body } = stage();
      routes.relayed = [];
      const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
      const request = { feature: 'hem', edges: [frontEdge(body)], ...fields };
      const text = await routes.previewed(base, request);
      expect(text).toMatch(shape);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      const newCode = await routes.written(base, STAGED);
      expect(newCode).toContain(`\nconst tb = tab()\n${text}.name('Hem 1')\n`);
      expect(newCode).toContain(`import { hem, sheetMetal, tab } from 'fluidcad/sheet-metal'`);

      const built = runFluid(newCode);
      expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), text).toEqual([]);
      const hems = built.getAllSceneObjects().filter((obj): obj is Hem => obj instanceof Hem);
      expect(hems).toHaveLength(1);
      expect(hems[0].getName()).toBe('Hem 1');
      const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
      expect(solids, text).toHaveLength(1);
      // The fold rises over the plate's top, inside its outline.
      expect(reach(solids, 'Z'), text).toEqual(rise.map(v => +v.toFixed(6)));
      expect(reach(solids, 'Y'), text).toEqual([0, 60]);
    }
  });

  it('names a whole picked outline by its tab\'s accessor, and writes hems on all four edges, mitred', async () => {
    const { scene, body } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const corners: [number, number, number][] = [[0, 0, 2], [100, 0, 2], [100, 60, 2], [0, 60, 2]];
    const outline = corners.map((corner, at) => ({
      kind: 'edge', shapeId: body.id, index: edgeBetween(body, corner, corners[(at + 1) % corners.length]),
    }));
    const ghost = await post(`${base}/feature-ghost`, { feature: 'hem', edges: outline, length: 8 });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.derived).toMatchObject({ edgeCount: 4, 'frame0.edgeLength': 100, 'frame1.edgeLength': 60 });

    const tray = { feature: 'hem', edges: outline, length: 8 };
    expect(await routes.previewed(base, tray)).toBe(`hem(8, tb.endEdges())`);
    expect((await post(`${base}/apply-feature`, tray)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`\nconst tb = tab()\nhem(8, tb.endEdges()).name('Hem 1')\n`);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    expect(reach(solids, 'X')).toEqual([0, 100]);
  });

  it('reads an applied hem back with its edges as sources, and rewrites it as a roll, keeping its edges', async () => {
    const { scene, applyHem } = stage(true);
    expect(applyHem!.getError()).toBeNull();
    const code = STAGED.replace('\ntab()\n', `\nconst tb = tab()\nhem(8, tb.endEdges(0))\n`);
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(applyHem!), type: 'hem', line: 6, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 6, filePath: FILE });
    expect(parsed.body).toEqual({ ok: true, parsed: parsedHem({ edgeText: 'tb.endEdges(0)' }), statement: `hem(8, tb.endEdges(0))` });
    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status, JSON.stringify(sources.body)).toBe(200);
    expect(sources.body).toMatchObject({ ok: true, feature: 'hem', edges: { kind: 'entities' } });
    expect(sources.body.edges.entities).toHaveLength(1);

    const edited = { feature: 'hem', edit: { filePath: FILE, line: 6, column: 0 }, type: 'rolled', radius: 2 };
    expect(await routes.previewed(base, edited)).toBe(`hem(tb.endEdges(0)).type('rolled').radius(2)`);
    expect((await post(`${base}/apply-feature`, edited)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code
      .replace(`import { sheetMetal, tab }`, `import { hem, sheetMetal, tab }`)
      .replace(`hem(8, tb.endEdges(0))`, `hem(tb.endEdges(0)).type('rolled').radius(2)`));
    expect(runFluid(newCode).getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
  });
});
