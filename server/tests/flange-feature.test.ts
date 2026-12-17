// The sheet metal flange — `flange(length, edges)` / `flange(edges).upTo(target)`
// and its chains — written, read back and edited by the server: the
// statement from its options, where it lands and what it imports, its
// parse into the dialog's values, an edit of one option with everything
// else as written, re-picked edges, a wall switched between a length and a
// target, the preview request and the refusals. The transform is exercised
// on code alone; the routes on a fake server, then on a scene the real
// engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import { line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import { Flange } from '../../lib/features/sheet-metal/flange.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type FlangeEdit,
  type FlangeEditOptions,
  type FlangeOptions,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { renderFlangeStatement } from '../src/apply-feature-edit/features/flange.ts';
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
const tabAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'tab', nameHint: 'tb', bind: true });
const planeAt = (line: number, column = 12): Producer => ({ line, column, featureType: 'plane', nameHint: 'p', bind: true });

/** The options a dialog left alone. */
const DEFAULTS: FlangeOptions = {
  op: 'add', angle: null, flip: false, position: 'material-inside', from: 'outer',
  radius: null, kFactor: null, placement: { kind: 'full' }, relief: null,
  miter: true, gap: null, cornerRelief: null,
};
/** `<producer>.<accessor>()`: the whole bucket. */
const wholeBucket = (producer: number, accessor: string): Part =>
  ({ producer, accessor, indices: null, filterArgs: null });
const flangeAt = (line: number, column = 2): Producer => ({ line, column, featureType: 'flange', nameHint: 'fg', bind: true });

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

/** A create spec over {@link PART}: 40 long on the tab's `endEdges(1)`. */
function createSpec(fields: Partial<FlangeEditOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'flange',
    filePath: FILE,
    flange: { ...DEFAULTS, edges: [0], length: 40, upTo: null, ...fields },
    producers: [tabAt(10)],
    parts: [bucket(0, 'endEdges', 1)],
    imports: [],
    ...extra,
  };
}

/** The line the flange is written on, after the plane. */
const writtenLine = (code: string) => code.split('\n')[11];

describe('writing the flange statement', () => {
  const texts = { edge: 'tb.endEdges(1)', length: '40', upTo: null };
  const written = (fields: Partial<FlangeOptions>, over: Partial<Parameters<typeof renderFlangeStatement>[1]> = {}) =>
    renderFlangeStatement({ ...DEFAULTS, ...fields }, { ...texts, ...over });

  it('writes the length and the edge alone when every option is at its default', () => {
    expect(written({})).toBe(`flange(40, tb.endEdges(1))`);
    // A square bend is the default: a literal 90 writes no chain, an expression does.
    expect(written({ angle: 90 })).toBe(`flange(40, tb.endEdges(1))`);
    expect(written({ angle: '90' })).toBe(`flange(40, tb.endEdges(1))`);
    expect(written({ angle: 'a' })).toBe(`flange(40, tb.endEdges(1)).angle(a)`);
  });

  it('writes each chained option', () => {
    const cases: [Partial<FlangeOptions>, string][] = [
      [{ angle: 60 }, `.angle(60)`],
      [{ flip: true }, `.flip()`],
      [{ position: 'material-outside' }, `.position('material-outside')`],
      [{ position: 'bend-outside' }, `.position('bend-outside')`],
      [{ from: 'inner' }, `.from('inner')`],
      [{ from: 'bend' }, `.from('bend')`],
      [{ radius: 1 }, `.radius(1)`],
      [{ kFactor: 0.4 }, `.kFactor(0.4)`],
      [{ kFactor: 'k' }, `.kFactor(k)`],
      [{ op: 'new' }, `.new()`],
    ];
    for (const [fields, chain] of cases) {
      expect(written(fields), chain).toBe(`flange(40, tb.endEdges(1))${chain}`);
    }
  });

  it('writes each width placement', () => {
    const cases: [FlangeOptions['placement'], string][] = [
      [{ kind: 'full' }, ``],
      [{ kind: 'centred', width: 50 }, `.width(50)`],
      [{ kind: 'start', width: 50, offset: 10 }, `.width(50).offset(10)`],
      [{ kind: 'end', width: 50, offset: 10 }, `.width(50).offset(10, 'end')`],
      [{ kind: 'both', start: 25, end: 15 }, `.inset(25, 15)`],
      [{ kind: 'start', width: 'w', offset: 'w / 2' }, `.width(w).offset(w / 2)`],
    ];
    for (const [placement, chain] of cases) {
      expect(written({ placement }), chain).toBe(`flange(40, tb.endEdges(1))${chain}`);
    }
  });

  it('writes the relief by its type, with the sizes given alone', () => {
    const cases: [FlangeOptions['relief'], string][] = [
      [null, ``],
      [{ type: 'rectangle', depth: null, width: null }, `.relief('rectangle')`],
      [{ type: 'obround', depth: null, width: null }, `.relief('obround')`],
      [{ type: 'tear', depth: null, width: null }, `.relief('tear')`],
      [{ type: 'obround', depth: 1, width: null }, `.relief('obround', { depth: 1 })`],
      [{ type: 'obround', depth: null, width: 2 }, `.relief('obround', { width: 2 })`],
      [{ type: 'obround', depth: 1, width: 2 }, `.relief('obround', { depth: 1, width: 2 })`],
    ];
    for (const [relief, chain] of cases) {
      expect(written({ relief }), chain).toBe(`flange(40, tb.endEdges(1))${chain}`);
    }
  });

  it('writes a wall that ends on a target without a length, and never .from() beside it', () => {
    expect(written({}, { length: null, upTo: `'xy'` })).toBe(`flange(tb.endEdges(1)).upTo('xy')`);
    expect(written({ from: 'inner' }, { length: null, upTo: 'p' })).toBe(`flange(tb.endEdges(1)).upTo(p)`);
  });

  it('writes the chains in canonical order, a kept .rules() before the operation', () => {
    const everything: FlangeOptions = {
      op: 'new', angle: 60, flip: true, position: 'bend-outside', from: 'bend', radius: 1, kFactor: 0.4,
      placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 2 },
      miter: false, gap: 0.5, cornerRelief: 'round',
    };
    expect(renderFlangeStatement(everything, { ...texts, rules: 'sm' })).toBe(
      `flange(40, tb.endEdges(1)).angle(60).flip().position('bend-outside').from('bend').radius(1).kFactor(0.4)`
      + `.width(50).offset(10, 'end').miter(false).gap(0.5).relief('obround', { depth: 1, width: 2 }).cornerRelief('round').rules(sm).new()`,
    );
    expect(renderFlangeStatement(everything, { edge: 'e', length: null, upTo: 'box.endFaces()', rules: 'sm' })).toBe(
      `flange(e).angle(60).flip().position('bend-outside').upTo(box.endFaces()).radius(1).kFactor(0.4)`
      + `.width(50).offset(10, 'end').miter(false).gap(0.5).relief('obround', { depth: 1, width: 2 }).cornerRelief('round').rules(sm).new()`,
    );
  });

  it('writes the corner options: square ends, a gap of its own and a corner relief of its own, each only when set', () => {
    const cases: [Partial<FlangeOptions>, string][] = [
      [{ miter: true }, ``],
      [{ miter: false }, `.miter(false)`],
      [{ gap: 0.5 }, `.gap(0.5)`],
      [{ gap: 'g' }, `.gap(g)`],
      [{ cornerRelief: 'square' }, `.cornerRelief('square')`],
      [{ cornerRelief: 'round' }, `.cornerRelief('round')`],
      [{ cornerRelief: 'closed' }, `.cornerRelief('closed')`],
      [{ miter: false, gap: 1, cornerRelief: 'closed' }, `.miter(false).gap(1).cornerRelief('closed')`],
    ];
    for (const [fields, chain] of cases) {
      expect(written(fields), chain).toBe(`flange(40, tb.endEdges(1))${chain}`);
    }
  });

  it('writes it at the end of the part, named, binds the tab it grows from and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec());
    expect(result.error).toBeUndefined();
    const before = PART.split('\n');
    expect(result.newCode.split('\n')).toEqual([
      ...before.slice(0, 2),
      `import { flange, sheetMetal, tab } from 'fluidcad/sheet-metal';`,
      ...before.slice(3, 9),
      `  const tb = tab().name('Tab 1');`,
      before[10],
      `  flange(40, tb.endEdges(1)).name('Flange 1');`,
      ...before.slice(11),
    ]);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('adds the import once: a second flange names the tab by its variable and takes the next name', async () => {
    const first = await applyFeatureEdit(PART, createSpec());
    const second = await applyFeatureEdit(first.newCode, createSpec({ flip: true }, { parts: [bucket(0, 'endEdges', 0)] }));
    expect(second.error).toBeUndefined();
    expect(second.newCode.match(/import \{[^}]*\bflange\b/g)).toHaveLength(1);
    expect(second.newCode.match(/const tb = /g)).toHaveLength(1);
    expect(second.newCode.split('\n')[12]).toBe(`  flange(40, tb.endEdges(0)).flip().name('Flange 2');`);
  });

  it('adds the import line to a file that has none for the module', async () => {
    const code = src(
      `import { extrude } from 'fluidcad/core';`,
      `const e = extrude(2);`,
    );
    const spec = createSpec({}, {
      producers: [{ line: 2, column: 10, featureType: 'extrude', nameHint: 'e', bind: true }],
      parts: [bucket(0, 'sideFaces', 0)],
    });
    const result = await applyFeatureEdit(code, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { extrude } from 'fluidcad/core';`,
      `import { flange } from 'fluidcad/sheet-metal';`,
      `const e = extrude(2);`,
      `flange(40, e.sideFaces(0)).name('Flange 1');`,
    ));
  });

  it('writes each option, and a variable the dialog declared for a value before the statement', async () => {
    const cases: [Partial<FlangeEditOptions>, string][] = [
      [{ angle: 60 }, `  flange(40, tb.endEdges(1)).angle(60).name('Flange 1');`],
      [{ flip: true, position: 'material-outside' }, `  flange(40, tb.endEdges(1)).flip().position('material-outside').name('Flange 1');`],
      [{ from: 'inner', radius: 1, kFactor: 0.4 }, `  flange(40, tb.endEdges(1)).from('inner').radius(1).kFactor(0.4).name('Flange 1');`],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, `  flange(40, tb.endEdges(1)).inset(25, 15).name('Flange 1');`],
      [{ relief: { type: 'tear', depth: null, width: null } }, `  flange(40, tb.endEdges(1)).relief('tear').name('Flange 1');`],
      [{ op: 'new' }, `  flange(40, tb.endEdges(1)).new().name('Flange 1');`],
      [{ length: 'len * 2' }, `  flange(len * 2, tb.endEdges(1)).name('Flange 1');`],
    ];
    for (const [fields, statement] of cases) {
      const result = await applyFeatureEdit(PART, createSpec(fields));
      expect(result.error, statement).toBeUndefined();
      expect(writtenLine(result.newCode), statement).toBe(statement);
    }
    const declared = await applyFeatureEdit(PART, createSpec({ length: 'reach' }, { newVariables: [{ name: 'reach', initializer: '40' }] }));
    expect(declared.newCode.split('\n').slice(11, 13)).toEqual([
      `  const reach = 40;`,
      `  flange(reach, tb.endEdges(1)).name('Flange 1');`,
    ]);
  });

  it('writes several edges as a list, an outline picked whole as its accessor, and edges of two features each by its own', async () => {
    const two = await applyFeatureEdit(PART, createSpec({ edges: [0, 1] }, { parts: [bucket(0, 'endEdges', 1), bucket(0, 'endEdges', 0)] }));
    expect(two.error).toBeUndefined();
    expect(writtenLine(two.newCode)).toBe(`  flange(40, [tb.endEdges(1), tb.endEdges(0)]).name('Flange 1');`);

    const outline = await applyFeatureEdit(PART, createSpec({ miter: false }, { parts: [wholeBucket(0, 'endEdges')] }));
    expect(outline.error).toBeUndefined();
    expect(writtenLine(outline.newCode)).toBe(`  flange(40, tb.endEdges()).miter(false).name('Flange 1');`);

    // A flange on the tab's edge and on the end of an earlier flange.
    const first = await applyFeatureEdit(PART, createSpec());
    const mixed = await applyFeatureEdit(first.newCode, createSpec({ edges: [0, 1], cornerRelief: 'round' }, {
      producers: [tabAt(10), flangeAt(12)],
      parts: [bucket(0, 'endEdges', 3), bucket(1, 'endEdges', 0)],
    }));
    expect(mixed.error).toBeUndefined();
    expect(mixed.newCode.split('\n').slice(11, 13)).toEqual([
      `  const fg = flange(40, tb.endEdges(1)).name('Flange 1');`,
      `  flange(40, [tb.endEdges(3), fg.endEdges(0)]).cornerRelief('round').name('Flange 2');`,
    ]);
  });

  it('ends the wall on each kind of target: an origin plane, a plane statement, a picked face', async () => {
    const standard = await applyFeatureEdit(PART, createSpec({ length: null, upTo: { kind: 'standard', plane: 'xz' } }));
    expect(writtenLine(standard.newCode)).toBe(`  flange(tb.endEdges(1)).upTo('xz').name('Flange 1');`);

    const plane = await applyFeatureEdit(PART, createSpec({ length: null, upTo: { kind: 'plane', producer: 1 } }, {
      producers: [tabAt(10), planeAt(11)],
    }));
    expect(plane.error).toBeUndefined();
    expect(writtenLine(plane.newCode)).toBe(`  flange(tb.endEdges(1)).upTo(p).name('Flange 1');`);

    // The face is written as its selector: .upTo() takes the face itself.
    const face = await applyFeatureEdit(PART, createSpec({ length: null, upTo: { kind: 'selector', part: 1 } }, {
      parts: [bucket(0, 'endEdges', 1), bucket(0, 'sideFaces', 2)],
    }));
    expect(face.error).toBeUndefined();
    expect(writtenLine(face.newCode)).toBe(`  flange(tb.endEdges(1)).upTo(tb.sideFaces(2)).name('Flange 1');`);
  });

  it('refuses a spec that is no flange\'s', async () => {
    const malformed = 'malformed flange edit spec';
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec({}, { flange: undefined }), malformed],
      [createSpec({ op: 'remove' as never }), `${malformed}: op must be "add" or "new"`],
      [createSpec({ flip: 'yes' as never }), `${malformed}: flip must be a boolean`],
      [createSpec({ position: 'inside' as never }), `${malformed}: position must be "material-inside" or "material-outside" or "bend-outside"`],
      [createSpec({ from: 'edge' as never }), `${malformed}: from must be "outer" or "inner" or "bend"`],
      [createSpec({ angle: 180 }), `${malformed}: the angle must be a number more than 0 and less than 180, or an expression`],
      [createSpec({ radius: 0 }), `${malformed}: the bend radius must be a number greater than 0, or an expression`],
      [createSpec({ kFactor: 1.5 }), `${malformed}: the K-factor must be a number from 0 to 1, or an expression`],
      [createSpec({ length: 0 }), `${malformed}: the length must be a number greater than 0, or an expression`],
      [createSpec({ length: null }), `${malformed}: a flange needs a length, or an upTo target to end the wall on`],
      [createSpec({ upTo: { kind: 'standard', plane: 'xy' } }), `${malformed}: a flange takes a length or an upTo target, not both`],
      [
        createSpec({ length: null, upTo: { kind: 'standard', plane: 'xy' }, from: 'inner' }),
        `${malformed}: from must be "outer" beside an upTo target: the wall ends on the target`,
      ],
      [createSpec({ length: null, upTo: { kind: 'plane', producer: 0 } }), `${malformed}: the target references a non-plane producer`],
      [createSpec({ edges: [1] }), `${malformed}: every selector part belongs to the edges or to the target, once`],
      [createSpec({}, { parts: [bucket(0, 'endEdges', 1), bucket(0, 'endEdges', 0)] }), `${malformed}: every selector part belongs to the edges or to the target, once`],
      [createSpec({ edges: [0, 0] }), `${malformed}: every selector part belongs to the edges or to the target, once`],
      [createSpec({ edges: [] }), `${malformed}: edges must be a list of one or more selector parts`],
      [createSpec({ edges: undefined as never }), `${malformed}: edges must be a list of one or more selector parts`],
      [createSpec({ miter: 'no' as never }), `${malformed}: miter must be a boolean`],
      [createSpec({ cornerRelief: 'tear' as never }), `${malformed}: cornerRelief must be null or "square" or "round" or "closed"`],
      [createSpec({ gap: 0 }), `${malformed}: the gap must be a number greater than 0, or an expression`],
      [createSpec({ gap: -1 }), `${malformed}: the gap must be a number greater than 0, or an expression`],
      [createSpec({ placement: { kind: 'centred', width: 0 } }), `${malformed}: the width must be a number greater than 0, or an expression`],
      [createSpec({ placement: { kind: 'start', width: 10, offset: -1 } }), `${malformed}: the offset must be a number that is 0 or more, or an expression`],
      [createSpec({ relief: { type: 'tear', depth: 1, width: null } }), `${malformed}: a tear relief takes no depth and no width`],
      [createSpec({ relief: { type: 'obround', depth: null, width: 0 } }), `${malformed}: the relief width must be a number greater than 0, or an expression`],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

/** Flanges written by hand in several shapes (lines 9 to 24). */
const WRITTEN = src(
  `import { part, sketch, plane } from 'fluidcad/core';`,
  `import { sheetMetal, tab, flange } from "fluidcad/sheet-metal";`,
  ``,
  `export const bracket = part('Bracket', () => {`,
  `  const sm = sheetMetal(2);`,
  `  sketch('xy', () => {}).name('Sketch 1');`,
  `  const tb = tab().name('Tab 1');`,
  `  const p = plane('xy', 30).name('Plane 1');`,
  `  flange(40, tb.endEdges(1));`,
  `  const fg = flange(len, tb.endEdges(0)).angle(60).flip().position("material-outside").from("inner").radius(r).kFactor(0.4).width(50).offset(10, "end").relief("obround", { depth: 1, width: w / 2 }).rules(sm).name('Lip'); // the lip`,
  `  flange(tb.startEdges(0)).upTo(p).new();`,
  `  flange(20, fg.endEdges(0))`,
  `    .inset(25, 15)`,
  `    .add()`,
  `    .relief('tear');`,
  `  flange(40, ...edges);`,
  `  flange(40, tb.endEdges(1)).width(50).offset(10, side);`,
  `  flange(40, tb.endEdges(1)).relief('obround', size);`,
  `  flange(40, tb.endEdges(1)).scope(tb);`,
  `  flange(40, tb.endEdges(1)).upTo(p);`,
  `  flange(tb.endEdges(1));`,
  `  flange(40, tb.endEdges(1)).offset(10);`,
  `  flange(40, tb.endEdges(1)).inset(5, 5).width(20);`,
  `  flange(40, tb.endEdges(1)).name('Ear').flip();`,
  `});`,
);

const parsedFlange = (fields: Record<string, unknown> = {}) => ({
  feature: 'flange', op: 'add', edgeText: 'tb.endEdges(1)', lengthText: '40', upToText: null, angleText: null,
  flip: false, position: 'material-inside', from: 'outer', radiusText: null, kFactorText: null,
  placement: { kind: 'full' }, relief: null, miter: true, gapText: null, cornerRelief: null, rulesText: null, ...fields,
});

/** Flanges on several edges, written by hand (lines 6 to 12). */
const CORNERS = src(
  `import { part, sketch } from 'fluidcad/core';`,
  `import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';`,
  `export const tray = part('Tray', () => {`,
  `  sheetMetal(2);`,
  `  const tb = tab().name('Tab 1');`,
  `  flange(20, [tb.endEdges(0), tb.endEdges(1)]).miter(false).gap(0.5).cornerRelief('round');`,
  `  flange(20, tb.endEdges()).cornerRelief("closed").gap(g / 2).miter(true).name('Tray');`,
  `  flange(20, [`,
  `    tb.endEdges(2), // the back`,
  `    tb.endEdges(3),`,
  `  ]).miter();`,
  `  flange(20, tb.endEdges()).miter(on);`,
  `});`,
);

describe('reading the flange statement', () => {
  it('reads the arguments and every chain, each value as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({ ok: true, parsed: parsedFlange(), statement: `flange(40, tb.endEdges(1))` });
    const lip = await parseFeatureStatement(WRITTEN, 10);
    expect(lip.ok && lip.parsed).toEqual(parsedFlange({
      edgeText: 'tb.endEdges(0)', lengthText: 'len', angleText: '60', flip: true,
      position: 'material-outside', from: 'inner', radiusText: 'r', kFactorText: '0.4',
      placement: { kind: 'end', widthText: '50', offsetText: '10' },
      relief: { type: 'obround', depthText: '1', widthText: 'w / 2' },
      rulesText: 'sm',
    }));
    const upTo = await parseFeatureStatement(WRITTEN, 11);
    expect(upTo.ok && upTo.parsed).toEqual(parsedFlange({ op: 'new', edgeText: 'tb.startEdges(0)', lengthText: null, upToText: 'p' }));
    // Over several lines, the chains in another order, .add() read as the default it is.
    const multiline = await parseFeatureStatement(WRITTEN, 12);
    expect(multiline.ok && multiline.parsed).toEqual(parsedFlange({
      edgeText: 'fg.endEdges(0)', lengthText: '20',
      placement: { kind: 'both', startText: '25', endText: '15' },
      relief: { type: 'tear', depthText: null, widthText: null },
    }));
  });

  it('reads each width placement back as the placement that wrote it', async () => {
    const cases: [FlangeOptions['placement'], Record<string, unknown>][] = [
      [{ kind: 'full' }, { kind: 'full' }],
      [{ kind: 'centred', width: 50 }, { kind: 'centred', widthText: '50' }],
      [{ kind: 'start', width: 50, offset: 10 }, { kind: 'start', widthText: '50', offsetText: '10' }],
      [{ kind: 'end', width: 50, offset: 'gap' }, { kind: 'end', widthText: '50', offsetText: 'gap' }],
      [{ kind: 'both', start: 25, end: 15 }, { kind: 'both', startText: '25', endText: '15' }],
    ];
    for (const [placement, read] of cases) {
      const code = src(renderFlangeStatement({ ...DEFAULTS, placement }, { edge: 'tb.endEdges(1)', length: '40', upTo: null }));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedFlange({ placement: read }));
    }
  });

  it('reads back every other chain it writes', async () => {
    const lengthMode = { edge: 'tb.endEdges(1)', length: '40', upTo: null };
    const cases: [Partial<FlangeOptions>, Parameters<typeof renderFlangeStatement>[1], Record<string, unknown>][] = [
      [{ angle: 60 }, lengthMode, { angleText: '60' }],
      [{ flip: true }, lengthMode, { flip: true }],
      [{ position: 'bend-outside' }, lengthMode, { position: 'bend-outside' }],
      [{ from: 'bend' }, lengthMode, { from: 'bend' }],
      [{ radius: 1, kFactor: 'k' }, lengthMode, { radiusText: '1', kFactorText: 'k' }],
      [{ op: 'new' }, lengthMode, { op: 'new' }],
      [{ relief: { type: 'rectangle', depth: null, width: null } }, lengthMode, { relief: { type: 'rectangle', depthText: null, widthText: null } }],
      [{ relief: { type: 'obround', depth: 1, width: null } }, lengthMode, { relief: { type: 'obround', depthText: '1', widthText: null } }],
      [{ relief: { type: 'obround', depth: null, width: 2 } }, lengthMode, { relief: { type: 'obround', depthText: null, widthText: '2' } }],
      [{ relief: { type: 'obround', depth: 1, width: 2 } }, lengthMode, { relief: { type: 'obround', depthText: '1', widthText: '2' } }],
      [{}, { ...lengthMode, rules: 'sm' }, { rulesText: 'sm' }],
      [{}, { edge: 'e', length: null, upTo: `'xy'` }, { edgeText: 'e', lengthText: null, upToText: `'xy'` }],
      [{}, { edge: 'e', length: null, upTo: 'box.endFaces()' }, { edgeText: 'e', lengthText: null, upToText: 'box.endFaces()' }],
    ];
    for (const [fields, texts, read] of cases) {
      const code = src(renderFlangeStatement({ ...DEFAULTS, ...fields }, texts));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedFlange(read));
    }
  });

  it('reads several edges as the argument written, a list kept whole, and the corner chains', async () => {
    const pair = await parseFeatureStatement(CORNERS, 6);
    expect(pair.ok && pair.parsed).toEqual(parsedFlange({
      edgeText: '[tb.endEdges(0), tb.endEdges(1)]', lengthText: '20', miter: false, gapText: '0.5', cornerRelief: 'round',
    }));
    const outline = await parseFeatureStatement(CORNERS, 7);
    expect(outline.ok && outline.parsed).toEqual(parsedFlange({
      edgeText: 'tb.endEdges()', lengthText: '20', miter: true, gapText: 'g / 2', cornerRelief: 'closed',
    }));
    const multiline = await parseFeatureStatement(CORNERS, 8);
    expect(multiline.ok && multiline.parsed).toEqual(parsedFlange({
      edgeText: '[\n    tb.endEdges(2), // the back\n    tb.endEdges(3),\n  ]', lengthText: '20',
    }));
    expect(await parseFeatureStatement(CORNERS, 12)).toEqual({ ok: false, reason: 'the .miter() argument is not true or false — edit it in the source' });
  });

  it('reads back the corner chains it writes', async () => {
    const cases: [Partial<FlangeOptions>, Record<string, unknown>][] = [
      [{ miter: false }, { miter: false }],
      [{ gap: 0.5 }, { gapText: '0.5' }],
      [{ gap: 'g' }, { gapText: 'g' }],
      [{ cornerRelief: 'square' }, { cornerRelief: 'square' }],
      [{ cornerRelief: 'closed' }, { cornerRelief: 'closed' }],
      [{ miter: false, gap: 1, cornerRelief: 'round' }, { miter: false, gapText: '1', cornerRelief: 'round' }],
    ];
    for (const [fields, read] of cases) {
      const code = src(renderFlangeStatement({ ...DEFAULTS, ...fields }, { edge: '[tb.endEdges(1), tb.endEdges(0)]', length: '40', upTo: null }));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok && parsed.parsed, code).toEqual(parsedFlange({ edgeText: '[tb.endEdges(1), tb.endEdges(0)]', ...read }));
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [16, 'flange() takes a length and its edges, or its edges alone — edit it in the source'],
      [17, `the .offset() end is not 'start' or 'end' — edit it in the source`],
      [18, 'the .relief() size is not an object of a depth and a width — edit it in the source'],
      [19, 'a flange takes no .scope() — edit it in the source'],
      [20, 'the flange has both a length and an .upTo() target — edit it in the source'],
      [21, 'the flange has neither a length nor an .upTo() target — edit it in the source'],
      [22, 'the flange chains .offset() without a .width() — edit it in the source'],
      [23, 'the flange chains .inset() beside .width() or .offset() — edit it in the source'],
      [24, 'a .flip() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
    const more: [string, string][] = [
      [`flange(40, e).angle();`, 'the .angle() argument is not a plain number or expression — edit it in the source'],
      [`flange(40, e).position(where);`, `the .position() argument is not 'material-inside' or 'material-outside' or 'bend-outside' — edit it in the source`],
      [`flange(40, e).from('middle');`, `the .from() argument is not 'outer' or 'inner' or 'bend' — edit it in the source`],
      [`flange(40, e).relief(kind);`, `the .relief() type is not 'rectangle' or 'obround' or 'tear' — edit it in the source`],
      [`flange(40, e).inset(5);`, 'the .inset() arguments are not two plain numbers or expressions — edit it in the source'],
      [`flange(40, e).remove();`, 'a flange takes no .remove() — edit it in the source'],
      [`flange(e).upTo(a, b);`, 'the .upTo() chain takes the one target — edit it in the source'],
      [`flange(40, e).rules();`, 'the .rules() chain takes the one rules statement — edit it in the source'],
      [`flange(40, e).flip(true);`, 'the .flip() chain has arguments the dialog cannot edit'],
      [`flange(40, e).new().add();`, 'the statement chains more than one operation — edit it in the source'],
      [`flange(40, e).miter('off');`, 'the .miter() argument is not true or false — edit it in the source'],
      [`flange(40, e).miter(false, 1);`, 'the .miter() argument is not true or false — edit it in the source'],
      [`flange(40, e).cornerRelief('tear');`, `the .cornerRelief() argument is not 'square' or 'round' or 'closed' — edit it in the source`],
      [`flange(40, e).cornerRelief(kind);`, `the .cornerRelief() argument is not 'square' or 'round' or 'closed' — edit it in the source`],
      [`flange(40, e).gap();`, 'the .gap() argument is not a plain number or expression — edit it in the source'],
    ];
    for (const [statement, reason] of more) {
      expect(await parseFeatureStatement(src(statement), 1), statement).toEqual({ ok: false, reason });
    }
  });
});

/** The options line 10 of {@link WRITTEN} reads as, restated as an edit sends them. */
const LIP: FlangeOptions = {
  op: 'add', angle: 60, flip: true, position: 'material-outside', from: 'inner', radius: 'r', kFactor: 0.4,
  placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 'w / 2' },
  miter: true, gap: null, cornerRelief: null,
};

function editSpec(line: number, fields: Partial<FlangeEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'flange',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, flange: { ...DEFAULTS, upTo: null, ...fields } },
    ...extra,
  };
}

describe('editing the flange statement', () => {
  /** The lines of `after` that differ from `before`'s, by index. */
  const changed = (before: string, after: string): number[] => {
    const a = before.split('\n');
    const b = after.split('\n');
    expect(b.length).toBe(a.length);
    return a.flatMap((line, i) => (line === b[i] ? [] : [i + 1]));
  };
  const lineOf = (code: string, line: number) => code.split('\n')[line - 1];

  it('changes one option and keeps the edge, the length, the rules, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, { ...LIP, angle: 45 }));
    expect(result.error).toBeUndefined();
    expect(changed(WRITTEN, result.newCode)).toEqual([10]);
    expect(lineOf(result.newCode, 10)).toBe(
      `  const fg = flange(len, tb.endEdges(0)).angle(45).flip().position('material-outside').from('inner').radius(r).kFactor(0.4)`
      + `.width(50).offset(10, 'end').relief('obround', { depth: 1, width: w / 2 }).rules(sm).name('Lip'); // the lip`,
    );
  });

  it('takes options away again: back to the defaults, the rules and the name left as written', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10));
    expect(result.error).toBeUndefined();
    expect(lineOf(result.newCode, 10)).toBe(`  const fg = flange(len, tb.endEdges(0)).rules(sm).name('Lip'); // the lip`);
  });

  it('adds a chain to a bare flange and takes it away again', async () => {
    const flipped = await applyFeatureEdit(WRITTEN, editSpec(9, { flip: true }));
    expect(changed(WRITTEN, flipped.newCode)).toEqual([9]);
    expect(lineOf(flipped.newCode, 9)).toBe(`  flange(40, tb.endEdges(1)).flip();`);
    expect((await applyFeatureEdit(flipped.newCode, editSpec(9))).newCode).toBe(WRITTEN);
  });

  it('replaces the length, or keeps the one the statement has', async () => {
    const replaced = await applyFeatureEdit(WRITTEN, editSpec(9, { length: 'len / 2' }));
    expect(lineOf(replaced.newCode, 9)).toBe(`  flange(len / 2, tb.endEdges(1));`);
    const kept = await applyFeatureEdit(WRITTEN, editSpec(9, { length: null, op: 'new' }));
    expect(lineOf(kept.newCode, 9)).toBe(`  flange(40, tb.endEdges(1)).new();`);
  });

  it('re-picks the edges: the new selector in place of the argument, its producer bound', async () => {
    const code = src(
      `import { tab, flange } from 'fluidcad/sheet-metal';`,
      `tab().name('Tab 1');`,
      `const lid = tab();`,
      `flange(40, lid.endEdges(1)).flip().name('Lip');`,
    );
    const spec = editSpec(4, { flip: true, edges: [0] }, { producers: [tabAt(2, 0)], parts: [bucket(0, 'startEdges', 2)] });
    const result = await applyFeatureEdit(code, spec);
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(1, 4)).toEqual([
      `const tb = tab().name('Tab 1');`,
      `const lid = tab();`,
      `flange(40, tb.startEdges(2)).flip().name('Lip');`,
    ]);
  });

  it('changes the gap of a flange on several edges and keeps its edge list, as written, and every other chain', async () => {
    const result = await applyFeatureEdit(CORNERS, editSpec(6, { miter: false, gap: 1, cornerRelief: 'round' }));
    expect(result.error).toBeUndefined();
    expect(changed(CORNERS, result.newCode)).toEqual([6]);
    expect(lineOf(result.newCode, 6)).toBe(`  flange(20, [tb.endEdges(0), tb.endEdges(1)]).miter(false).gap(1).cornerRelief('round');`);
    // A list written over several lines is kept as written; turning the mitre back on drops the chain.
    const multiline = await applyFeatureEdit(CORNERS, editSpec(8, { gap: 0.25 }));
    expect(multiline.error).toBeUndefined();
    expect(multiline.newCode).toContain(`  flange(20, [\n    tb.endEdges(2), // the back\n    tb.endEdges(3),\n  ]).gap(0.25);\n`);
    const named = await applyFeatureEdit(CORNERS, editSpec(7, { cornerRelief: null, gap: null }));
    expect(lineOf(named.newCode, 7)).toBe(`  flange(20, tb.endEdges()).name('Tray');`);
  });

  it('re-picks several edges as a list in place of the argument, or one bucket whole', async () => {
    const list = await applyFeatureEdit(CORNERS, editSpec(7, { edges: [0, 1], cornerRelief: 'closed' }, {
      producers: [tabAt(5, 13)], parts: [bucket(0, 'endEdges', 0), bucket(0, 'startEdges', 1)],
    }));
    expect(list.error).toBeUndefined();
    expect(lineOf(list.newCode, 7)).toBe(`  flange(20, [tb.endEdges(0), tb.startEdges(1)]).cornerRelief('closed').name('Tray');`);
    const whole = await applyFeatureEdit(CORNERS, editSpec(6, { edges: [0], miter: false }, {
      producers: [tabAt(5, 13)], parts: [wholeBucket(0, 'endEdges')],
    }));
    expect(lineOf(whole.newCode, 6)).toBe(`  flange(20, tb.endEdges()).miter(false);`);
  });

  it('switches a length for a target and a target for a length', async () => {
    const toPlane = await applyFeatureEdit(WRITTEN, editSpec(9, { upTo: { kind: 'plane', producer: 0 } }, { producers: [planeAt(8)] }));
    expect(toPlane.error).toBeUndefined();
    expect(lineOf(toPlane.newCode, 9)).toBe(`  flange(tb.endEdges(1)).upTo(p);`);
    const toStandard = await applyFeatureEdit(WRITTEN, editSpec(10, { ...LIP, from: 'outer', upTo: { kind: 'standard', plane: 'yz' } }));
    expect(lineOf(toStandard.newCode, 10)).toContain(`flange(tb.endEdges(0)).angle(60).flip().position('material-outside').upTo('yz').radius(r)`);
    const toFace = await applyFeatureEdit(WRITTEN, editSpec(9, { upTo: { kind: 'selector', part: 0 } }, {
      producers: [{ ...tabAt(7, 13) }], parts: [bucket(0, 'sideFaces', 1)],
    }));
    expect(toFace.error).toBeUndefined();
    expect(lineOf(toFace.newCode, 9)).toBe(`  flange(tb.endEdges(1)).upTo(tb.sideFaces(1));`);

    const toLength = await applyFeatureEdit(WRITTEN, editSpec(11, { op: 'new', length: 25 }));
    expect(lineOf(toLength.newCode, 11)).toBe(`  flange(25, tb.startEdges(0)).new();`);
  });

  it('keeps the target as written, or re-sources it', async () => {
    const kept = await applyFeatureEdit(WRITTEN, editSpec(11, { upTo: { kind: 'keep' }, flip: true }));
    expect(lineOf(kept.newCode, 11)).toBe(`  flange(tb.startEdges(0)).flip().upTo(p);`);
    const resourced = await applyFeatureEdit(WRITTEN, editSpec(11, { op: 'new', upTo: { kind: 'standard', plane: 'xy' } }));
    expect(lineOf(resourced.newCode, 11)).toBe(`  flange(tb.startEdges(0)).upTo('xy').new();`);
  });

  it('rewrites a statement written over several lines as one, .add() left out', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(12, {
      placement: { kind: 'both', start: 25, end: 15 }, relief: { type: 'tear', depth: null, width: null }, flip: true,
    }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  flange(20, fg.endEdges(0)).flip().inset(25, 15).relief('tear');\n  flange(40, ...edges);`);
  });

  it('refuses a stale statement, another kind of statement, a bad option, an end it cannot write and a statement it cannot read', async () => {
    const malformed = 'malformed flange edit spec';
    const stale = await applyFeatureEdit(WRITTEN, editSpec(9, {}, {
      edit: { line: 9, column: 0, flange: { ...DEFAULTS, upTo: null }, expectedStatement: 'flange(30, tb.endEdges(1))' },
    }));
    expect(stale).toEqual({ newCode: WRITTEN, error: 'the statement changed since the dialog opened — re-open it to edit the current code' });
    const other = await applyFeatureEdit(WRITTEN, editSpec(7));
    expect(other.error).toMatch(/the statement at line 7 is a tab, expected a flange/);
    const cases: [number, Partial<FlangeEdit>, string][] = [
      [9, { op: 'remove' as never }, `${malformed}: op must be "add" or "new"`],
      [9, { length: 0 }, `${malformed}: the length must be a number greater than 0, or an expression`],
      [9, { length: 30, upTo: { kind: 'standard', plane: 'xy' } }, `${malformed}: a flange takes a length or an upTo target, not both`],
      [9, { upTo: { kind: 'keep' } }, `${malformed}: the statement has no .upTo() target to keep`],
      [9, { from: 'inner', upTo: { kind: 'standard', plane: 'xy' } }, `${malformed}: from must be "outer" beside an upTo target: the wall ends on the target`],
      [9, { edges: [0] }, `${malformed}: every selector part belongs to the edges or to the target, once`],
      [9, { edges: [] }, `${malformed}: edges must be a list of one or more selector parts`],
      [9, { gap: 0 }, `${malformed}: the gap must be a number greater than 0, or an expression`],
      [9, { cornerRelief: 'tear' as never }, `${malformed}: cornerRelief must be null or "square" or "round" or "closed"`],
      // A wall that ended on a target has no length to keep.
      [11, {}, `${malformed}: a flange needs a length, or an upTo target to end the wall on`],
      [11, { upTo: { kind: 'plane', producer: 0 } }, `${malformed}: the target references a non-plane producer`],
    ];
    for (const [line, fields, error] of cases) {
      expect(await applyFeatureEdit(WRITTEN, editSpec(line, fields)), error).toEqual({ newCode: WRITTEN, error });
    }
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(19));
    expect(unreadable.error).toBe('a flange takes no .scope() — edit it in the source');
  });
});

describe('the kind, name and binding of a flange', () => {
  it('is the flange dialog kind, named Flange n', async () => {
    const tree = (await getJavaScriptParser()).parse(PART);
    const call = findEditableCallAt(tree, splitLines(PART), 10)!;
    expect(displayTypeOf('flange', 'flange')).toBe('Flange');
    expect(FeatureNames.chainFor(tree, 'flange', undefined, 'flange')).toBe(`.name('Flange 1')`);
    const written = (await getJavaScriptParser()).parse(WRITTEN);
    const flangeCall = findEditableCallAt(written, splitLines(WRITTEN), 9)!;
    expect(editableKindOf(decomposeChain(flangeCall)!, flangeCall)).toBe('flange');
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('tab');
  });

  it('binds as a producer — a later flange picks its endEdges — and as a repeat target', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('flange', 'flange')).toBe(true);
    expect(callees.produces('feature', 'flange')).toBe(true);
    expect(callees.produces('helix', 'flange')).toBe(false);
  });

  it('names a later flange\'s edge through the flange that made it', async () => {
    const first = await applyFeatureEdit(PART, createSpec());
    const spec = createSpec({}, {
      producers: [{ line: 12, column: 2, featureType: 'flange', nameHint: 'fg', bind: true }],
      parts: [bucket(0, 'endEdges', 0)],
    });
    const second = await applyFeatureEdit(first.newCode, spec);
    expect(second.error).toBeUndefined();
    expect(second.newCode.split('\n').slice(11, 13)).toEqual([
      `  const fg = flange(40, tb.endEdges(1)).name('Flange 1');`,
      `  flange(40, fg.endEdges(0)).name('Flange 2');`,
    ]);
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

const edgePick = (index: number) => ({ kind: 'edge', shapeId: 'tab1', index });

/** The fake engine host over {@link PART} for a picked outline: its four edges synthesize as the tab's whole bucket. */
const outlineServer = routes.fakeHost(picks => ({
  producers: [tabAt(10)],
  parts: picks.length === 4 ? [wholeBucket(0, 'endEdges')] : picks.map(pick => bucket(0, 'endEdges', pick.sub.index)),
}));
const facePick = (index: number) => ({ kind: 'face', shapeId: 'tab1', index });
const faceEntity = (index: number) => ({ shapeId: 'tab1', sub: { type: 'face', index } });

/** A create request over {@link PART}: 40 long on the picked edge 1, every option at its default. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'flange', op: 'add', edges: [edgePick(1)], length: 40, upTo: null, angle: null, flip: false,
  position: 'material-inside', from: 'outer', radius: null, kFactor: null, placement: { kind: 'full' }, relief: null,
  miter: true, gap: null, cornerRelief: null,
  ...fields,
});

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
    expect(preview).toEqual({ status: 200, body: { success: true, preview: `flange(40, tb.endEdges(1))` } });
    expect(routes.relayed).toEqual([]);
    // The edges are synthesized together, by the flange's own kind.
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['flange', [{ shapeId: 'tab1', sub: { type: 'edge', index: 1 } }]],
    ]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'flange',
      filePath: FILE,
      flange: { ...DEFAULTS, edges: [0], length: 40, upTo: null },
      producers: [tabAt(10)],
      parts: [bucket(0, 'endEdges', 1)],
    });
    expect(writtenLine(await routes.written(base, PART))).toBe(`  flange(40, tb.endEdges(1)).name('Flange 1');`);
  });

  it('takes several edges: a list of their selectors, or an outline picked whole as its accessor', async () => {
    const base = await routes.serve(outlineServer);
    const two = await routes.previewed(base, request({ edges: [edgePick(1), edgePick(0)], cornerRelief: 'round' }));
    expect(two).toBe(`flange(40, [tb.endEdges(1), tb.endEdges(0)]).cornerRelief('round')`);
    expect(routes.synthesized.map(call => [call.feature, call.picks.length])).toEqual([['flange', 2]]);

    const outline = request({ edges: [0, 1, 2, 3].map(edgePick), length: 20, miter: false, gap: 0.5 });
    expect(await routes.previewed(base, outline)).toBe(`flange(20, tb.endEdges()).miter(false).gap(0.5)`);
    expect((await post(`${base}/apply-feature`, outline)).status).toBe(200);
    expect(routes.relayed[0].spec.flange).toMatchObject({ edges: [0], miter: false, gap: 0.5, cornerRelief: null });
    expect(writtenLine(await routes.written(base, PART))).toBe(`  flange(20, tb.endEdges()).miter(false).gap(0.5).name('Flange 1');`);
  });

  it('takes a narrow face for the edge, every option, and a value the dialog declared', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ edges: [facePick(0)] }, `flange(40, tb.sideFaces(0))`],
      [{ edges: [edgePick(1), facePick(2)] }, `flange(40, [tb.endEdges(1), tb.sideFaces(2)])`],
      [{ miter: false }, `flange(40, tb.endEdges(1)).miter(false)`],
      [{ gap: 'g / 2' }, `flange(40, tb.endEdges(1)).gap(g / 2)`],
      [{ cornerRelief: 'square' }, `flange(40, tb.endEdges(1)).cornerRelief('square')`],
      [{ angle: 60, flip: true }, `flange(40, tb.endEdges(1)).angle(60).flip()`],
      [{ angle: 90 }, `flange(40, tb.endEdges(1))`],
      [{ position: 'bend-outside', from: 'bend' }, `flange(40, tb.endEdges(1)).position('bend-outside').from('bend')`],
      [{ radius: 1, kFactor: '0.4' }, `flange(40, tb.endEdges(1)).radius(1).kFactor(0.4)`],
      [{ placement: { kind: 'centred', width: 50 } }, `flange(40, tb.endEdges(1)).width(50)`],
      [{ placement: { kind: 'start', width: 50, offset: 10 } }, `flange(40, tb.endEdges(1)).width(50).offset(10)`],
      [{ placement: { kind: 'end', width: 50, offset: 10 } }, `flange(40, tb.endEdges(1)).width(50).offset(10, 'end')`],
      [{ placement: { kind: 'both', start: 25, end: 15 } }, `flange(40, tb.endEdges(1)).inset(25, 15)`],
      [{ relief: { type: 'obround' } }, `flange(40, tb.endEdges(1)).relief('obround')`],
      [{ relief: { type: 'obround', depth: 1 } }, `flange(40, tb.endEdges(1)).relief('obround', { depth: 1 })`],
      [{ relief: { type: 'rectangle', width: 2, depth: null } }, `flange(40, tb.endEdges(1)).relief('rectangle', { width: 2 })`],
      [{ relief: { type: 'obround', depth: 1, width: 2 } }, `flange(40, tb.endEdges(1)).relief('obround', { depth: 1, width: 2 })`],
      [{ relief: { type: 'tear' } }, `flange(40, tb.endEdges(1)).relief('tear')`],
      [{ op: 'new' }, `flange(40, tb.endEdges(1)).new()`],
      [{ length: 'reach', newVariables: [{ name: 'reach', initializer: '40' }] }, `flange(reach, tb.endEdges(1))`],
    ];
    for (const [fields, statement] of cases) {
      expect(await routes.previewed(base, request(fields)), statement).toBe(statement);
    }
    // The fields a request leaves out are the defaults.
    expect(await routes.previewed(base, { feature: 'flange', edges: [edgePick(1)], length: 40 })).toBe(`flange(40, tb.endEdges(1))`);
  });

  it('ends the wall on each kind of target', async () => {
    const base = await routes.serve(fakeServer);
    const upTo = (target: unknown) => request({ length: null, upTo: target });
    expect(await routes.previewed(base, upTo({ kind: 'standard', plane: 'xy' }))).toBe(`flange(tb.endEdges(1)).upTo('xy')`);
    expect(await routes.previewed(base, upTo({ kind: 'plane', filePath: FILE, line: 11, column: 12 }))).toBe(`flange(tb.endEdges(1)).upTo(p)`);

    routes.synthesized = [];
    expect(await routes.previewed(base, upTo({ kind: 'face', entity: faceEntity(3) }))).toBe(`flange(tb.endEdges(1)).upTo(tb.sideFaces(3))`);
    expect(routes.synthesized.map(call => [call.feature, call.picks[0].sub])).toEqual([
      ['flange', { type: 'edge', index: 1 }],
      ['plane', { type: 'face', index: 3 }],
    ]);

    expect((await post(`${base}/apply-feature`, upTo({ kind: 'plane', filePath: FILE, line: 11, column: 12 }))).status).toBe(200);
    expect(routes.relayed[0].spec.flange.upTo).toEqual({ kind: 'plane', producer: 1 });
    expect(routes.relayed[0].spec.producers[1]).toEqual(planeAt(11));
    expect(writtenLine(await routes.written(base, PART))).toBe(`  flange(tb.endEdges(1)).upTo(p).name('Flange 1');`);
  });

  it('refuses what no flange is made from, before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const edgesShape = 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one';
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'op must be "add" or "new"'],
      [{ op: 'fuse' }, 'op must be "add" or "new"'],
      [{ edges: undefined }, edgesShape],
      [{ edges: [] }, edgesShape],
      [{ edges: edgePick(0) }, edgesShape],
      [{ edges: [edgePick(0), { kind: 'vertex', shapeId: 'tab1', index: 0 }] }, edgesShape],
      [{ edges: [{ kind: 'edge', shapeId: 'tab1' }] }, edgesShape],
      [{ miter: 'no' }, 'miter must be a boolean'],
      [{ cornerRelief: 'tear' }, 'cornerRelief must be null or "square" or "round" or "closed"'],
      [{ gap: 0 }, 'the gap must be a number greater than 0, or an expression'],
      [{ gap: -0.5 }, 'the gap must be a number greater than 0, or an expression'],
      [{ upTo: { kind: 'standard', plane: 'xy' } }, 'a flange takes a length or an upTo target, not both'],
      [{ length: null }, 'a flange needs a length, or an upTo target to end the wall on'],
      [{ length: undefined }, 'a flange needs a length, or an upTo target to end the wall on'],
      [{ length: 0 }, 'length must be a positive number or expression'],
      [{ length: -5 }, 'length must be a positive number or expression'],
      [
        { length: null, upTo: { kind: 'standard', plane: 'xy' }, from: 'inner' },
        'from must be "outer" beside an upTo target: the wall ends on the target',
      ],
      [{ length: null, upTo: { kind: 'standard', plane: 'top' } }, 'a standard flange target must be "xy", "xz" or "yz"'],
      [{ length: null, upTo: { kind: 'plane', filePath: FILE } }, 'a plane input must carry the plane {filePath, line}'],
      [{ length: null, upTo: { kind: 'face', entity: { shapeId: 'tab1', sub: { type: 'edge', index: 0 } } } }, 'a picked flange target must carry a {shapeId, sub:{type:"face", index}} pick'],
      [{ length: null, upTo: { kind: 'keep' } }, 'upTo must be null or {kind: "standard"|"plane"|"face", …}'],
      [{ relief: { type: 'tear', depth: 1 } }, 'a tear relief takes no depth and no width'],
      [{ relief: { type: 'tear', width: 2 } }, 'a tear relief takes no depth and no width'],
      [{ relief: { type: 'round' } }, 'relief must be null or {type: "rectangle"|"obround"|"tear", depth?, width?}'],
      [{ relief: 'obround' }, 'relief must be null or {type: "rectangle"|"obround"|"tear", depth?, width?}'],
      [{ relief: { type: 'obround', depth: -1 } }, 'the relief depth must be a number that is 0 or more, or an expression'],
      [{ relief: { type: 'obround', width: 0 } }, 'the relief width must be a number greater than 0, or an expression'],
      [
        { placement: { kind: 'middle', width: 50 } },
        'placement must be {kind: "full"}, {kind: "centred", width}, {kind: "start"|"end", width, offset} or {kind: "both", start, end}',
      ],
      [{ placement: { kind: 'centred' } }, 'the width must be a number greater than 0, or an expression'],
      [{ placement: { kind: 'centred', width: 0 } }, 'the width must be a number greater than 0, or an expression'],
      [{ placement: { kind: 'start', width: 50 } }, 'the offset must be a number that is 0 or more, or an expression'],
      [{ placement: { kind: 'end', width: 50, offset: -1 } }, 'the offset must be a number that is 0 or more, or an expression'],
      [{ placement: { kind: 'both', start: 5 } }, 'the inset from the end must be a number that is 0 or more, or an expression'],
      [{ position: 'inside' }, 'position must be "material-inside" or "material-outside" or "bend-outside"'],
      [{ from: 'edge' }, 'from must be "outer" or "inner" or "bend"'],
      [{ flip: 'yes' }, 'flip must be a boolean'],
      [{ angle: 0 }, 'the angle must be a number more than 0 and less than 180, or an expression'],
      [{ angle: 180 }, 'the angle must be a number more than 0 and less than 180, or an expression'],
      [{ radius: 0 }, 'the bend radius must be a number greater than 0, or an expression'],
      [{ kFactor: 2 }, 'the K-factor must be a number from 0 to 1, or an expression'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, request(fields)), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  it('refuses a target plane in another file than the edge\'s', async () => {
    const base = await routes.serve(fakeServer);
    const answer = await post(`${base}/apply-feature`, request({ length: null, upTo: { kind: 'plane', filePath: '/ws/other.part.js', line: 3 } }));
    expect(answer).toEqual({ status: 422, body: { success: false, reason: 'the flange target and the edges come from different files' } });
  });
});

/** The fake engine host of {@link WRITTEN}: a pick synthesizes on its tab `tb` (line 7). */
const writtenServer = routes.fakeHost(picks => ({
  producers: [tabAt(7, 13)],
  parts: picks.map(pick => bucket(0, pick.sub.type === 'edge' ? 'endEdges' : 'sideFaces', pick.sub.index)),
}));

describe('the edit route', () => {
  const target = { filePath: FILE, line: 10, column: 13 };
  const before = { index: 4, type: 'flange', line: 10, column: 13 };
  /** An edit of the lip (line 10 of {@link WRITTEN}), every option restated as it reads. */
  const edit = (fields: Record<string, unknown> = {}) => ({
    feature: 'flange', edit: target,
    op: 'add', angle: 60, flip: true, position: 'material-outside', from: 'inner', radius: 'r', kFactor: 0.4,
    placement: { kind: 'end', width: 50, offset: 10 }, relief: { type: 'obround', depth: 1, width: 'w / 2' },
    upTo: null, miter: true, gap: null, cornerRelief: null,
    ...fields,
  });
  const lip = (code: string) => code.split('\n')[9];

  beforeEach(() => {
    routes.reset(WRITTEN);
  });

  it('reads a written statement back and edits one option, the rest as written', async () => {
    const base = await routes.serve(writtenServer);
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body.ok).toBe(true);
    expect(parsed.body.parsed).toEqual(parsedFlange({
      edgeText: 'tb.endEdges(0)', lengthText: 'len', angleText: '60', flip: true,
      position: 'material-outside', from: 'inner', radiusText: 'r', kFactorText: '0.4',
      placement: { kind: 'end', widthText: '50', offsetText: '10' },
      relief: { type: 'obround', depthText: '1', widthText: 'w / 2' },
      rulesText: 'sm',
    }));

    const request = edit({ expectedStatement: parsed.body.statement, flip: false });
    const expected = `flange(len, tb.endEdges(0)).angle(60).position('material-outside').from('inner').radius(r).kFactor(0.4)`
      + `.width(50).offset(10, 'end').relief('obround', { depth: 1, width: w / 2 }).rules(sm)`;
    expect((await post(`${base}/apply-feature`, { ...request, preview: true })).body).toMatchObject({ success: true, preview: expected });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    const newCode = await routes.written(base, WRITTEN);
    expect(lip(newCode)).toBe(`  const fg = ${expected}.name('Lip'); // the lip`);
    expect(newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('re-picks the edges against the scene before the statement, synthesized together', async () => {
    const base = await routes.serve(writtenServer);
    const repick = edit({ edges: [edgePick(3)], before });
    expect((await post(`${base}/apply-feature`, { ...repick, preview: true })).body.preview).toContain(`flange(len, tb.endEdges(3)).angle(60)`);
    expect(routes.synthesized.map(call => [call.feature, call.picks, call.before])).toEqual([
      ['flange', [{ shapeId: 'tab1', sub: { type: 'edge', index: 3 } }], before],
    ]);
    expect((await post(`${base}/apply-feature`, repick)).status).toBe(200);
    expect(routes.relayed[0].spec.edit.flange.edges).toEqual([0]);
    expect(lip(await routes.written(base, WRITTEN))).toContain(`const fg = flange(len, tb.endEdges(3)).angle(60)`);

    const two = edit({ edges: [edgePick(3), edgePick(2)], before, gap: 0.5 });
    expect((await post(`${base}/apply-feature`, { ...two, preview: true })).body.preview)
      .toContain(`flange(len, [tb.endEdges(3), tb.endEdges(2)]).angle(60)`);
    expect((await post(`${base}/apply-feature`, { ...two, preview: true })).body.preview)
      .toContain(`.offset(10, 'end').gap(0.5).relief('obround', { depth: 1, width: w / 2 }).rules(sm)`);

    const unbounded = await post(`${base}/apply-feature`, edit({ edges: [edgePick(3)] }));
    expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
  });

  it('switches the wall between a length and a target', async () => {
    const base = await routes.serve(writtenServer);
    const plain = { feature: 'flange', edit: { filePath: FILE, line: 9, column: 2 }, op: 'add' };
    const preview = async (body: Record<string, unknown>) => (await post(`${base}/apply-feature`, { ...body, preview: true })).body;

    // A length for a target: a plane statement, an origin plane, a picked face.
    expect(await preview({ ...plain, upTo: { kind: 'plane', filePath: FILE, line: 8, column: 12 } }))
      .toMatchObject({ success: true, preview: `flange(tb.endEdges(1)).upTo(p)` });
    expect(await preview({ ...plain, upTo: { kind: 'standard', plane: 'xz' } }))
      .toMatchObject({ success: true, preview: `flange(tb.endEdges(1)).upTo('xz')` });
    expect(await preview({ ...plain, upTo: { kind: 'face', entity: faceEntity(2) }, before }))
      .toMatchObject({ success: true, preview: `flange(tb.endEdges(1)).upTo(tb.sideFaces(2))` });
    expect(routes.synthesized.at(-1)).toMatchObject({ feature: 'plane', before });

    // A target for a length, and a target kept as written beside another option.
    const upTo = { feature: 'flange', edit: { filePath: FILE, line: 11, column: 2 }, op: 'new' };
    expect(await preview({ ...upTo, length: 25, upTo: null }))
      .toMatchObject({ success: true, preview: `flange(25, tb.startEdges(0)).new()` });
    expect(await preview({ ...upTo, upTo: { kind: 'keep' }, flip: true }))
      .toMatchObject({ success: true, preview: `flange(tb.startEdges(0)).flip().upTo(p).new()` });
    // The length left out keeps the statement's own.
    expect(await preview({ ...plain, op: 'new' })).toMatchObject({ success: true, preview: `flange(40, tb.endEdges(1)).new()` });
  });

  it('refuses a bad option, an end it cannot write, a re-pick without its scene and a statement that changed', async () => {
    const base = await routes.serve(writtenServer);
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'op must be "add" or "new"'],
      [{ position: 'outside' }, 'position must be "material-inside" or "material-outside" or "bend-outside"'],
      [{ edges: [{ kind: 'vertex', shapeId: 'tab1', index: 0 }] }, 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one'],
      [{ edges: [] }, 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one'],
      [{ miter: 1 }, 'miter must be a boolean'],
      [{ cornerRelief: 'oval' }, 'cornerRelief must be null or "square" or "round" or "closed"'],
      [{ length: 30, from: 'outer', upTo: { kind: 'keep' } }, 'a flange takes a length or an upTo target, not both'],
      [{ upTo: { kind: 'keep' } }, 'from must be "outer" beside an upTo target: the wall ends on the target'],
      [{ from: 'outer', upTo: { kind: 'sketch' } }, 'upTo must be null or {kind: "standard"|"plane"|"face", …}'],
      [{ relief: { type: 'tear', depth: 1 } }, 'a tear relief takes no depth and no width'],
      [{ from: 'outer', upTo: { kind: 'face', entity: faceEntity(0) } }, 'before is required when an edit re-picks geometry'],
    ];
    for (const [fields, error] of cases) {
      expect(await post(`${base}/apply-feature`, edit(fields)), JSON.stringify(fields)).toEqual({ status: 400, body: { error } });
    }
    const refused: [Record<string, unknown>, string][] = [
      [{ expectedStatement: 'flange(40, tb.endEdges(0))' }, 'the statement changed since the dialog opened — re-open it to edit the current code'],
      [{ from: 'outer', upTo: { kind: 'keep' } }, 'malformed flange edit spec: the statement has no .upTo() target to keep'],
      [{ from: 'outer', upTo: { kind: 'plane', filePath: '/ws/other.part.js', line: 3 } }, 'a re-sourced input lives in a different file than the edited statement'],
    ];
    for (const [fields, reason] of refused) {
      const answer = await post(`${base}/apply-feature`, edit(fields));
      expect(answer, JSON.stringify(fields)).toEqual({ status: 422, body: { success: false, reason } });
    }
    expect(await post(`${base}/feature/parse`, { line: 19, filePath: FILE }))
      .toEqual({ status: 422, body: { error: 'a flange takes no .scope() — edit it in the source' } });
  });
});

describe('the preview route', () => {
  /** What the engine settles from the pick, as its answer carries it. */
  const derived = {
    originX: 0, originY: 0, originZ: 2, alongX: 1, alongY: 0, alongZ: 0, outwardX: 0, outwardY: -1, outwardZ: 0,
    upX: 0, upY: 0, upZ: 1, edgeLength: 100, spanStart: 25, spanLength: 60,
  };
  let received: any;
  let answer: any;
  const host = { ...fakeServer, featureGhost: async (ghost: unknown) => {
    received = ghost;
    return answer;
  } };

  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'flange', op: 'add', edges: [edgePick(1)], length: 40, upTo: null, angle: 90, flip: false,
    position: 'material-inside', from: 'outer', radius: null, kFactor: null,
    width: null, offset: null, offsetFrom: 'start', inset: null, relief: null, reliefDepth: null, reliefWidth: null,
    miter: true, gap: null, cornerRelief: null,
    ...fields,
  });
  /** The request the kernel receives for {@link body}. */
  const kernel = (fields: Record<string, unknown> = {}) => ({ ...body(), ...fields });

  beforeEach(() => {
    received = undefined;
    answer = { status: 200, solids: [], derived };
  });

  it('hands the kernel the request as sent and answers what it derived from the edge', async () => {
    const base = await routes.serve(host);
    expect(await post(`${base}/feature-ghost`, body())).toEqual({ status: 200, body: { success: true, solids: [], derived } });
    expect(received).toEqual(kernel());

    const full = {
      op: 'new', edges: [facePick(4), edgePick(2)], angle: 60, flip: true, position: 'bend-outside', from: 'bend', radius: 1, kFactor: 0.4,
      width: 50, offset: 10, offsetFrom: 'end', relief: 'obround', reliefDepth: 1, reliefWidth: 2,
      miter: false, gap: 0.5, cornerRelief: 'round',
    };
    await post(`${base}/feature-ghost`, body(full));
    expect(received).toEqual(kernel(full));
    await post(`${base}/feature-ghost`, body({ inset: [25, 15] }));
    expect(received).toEqual(kernel({ inset: [25, 15] }));
  });

  it('passes each kind of target in place of the length', async () => {
    const base = await routes.serve(host);
    const targets = [
      { kind: 'standard', plane: 'xy' },
      { kind: 'plane', filePath: FILE, line: 11 },
      { kind: 'face', shapeId: 'box1', index: 5 },
    ];
    for (const upTo of targets) {
      await post(`${base}/feature-ghost`, body({ length: null, upTo }));
      expect(received, upTo.kind).toEqual(kernel({ length: null, upTo }));
    }
  });

  it('reads the fields a request leaves out as the statement\'s defaults, and resolves a value where the statement will sit', async () => {
    routes.currentCode = src(
      `import { part, param } from 'fluidcad/core';`,
      `export const bracket = part('Bracket', () => {`,
      `  const reach = param('Reach', 30);`,
      `});`,
    );
    const base = await routes.serve(host);
    await post(`${base}/feature-ghost`, {
      feature: 'flange', op: 'add', edges: [edgePick(1)], length: 'reach + 10', inset: ['reach / 2', 5], gap: 'reach / 60',
      valueScope: { kind: 'append', filePath: FILE, line: 2, column: 23 },
    });
    expect(received).toEqual(kernel({ length: 40, inset: [15, 5], gap: 0.5 }));
  });

  it('passes the kernel\'s refusal through, in the build\'s words', async () => {
    const base = await routes.serve(host);
    answer = { status: 200, reason: 'A flange needs a straight edge.', surface: true };
    expect(await post(`${base}/feature-ghost`, body())).toEqual({
      status: 200, body: { success: false, reason: 'A flange needs a straight edge.', surface: true },
    });
  });

  it('refuses a request no flange preview is built from', async () => {
    const base = await routes.serve(host);
    const cases: [Record<string, unknown>, string][] = [
      [{ op: 'remove' }, 'Invalid op'],
      [{ op: undefined }, 'Invalid op'],
      [{ edges: undefined }, 'Invalid flange edges'],
      [{ edges: [] }, 'Invalid flange edges'],
      [{ edges: edgePick(1) }, 'Invalid flange edges'],
      [{ edges: [{ kind: 'vertex', shapeId: 'tab1', index: 0 }] }, 'Invalid flange edges'],
      [{ miter: 'yes' }, 'Invalid miter'],
      [{ cornerRelief: 'tear' }, 'Invalid corner relief'],
      [{ gap: {} }, 'Invalid dimension'],
      [{ length: null }, 'A flange ends at a length or on a target'],
      [{ upTo: { kind: 'standard', plane: 'xy' } }, 'A flange ends at a length or on a target'],
      [{ length: null, upTo: { kind: 'standard', plane: 'top' } }, 'Invalid flange target'],
      [{ length: null, upTo: { kind: 'sketchEdge', filePath: FILE, line: 3 } }, 'Invalid flange target'],
      [{ length: {} }, 'Invalid dimension'],
      [{ kFactor: [] }, 'Invalid dimension'],
      [{ angle: {} }, 'Invalid dimension'],
      [{ position: 'inside' }, 'Invalid position'],
      [{ from: 'edge' }, 'Invalid length reference'],
      [{ offsetFrom: 'middle' }, 'Invalid offset end'],
      [{ inset: [5] }, 'Invalid inset'],
      [{ inset: 5 }, 'Invalid inset'],
      [{ relief: 'round' }, 'Invalid relief'],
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

  /** The code the scene below mirrors: a 100 × 60 tab, 2 thick, on the XY plane (line 5). */
  const STAGED = src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0]) })`,
    `tab()`,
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
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, body: base.getShapes().find(shape => shape.isSolid())! };
  }

  it('names the picked edge through its tab, previews the wall with the edge\'s frame, and builds the statement it writes', async () => {
    const { scene, body } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    // The top edge along y = 0, from x = 0 to x = 100.
    const edge = { kind: 'edge', shapeId: body.id, index: edgeBetween(body, [0, 0, 2], [100, 0, 2]) };

    const ghost = await post(`${base}/feature-ghost`, {
      feature: 'flange', op: 'add', edges: [edge], length: 40, angle: 90, inset: [25, 15],
    });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.success).toBe(true);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    expect(ghost.body.derived).toMatchObject({ originX: 0, originY: 0, originZ: 2, alongX: 1, edgeLength: 100, spanStart: 25, spanLength: 60 });

    const body40 = { feature: 'flange', op: 'add', edges: [edge], length: 40, placement: { kind: 'both', start: 25, end: 15 } };
    const text = await routes.previewed(base, body40);
    expect(text).toMatch(/^flange\(40, tb\.\w+Edges\(\d+\)\)\.inset\(25, 15\)$/);
    expect((await post(`${base}/apply-feature`, body40)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`\nconst tb = tab()\n${text}.name('Flange 1')\n`);
    expect(newCode).toContain(`import { flange, sheetMetal, tab } from 'fluidcad/sheet-metal'`);

    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const flanges = built.getAllSceneObjects().filter((obj): obj is Flange => obj instanceof Flange);
    expect(flanges).toHaveLength(1);
    expect(flanges[0].getName()).toBe('Flange 1');
    // The wall stands 40 over the base's bottom, between the two insets.
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(reach(solids, 'Z')).toEqual([0, 40]);
  });

  it('names a whole picked outline by its tab\'s accessor, two of its edges by their indices, and previews every wall with its frame', async () => {
    const { scene, body } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const corners: [number, number, number][] = [[0, 0, 2], [100, 0, 2], [100, 60, 2], [0, 60, 2]];
    const outline = corners.map((corner, at) => ({
      kind: 'edge', shapeId: body.id, index: edgeBetween(body, corner, corners[(at + 1) % corners.length]),
    }));

    const ghost = await post(`${base}/feature-ghost`, {
      feature: 'flange', op: 'add', edges: outline, length: 20, angle: 90, cornerRelief: 'round', gap: 0.5,
    });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.success).toBe(true);
    expect(ghost.body.derived).toMatchObject({ edgeCount: 4, 'frame0.edgeLength': 100, 'frame1.edgeLength': 60 });

    const tray = { feature: 'flange', op: 'add', edges: outline, length: 20, cornerRelief: 'round' };
    expect(await routes.previewed(base, tray)).toBe(`flange(20, tb.endEdges()).cornerRelief('round')`);
    const pair = await routes.previewed(base, { feature: 'flange', op: 'add', edges: [outline[0], outline[2]], length: 20, miter: false });
    expect(pair).toMatch(/^flange\(20, tb\.endEdges\(\d, \d\)\)\.miter\(false\)$/);

    expect((await post(`${base}/apply-feature`, tray)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`\nconst tb = tab()\nflange(20, tb.endEdges()).cornerRelief('round').name('Flange 1')\n`);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    expect(reach(solids, 'Z')).toEqual([0, 20]);
    expect(reach(solids, 'X')).toEqual([0, 100]);
  });
});
