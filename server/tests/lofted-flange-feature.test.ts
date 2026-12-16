// The sheet metal lofted flange — `loftedFlange(a, b)` with its chains —
// written, read back and edited by the server: the statement from its
// options, where it lands and what it imports, the rules it brings into a
// part that states none, its parse into the dialog's values, an edit of one
// option with everything else as written, either profile re-sourced, the
// rip given, kept and cleared, the preview request and the refusals. The
// transform is exercised on code alone; the routes on a fake server, then
// on a scene the real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import plane from '../../lib/core/plane.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import { circle, line } from '../../lib/core/2d/index.js';
import { LoftedFlange } from '../../lib/features/sheet-metal/lofted-flange.js';
import { SheetModel } from '../../lib/features/sheet-metal/sheet-model.js';
import type { Solid } from '../../lib/common/solid.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  sheetMetalRulesFromRequest,
  type ApplyFeatureEditSpec,
  type LoftedFlangeEdit,
  type LoftedFlangeEditOptions,
  type LoftedFlangeOptions,
  type SheetMetalRulesOptions,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { renderLoftedFlangeStatement } from '../src/apply-feature-edit/features/lofted-flange.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { lintFluidJs } from '../src/lint-fluid-js.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/hopper.part.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];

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

/** A lofted flange with every option at its default. */
const BASE: LoftedFlangeOptions = {
  op: 'add', facets: null, tolerance: null, rolled: false, rip: null, side: 'outside', kFactor: null,
};

/** A part that states rules, with the sketches of two profiles (lines 7 and 10). */
const PART = src(
  `import { part, plane, sketch } from 'fluidcad/core';`,
  `import { circle, rect } from 'fluidcad/shapes';`,
  `import { sheetMetal } from 'fluidcad/sheet-metal';`,
  ``,
  `export const hopper = part('Hopper', () => {`,
  `  sheetMetal(2);`,
  `  sketch('xy', () => {`,
  `    rect(100, 100).centered();`,
  `  }).name('Sketch 1');`,
  `  sketch(plane('xy', { offset: 80 }), () => {`,
  `    circle(60);`,
  `  }).name('Sketch 2');`,
  `});`,
);

/** A part with a parameter block and the sketches of two profiles (lines 6 and 9), stating no rules. */
const NO_RULES = src(
  `import { part, param, plane, sketch, line } from 'fluidcad/core';`,
  ``,
  ``,
  `export const hopper = part('Hopper', () => {`,
  `  const width = param('Width', 40);`,
  `  sketch('xy', () => {`,
  `    line([0, 0], [width, 0]);`,
  `  }).name('Sketch 1');`,
  `  sketch(plane('xy', { offset: 50 }), () => {`,
  `    line([0, 10], [width, 10]);`,
  `  }).name('Sketch 2');`,
  `});`,
);

/** A create spec over {@link PART}: from the sketch of line 7 to that of line 10. */
function createSpec(fields: Partial<LoftedFlangeEditOptions> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'lofted-flange',
    filePath: FILE,
    loftedFlange: { ...BASE, ...fields },
    producers: [sketchAt(7), sketchAt(10)],
    parts: [],
    imports: [],
    ...extra,
  };
}

describe('writing the lofted flange statement', () => {
  it('writes each chain only when it is set, in canonical order', () => {
    const cases: [LoftedFlangeOptions, string][] = [
      [BASE, `loftedFlange(a, b)`],
      [{ ...BASE, facets: 12 }, `loftedFlange(a, b).facets(12)`],
      [{ ...BASE, tolerance: 0.2 }, `loftedFlange(a, b).tolerance(0.2)`],
      [{ ...BASE, tolerance: 'tol' }, `loftedFlange(a, b).tolerance(tol)`],
      [{ ...BASE, rolled: true }, `loftedFlange(a, b).rolled()`],
      [{ ...BASE, rip: [50, 0, 0] }, `loftedFlange(a, b).rip([50, 0, 0])`],
      [{ ...BASE, rip: [-12.5, 0.125, 3] }, `loftedFlange(a, b).rip([-12.5, 0.125, 3])`],
      [{ ...BASE, side: 'inside' }, `loftedFlange(a, b).side('inside')`],
      [{ ...BASE, side: 'center', kFactor: 0.3 }, `loftedFlange(a, b).side('center').kFactor(0.3)`],
      [{ ...BASE, op: 'new' }, `loftedFlange(a, b).new()`],
      [
        { op: 'new', facets: 12, tolerance: null, rolled: true, rip: [50, 0, 0], side: 'inside', kFactor: 0.4 },
        `loftedFlange(a, b).facets(12).rolled().rip([50, 0, 0]).side('inside').kFactor(0.4).new()`,
      ],
    ];
    for (const [options, statement] of cases) {
      const rip = options.rip === null ? null : `[${options.rip.join(', ')}]`;
      expect(renderLoftedFlangeStatement(options, { profile: 'a', second: 'b', rip }), statement).toBe(statement);
    }
    expect(renderLoftedFlangeStatement({ ...BASE, op: 'new', kFactor: 0.4 }, { profile: 'a', second: 'b', rip: 'p', rules: 'sm' }))
      .toBe(`loftedFlange(a, b).rip(p).kFactor(0.4).rules(sm).new()`);
  });

  it('writes it after the later sketch, binds both sketches, names it and merges its import into the module\'s', async () => {
    const result = await applyFeatureEdit(PART, createSpec());
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines[2]).toBe(`import { loftedFlange, sheetMetal } from 'fluidcad/sheet-metal';`);
    expect(lines[6]).toBe(`  const s = sketch('xy', () => {`);
    expect(lines[9]).toBe(`  const s2 = sketch(plane('xy', { offset: 80 }), () => {`);
    expect(lines[12]).toBe(`  loftedFlange(s, s2).name('Lofted Flange 1');`);
    expect((await lintFluidJs(result.newCode, { filePath: FILE })).missing).toEqual([]);
  });

  it('names the profiles in the order picked, whichever was drawn first, and uses the variables they have', async () => {
    const reversed = await applyFeatureEdit(PART, createSpec({ rolled: true }, { producers: [sketchAt(10), sketchAt(7)] }));
    expect(reversed.error).toBeUndefined();
    expect(reversed.newCode).toContain(`  const s2 = sketch('xy', () => {`);
    expect(reversed.newCode).toContain(`  const s = sketch(plane('xy', { offset: 80 }), () => {`);
    expect(reversed.newCode).toContain(`  loftedFlange(s, s2).rolled().name('Lofted Flange 1');`);
    const bound = PART.replace(`  sketch('xy'`, `  const square = sketch('xy'`).replace(`  sketch(plane`, `  const round = sketch(plane`);
    const named = await applyFeatureEdit(bound, createSpec({}, { producers: [sketchAt(7, 17), sketchAt(10, 16)] }));
    expect(named.error).toBeUndefined();
    expect(named.newCode).toContain(`  loftedFlange(square, round).name('Lofted Flange 1');`);
  });

  it('numbers the name past the lofted flanges the file holds', async () => {
    const first = await applyFeatureEdit(PART, createSpec());
    const second = await applyFeatureEdit(first.newCode, createSpec({ side: 'inside' }, { producers: [sketchAt(7, 12), sketchAt(10, 13)] }));
    expect(second.error).toBeUndefined();
    expect(second.newCode).toContain(`loftedFlange(s, s2).side('inside').name('Lofted Flange 2');`);
  });

  it('refuses a spec that is no lofted flange\'s', async () => {
    const cases: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ op: 'remove' as never }), 'malformed lofted flange edit spec: op must be "add" or "new"'],
      [createSpec({ side: 'left' as never }), 'malformed lofted flange edit spec: side must be "outside" or "inside" or "center"'],
      [createSpec({ rolled: 'yes' as never }), 'malformed lofted flange edit spec: rolled must be a boolean'],
      [createSpec({ facets: 12, tolerance: 0.2 }), 'malformed lofted flange edit spec: give the number of facets or the tolerance, not both'],
      [createSpec({ facets: 0 }), 'malformed lofted flange edit spec: the number of facets must be a whole number of 1 or more, or an expression'],
      [createSpec({ facets: 2.5 }), 'malformed lofted flange edit spec: the number of facets must be a whole number of 1 or more, or an expression'],
      [createSpec({ tolerance: 0 }), 'malformed lofted flange edit spec: the tolerance must be a number greater than 0, or an expression'],
      [createSpec({ kFactor: 2 }), 'malformed lofted flange edit spec: the K-factor must be a number from 0 to 1, or an expression'],
      [createSpec({ rip: [1, 2] as never }), 'malformed lofted flange edit spec: rip must be [x, y, z], a point of the first profile, or null'],
      [createSpec({ rip: 'keep' as never }), 'malformed lofted flange edit spec: a new statement has no rip to keep'],
      [createSpec({}, { producers: [sketchAt(7)] }), 'malformed lofted flange edit spec: the two profiles are the same sketch: a lofted flange joins two different ones'],
      [createSpec({}, { producers: [sketchAt(7), tabAt(10)] }), 'malformed lofted flange edit spec: each profile is a sketch'],
      [createSpec({}, { parts: [{ producer: 0, accessor: 'endEdges', indices: [1], filterArgs: null }] }), 'malformed lofted flange edit spec: a lofted flange takes no selector parts'],
      [createSpec({ rules: { ...rulesOf(2), thickness: 0 } }), 'malformed lofted flange edit spec: the thickness must be a number greater than 0, or an expression'],
    ];
    for (const [spec, error] of cases) {
      expect(await applyFeatureEdit(PART, spec), error).toEqual({ newCode: PART, error });
    }
  });
});

describe('a lofted flange in a part that states no rules', () => {
  it('writes the rules at the top of the part and the lofted flange after its sketches, in one edit', async () => {
    const result = await applyFeatureEdit(NO_RULES, createSpec({ rules: rulesOf(2) }, { producers: [sketchAt(6), sketchAt(9)] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { part, param, plane, sketch, line } from 'fluidcad/core';`,
      `import { sheetMetal, loftedFlange } from 'fluidcad/sheet-metal';`,
      ``,
      ``,
      `export const hopper = part('Hopper', () => {`,
      `  const width = param('Width', 40);`,
      `  sheetMetal(2);`,
      `  const s = sketch('xy', () => {`,
      `    line([0, 0], [width, 0]);`,
      `  }).name('Sketch 1');`,
      `  const s2 = sketch(plane('xy', { offset: 50 }), () => {`,
      `    line([0, 10], [width, 10]);`,
      `  }).name('Sketch 2');`,
      `  loftedFlange(s, s2).name('Lofted Flange 1');`,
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
  `import { part, plane, sketch } from 'fluidcad/core';`,
  `import { sheetMetal, loftedFlange } from "fluidcad/sheet-metal";`,
  ``,
  `export const hopper = part('Hopper', () => {`,
  `  const sm = sheetMetal(2);`,
  `  const a = sketch('xy', () => {}).name('Sketch 1');`,
  `  const b = sketch(plane('xy', { offset: 80 }), () => {}).name('Sketch 2');`,
  `  const c = sketch(plane('xy', { offset: 160 }), () => {}).name('Sketch 3');`,
  `  loftedFlange(a, b);`,
  `  const lfg = loftedFlange(a, b).facets(12).rolled().rip([50, 0, 0]).side("inside").kFactor(0.4).rules(sm).new().name('Transition'); // the transition`,
  `  loftedFlange(b, c).tolerance(tol).rip(start).side('center');`,
  `  loftedFlange(b, c)`,
  `    .rolled()`,
  `    .add();`,
  `  loftedFlange(a, b).rip([ -12.5, 0, 1e1 ]);`,
  `  loftedFlange(a, b).scope(sm);`,
  `  loftedFlange(a, b).side(where);`,
  `  loftedFlange(a, b).facets(12).tolerance(0.2);`,
  `  loftedFlange(a);`,
  `  loftedFlange(a, b).rolled(false);`,
  `  loftedFlange(a, b).rip(1, 2, 3);`,
  `  loftedFlange(a, b).radius(3);`,
  `});`,
);

/** The parse of a lofted flange, every field at what a bare `loftedFlange(a, b)` reads. */
function parsedLoftedFlange(fields: Record<string, unknown> = {}) {
  return {
    feature: 'lofted-flange', op: 'add', profileText: 'a', secondText: 'b', facetsText: null, toleranceText: null,
    rolled: false, ripText: null, rip: null, side: 'outside', kFactorText: null, rulesText: null,
    ...fields,
  };
}

describe('reading the lofted flange statement', () => {
  it('reads the arguments and every chain, each value as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedLoftedFlange(),
      statement: `loftedFlange(a, b)`,
    });
    const transition = await parseFeatureStatement(WRITTEN, 10);
    expect(transition.ok && transition.parsed).toEqual(parsedLoftedFlange({
      op: 'new', facetsText: '12', rolled: true, ripText: '[50, 0, 0]', rip: [50, 0, 0], side: 'inside',
      kFactorText: '0.4', rulesText: 'sm',
    }));
    const named = await parseFeatureStatement(WRITTEN, 11);
    expect(named.ok && named.parsed).toEqual(parsedLoftedFlange({
      profileText: 'b', secondText: 'c', toleranceText: 'tol', ripText: 'start', rip: null, side: 'center',
    }));
    const several = await parseFeatureStatement(WRITTEN, 12);
    expect(several.ok && several.parsed).toEqual(parsedLoftedFlange({ profileText: 'b', secondText: 'c', rolled: true }));
    const spaced = await parseFeatureStatement(WRITTEN, 15);
    expect(spaced.ok && spaced.parsed).toEqual(parsedLoftedFlange({ ripText: '[ -12.5, 0, 1e1 ]', rip: [-12.5, 0, 10] }));
  });

  it('reads back what it writes', async () => {
    const cases: LoftedFlangeOptions[] = [
      BASE,
      { ...BASE, facets: 12, rolled: true, side: 'inside', op: 'new' },
      { ...BASE, tolerance: 0.25, rip: [10, -20, 0.5], side: 'center', kFactor: 0.3 },
    ];
    for (const options of cases) {
      const rip = options.rip === null ? null : `[${options.rip.join(', ')}]`;
      const code = src(renderLoftedFlangeStatement(options, { profile: 'a', second: 'b', rip }));
      const parsed = await parseFeatureStatement(code, 1);
      expect(parsed.ok, code).toBe(true);
      const written = parsed.ok ? parsed.parsed as any : null;
      expect(written.op, code).toBe(options.op);
      expect(written.facetsText, code).toBe(options.facets === null ? null : String(options.facets));
      expect(written.toleranceText, code).toBe(options.tolerance === null ? null : String(options.tolerance));
      expect(written.rolled, code).toBe(options.rolled);
      expect(written.rip, code).toEqual(options.rip);
      expect(written.side, code).toBe(options.side);
      expect(written.kFactorText, code).toBe(options.kFactor === null ? null : String(options.kFactor));
    }
  });

  it('refuses the shapes a dialog cannot show', async () => {
    const cases: [number, string][] = [
      [16, 'a lofted flange takes no .scope() — edit it in the source'],
      [17, "the .side() argument is not 'outside' or 'inside' or 'center' — edit it in the source"],
      [18, 'the lofted flange chains .facets() beside .tolerance() — edit it in the source'],
      [19, 'loftedFlange() takes its two profile sketches — edit it in the source'],
      [20, 'the .rolled() chain has arguments the dialog cannot edit'],
      [21, 'the .rip() chain takes the one point — edit it in the source'],
      [22, 'a lofted flange takes no .radius() — edit it in the source'],
    ];
    for (const [line, reason] of cases) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

/** An edit spec of the statement at `line`, every option restated as `fields` give it. */
function editSpec(line: number, fields: Partial<LoftedFlangeEdit> = {}, extra: Partial<ApplyFeatureEditSpec> = {}): ApplyFeatureEditSpec {
  return {
    feature: 'lofted-flange',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    edit: { line, column: 0, loftedFlange: { ...BASE, ...fields } },
    ...extra,
  };
}

describe('editing the lofted flange statement', () => {
  const at = (code: string, line: number) => code.split('\n')[line - 1];
  /** The transition of line 10, as it reads. */
  const TRANSITION: Partial<LoftedFlangeEdit> = { op: 'new', facets: 12, rolled: true, rip: 'keep', side: 'inside', kFactor: 0.4 };

  it('changes one option and keeps the profiles, the rip, the rules, the name, the binding, the comment and every other line', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(10, { ...TRANSITION, side: 'center' }));
    expect(result.error).toBeUndefined();
    expect(at(result.newCode, 10))
      .toBe(`  const lfg = loftedFlange(a, b).facets(12).rolled().rip([50, 0, 0]).side('center').kFactor(0.4).rules(sm).new().name('Transition'); // the transition`);
    expect(result.newCode.split('\n').length).toBe(WRITTEN.split('\n').length);
  });

  it('edits each option: the count and the tolerance in each other\'s place, rolled, the side, the K-factor and the operation', async () => {
    const tolerance = await applyFeatureEdit(WRITTEN, editSpec(10, { ...TRANSITION, facets: null, tolerance: 0.2 }));
    expect(at(tolerance.newCode, 10)).toContain(`loftedFlange(a, b).tolerance(0.2).rolled().rip([50, 0, 0]).side('inside')`);
    const facets = await applyFeatureEdit(WRITTEN, editSpec(11, { facets: 'n', rip: 'keep', side: 'center' }));
    expect(at(facets.newCode, 11)).toBe(`  loftedFlange(b, c).facets(n).rip(start).side('center');`);
    const plain = await applyFeatureEdit(WRITTEN, editSpec(10, { rip: 'keep' }));
    expect(at(plain.newCode, 10)).toBe(`  const lfg = loftedFlange(a, b).rip([50, 0, 0]).rules(sm).name('Transition'); // the transition`);
    const rolled = await applyFeatureEdit(WRITTEN, editSpec(9, { rolled: true, kFactor: 'k', op: 'new' }));
    expect(at(rolled.newCode, 9)).toBe(`  loftedFlange(a, b).rolled().kFactor(k).new();`);
  });

  it('writes a picked rip, keeps one as written — a variable among them — and clears it', async () => {
    const picked = await applyFeatureEdit(WRITTEN, editSpec(9, { rip: [25, -50, 0] }));
    expect(at(picked.newCode, 9)).toBe(`  loftedFlange(a, b).rip([25, -50, 0]);`);
    const moved = await applyFeatureEdit(WRITTEN, editSpec(10, { ...TRANSITION, rip: [0, 50, 0] }));
    expect(at(moved.newCode, 10)).toContain(`.rolled().rip([0, 50, 0]).side('inside')`);
    const kept = await applyFeatureEdit(WRITTEN, editSpec(11, { tolerance: 'tol', rip: 'keep', side: 'center' }));
    expect(at(kept.newCode, 11)).toBe(`  loftedFlange(b, c).tolerance(tol).rip(start).side('center');`);
    const cleared = await applyFeatureEdit(WRITTEN, editSpec(10, { ...TRANSITION, rip: null }));
    expect(at(cleared.newCode, 10))
      .toBe(`  const lfg = loftedFlange(a, b).facets(12).rolled().side('inside').kFactor(0.4).rules(sm).new().name('Transition'); // the transition`);
    const none = await applyFeatureEdit(WRITTEN, editSpec(9, { rip: 'keep' }));
    expect(at(none.newCode, 9)).toBe(`  loftedFlange(a, b);`);
  });

  it('re-sources either profile to another sketch, and both', async () => {
    const first = await applyFeatureEdit(WRITTEN, editSpec(9, { profile: { kind: 'sketch', producer: 0 } }, {
      producers: [sketchAt(8, 12)],
    }));
    expect(first.error).toBeUndefined();
    expect(at(first.newCode, 9)).toBe(`  loftedFlange(c, b);`);
    const second = await applyFeatureEdit(WRITTEN, editSpec(9, { second: { kind: 'sketch', producer: 0 } }, {
      producers: [sketchAt(8, 12)],
    }));
    expect(at(second.newCode, 9)).toBe(`  loftedFlange(a, c);`);
    const both = await applyFeatureEdit(WRITTEN, editSpec(9, { profile: { kind: 'sketch', producer: 0 }, second: { kind: 'sketch', producer: 1 } }, {
      producers: [sketchAt(7, 12), sketchAt(6, 12)],
    }));
    expect(at(both.newCode, 9)).toBe(`  loftedFlange(b, a);`);
    const kept = await applyFeatureEdit(WRITTEN, editSpec(9, { profile: { kind: 'keep' }, second: { kind: 'keep' } }));
    expect(at(kept.newCode, 9)).toBe(`  loftedFlange(a, b);`);
  });

  it('rewrites a statement written over several lines as one, .add() left out', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(12, { rolled: true, side: 'inside' }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  loftedFlange(b, c).rolled().side('inside');\n  loftedFlange(a, b).rip([ -12.5, 0, 1e1 ]);`);
  });

  it('refuses a profile re-sourced to the other one\'s sketch, options no lofted flange takes, and a statement it cannot read', async () => {
    const same = await applyFeatureEdit(WRITTEN, editSpec(9, { second: { kind: 'sketch', producer: 0 } }, { producers: [sketchAt(6, 12)] }));
    expect(same.error).toBe('malformed lofted flange edit spec: the two profiles are the same sketch: a lofted flange joins two different ones');
    const both = await applyFeatureEdit(WRITTEN, editSpec(9, { facets: 12, tolerance: 0.2 }));
    expect(both.error).toBe('malformed lofted flange edit spec: give the number of facets or the tolerance, not both');
    const noSketch = await applyFeatureEdit(WRITTEN, editSpec(9, { profile: { kind: 'sketch', producer: 0 } }, { producers: [tabAt(5, 13)] }));
    expect(noSketch.error).toBe('the call at line 5 is sheetMetal(), expected a tab()-producing call');
    const unreadable = await applyFeatureEdit(WRITTEN, editSpec(16));
    expect(unreadable.error).toBe('a lofted flange takes no .scope() — edit it in the source');
  });
});

describe('the kind, name and binding of a lofted flange', () => {
  it('is the lofted flange dialog kind, named Lofted Flange n', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 9)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('lofted-flange');
    expect(displayTypeOf('loftedFlange', 'lofted-flange')).toBe('Lofted Flange');
    expect(FeatureNames.chainFor(tree, 'loftedFlange', undefined, 'lofted-flange')).toBe(`.name('Lofted Flange 1')`);
  });

  it('binds as a producer — a later flange picks its endEdges — and as a repeat target', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('lofted-flange', 'loftedFlange')).toBe(true);
    expect(callees.produces('feature', 'loftedFlange')).toBe(true);
    expect(callees.produces('helix', 'loftedFlange')).toBe(false);
  });

  it('is imported from the sheet metal module', async () => {
    const result = await lintFluidJs(src(
      `import { sketch } from "fluidcad/core";`,
      `import { sheetMetal } from "fluidcad/sheet-metal";`,
      `sheetMetal(2);`,
      `const a = sketch("xy", () => {});`,
      `const b = sketch("xy", () => {});`,
      `loftedFlange(a, b).rolled();`,
    ));
    expect(result.missing.map(m => [m.symbol, m.module])).toEqual([['loftedFlange', 'fluidcad/sheet-metal']]);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/** The fake engine host: a lofted flange picks nothing on the model, so nothing is synthesized. */
const fakeServer = routes.fakeHost(() => ({ producers: [], parts: [] }));

const FIRST = { filePath: FILE, line: 7, column: 2 };
const SECOND = { filePath: FILE, line: 10, column: 2 };

/** A create request over {@link PART}: from the sketch of line 7 to that of line 10, every option at its default. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'lofted-flange', op: 'add', profile: FIRST, second: SECOND,
  facets: null, tolerance: null, rolled: false, rip: null, side: 'outside', kFactor: null,
  ...fields,
});

beforeEach(() => {
  routes.reset(PART);
});

afterAll(async () => {
  await routes.close();
});

describe('the create route', () => {
  it('previews it, then writes it after its sketches, synthesizing nothing', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request())).toBe(`loftedFlange(s, s2)`);
    expect(routes.relayed).toEqual([]);
    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'lofted-flange', filePath: FILE,
      loftedFlange: BASE,
      producers: [sketchAt(7), sketchAt(10)], parts: [],
    });
    expect(await routes.written(base, PART)).toContain(`  loftedFlange(s, s2).name('Lofted Flange 1');`);
  });

  it('takes every option, and leaves the defaults out', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ facets: 12, rolled: true, side: 'inside', rip: [50, 0, 0], kFactor: 0.4, op: 'new' })))
      .toBe(`loftedFlange(s, s2).facets(12).rolled().rip([50, 0, 0]).side('inside').kFactor(0.4).new()`);
    expect(await routes.previewed(base, request({ tolerance: 0.2, side: 'center' })))
      .toBe(`loftedFlange(s, s2).tolerance(0.2).side('center')`);
    // The fields a request leaves out read as their defaults.
    expect(await routes.previewed(base, { feature: 'lofted-flange', profile: SECOND, second: FIRST }))
      .toBe(`loftedFlange(s, s2)`);
  });

  it('with a thickness and no rules in the part, previews and writes both statements in one edit', async () => {
    routes.reset(NO_RULES);
    const base = await routes.serve(fakeServer);
    const body = request({ profile: { filePath: FILE, line: 6, column: 2 }, second: { filePath: FILE, line: 9, column: 2 }, thickness: 2 });
    expect(await routes.previewed(base, body)).toBe(`sheetMetal(2)\nloftedFlange(s, s2)`);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const written = await routes.written(base, NO_RULES);
    expect(written).toContain(`  sheetMetal(2);\n  const s = sketch('xy', () => {`);
    expect(written).toContain(`  loftedFlange(s, s2).name('Lofted Flange 1');`);
  });

  it('with a thickness where the part states rules, previews and writes the statement alone', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ thickness: 3 }))).toBe(`loftedFlange(s, s2)`);
  });

  it('refuses what no lofted flange is made from', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [request({ profile: { filePath: FILE } }), 'profile must be {filePath, line} of the sketch holding the first profile'],
      [request({ second: undefined }), 'second must be {filePath, line} of the sketch holding the second profile'],
      [request({ second: { mode: 'face', shapeId: 'x' } }), 'a lofted flange joins two sketches, not faces: second must be {filePath, line} of a sketch'],
      [request({ second: { ...FIRST, column: 9 } }), 'the two profiles are the same sketch: a lofted flange joins two different ones'],
      [request({ facets: 12, tolerance: 0.2 }), 'give the number of facets or the tolerance, not both'],
      [request({ facets: 0 }), 'the number of facets must be a whole number of 1 or more, or an expression'],
      [request({ tolerance: -1 }), 'the tolerance must be a number greater than 0, or an expression'],
      [request({ rolled: 'yes' }), 'rolled must be a boolean'],
      [request({ rip: [1, 2] }), 'rip must be [x, y, z], a point of the first profile, or null'],
      [request({ rip: 'keep' }), 'rip must be [x, y, z], a point of the first profile, or null'],
      [request({ side: 'left' }), 'side must be "outside" or "inside" or "center"'],
      [request({ op: 'remove' }), 'op must be "add" or "new"'],
      [request({ kFactor: 1.5 }), 'the K-factor must be a number from 0 to 1, or an expression'],
      [request({ thickness: 0 }), 'the thickness must be a number greater than 0, or an expression'],
    ];
    for (const [body, error] of cases) {
      expect(await post(`${base}/apply-feature`, body), error).toEqual({ status: 400, body: { error } });
    }
    expect(await post(`${base}/apply-feature`, request({ second: { filePath: '/ws/other.part.js', line: 10, column: 2 } }))).toEqual({
      status: 422, body: { success: false, reason: 'the two profile sketches of the lofted flange come from different files' },
    });
    expect(routes.relayed).toEqual([]);
  });
});

describe('the edit route', () => {
  const target = { filePath: FILE, line: 10, column: 14 };
  /** An edit of the transition (line 10 of {@link WRITTEN}), every option restated as it reads. */
  const edit = (fields: Record<string, unknown> = {}) => ({
    feature: 'lofted-flange', edit: target,
    op: 'new', facets: 12, tolerance: null, rolled: true, rip: 'keep', side: 'inside', kFactor: 0.4,
    ...fields,
  });
  const transition = (code: string) => code.split('\n')[9];

  beforeEach(() => {
    routes.reset(WRITTEN);
  });

  it('reads a written statement back and edits one option, the rest as written', async () => {
    const base = await routes.serve(fakeServer);
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body.ok).toBe(true);
    expect(parsed.body.parsed).toMatchObject({ feature: 'lofted-flange', rip: [50, 0, 0], facetsText: '12', rolled: true });
    const request = edit({ expectedStatement: parsed.body.statement, side: 'outside' });
    const expected = `loftedFlange(a, b).facets(12).rolled().rip([50, 0, 0]).kFactor(0.4).rules(sm).new()`;
    expect((await post(`${base}/apply-feature`, { ...request, preview: true })).body).toMatchObject({ success: true, preview: expected });
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.synthesized).toEqual([]);
    expect(transition(await routes.written(base, WRITTEN))).toBe(`  const lfg = ${expected}.name('Transition'); // the transition`);
  });

  it('re-sources either profile to another sketch', async () => {
    const base = await routes.serve(fakeServer);
    const third = { filePath: FILE, line: 8, column: 12 };
    expect((await post(`${base}/apply-feature`, edit({ profile: third }))).status).toBe(200);
    expect(transition(await routes.written(base, WRITTEN))).toContain(`const lfg = loftedFlange(c, b).facets(12)`);
    expect((await post(`${base}/apply-feature`, edit({ second: third, profile: { kind: 'keep' } }))).status).toBe(200);
    expect(transition(await routes.written(base, WRITTEN))).toContain(`const lfg = loftedFlange(a, c).facets(12)`);
  });

  it('moves the rip to a picked point, and clears it', async () => {
    const base = await routes.serve(fakeServer);
    expect((await post(`${base}/apply-feature`, { ...edit({ rip: [0, -50, 0] }), preview: true })).body.preview)
      .toBe(`loftedFlange(a, b).facets(12).rolled().rip([0, -50, 0]).side('inside').kFactor(0.4).rules(sm).new()`);
    expect((await post(`${base}/apply-feature`, { ...edit({ rip: null }), preview: true })).body.preview)
      .toBe(`loftedFlange(a, b).facets(12).rolled().side('inside').kFactor(0.4).rules(sm).new()`);
  });

  it('refuses options no lofted flange takes, and both profiles on one sketch', async () => {
    const base = await routes.serve(fakeServer);
    expect(await post(`${base}/apply-feature`, edit({ tolerance: 0.2 }))).toEqual({
      status: 400, body: { error: 'give the number of facets or the tolerance, not both' },
    });
    const third = { filePath: FILE, line: 8, column: 12 };
    expect(await post(`${base}/apply-feature`, edit({ profile: third, second: third }))).toEqual({
      status: 400, body: { error: 'the two profiles are the same sketch: a lofted flange joins two different ones' },
    });
    const same = await post(`${base}/apply-feature`, { ...edit({ second: { filePath: FILE, line: 6, column: 12 } }), preview: true });
    expect(same.status).toBe(422);
    expect(same.body.reason).toBe('malformed lofted flange edit spec: the two profiles are the same sketch: a lofted flange joins two different ones');
  });
});

describe('the preview route', () => {
  const body = (fields: Record<string, unknown> = {}) => ({
    feature: 'lofted-flange', op: 'add', profile: { filePath: FILE, line: 7 }, second: { filePath: FILE, line: 10 },
    facets: null, tolerance: null, rolled: false, side: null, rip: null, thickness: null,
    ...fields,
  });

  it('hands the kernel the request as sent: both sketches, the facets, the side, the rip and the thickness', async () => {
    const base = await routes.serve(fakeServer);
    const answer = await post(`${base}/feature-ghost`, body());
    expect(answer.status).toBe(200);
    expect(routes.received).toEqual(body());
    const full = { op: 'new', facets: 12, rolled: true, side: 'inside', rip: [50, 0, 0] };
    await post(`${base}/feature-ghost`, body(full));
    expect(routes.received).toEqual(body(full));
    await post(`${base}/feature-ghost`, body({ tolerance: 0.2, side: 'center', thickness: 1.5 }));
    expect(routes.received).toEqual(body({ tolerance: 0.2, side: 'center', thickness: 1.5 }));
    // What a request leaves out reads as nothing given.
    await post(`${base}/feature-ghost`, { feature: 'lofted-flange', op: 'add', profile: { filePath: FILE, line: 7 }, second: { filePath: FILE, line: 10 } });
    expect(routes.received).toEqual(body());
  });

  it('refuses a request no lofted flange preview is built from', async () => {
    const base = await routes.serve(fakeServer);
    const cases: [Record<string, unknown>, string][] = [
      [body({ profile: { filePath: FILE } }), 'Invalid profile reference'],
      [body({ second: null }), 'Invalid profile reference'],
      [body({ side: 'left' }), 'Invalid side'],
      [body({ op: 'remove' }), 'Invalid op'],
      [body({ facets: 12, tolerance: 0.2 }), 'Give the number of facets or the tolerance, not both'],
      [body({ facets: [12] }), 'Invalid dimension'],
      [body({ rolled: 'yes' }), 'Invalid rolled flag'],
      [body({ rip: [1, 2] }), 'Invalid rip point'],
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

  /** The code the scene below mirrors: a 100 square (line 4), a 60 square 50 above it (line 5), a Ø60 circle 80 above it (line 6) and a Ø100 circle (line 7). */
  const STAGED = src(
    `import { sketch, plane, line, circle } from 'fluidcad/core'`,
    `import { sheetMetal } from 'fluidcad/sheet-metal'`,
    `sheetMetal(2)`,
    `sketch('xy', () => { line([-50, -50], [50, -50]); line([50, -50], [50, 50]); line([50, 50], [-50, 50]); line([-50, 50], [-50, -50]) })`,
    `sketch(plane('xy', { offset: 50 }), () => { line([-30, -30], [30, -30]); line([30, -30], [30, 30]); line([30, 30], [-30, 30]); line([-30, 30], [-30, -30]) })`,
    `sketch(plane('xy', { offset: 80 }), () => { circle([0, 0], 60) })`,
    `sketch('xy', () => { circle([0, 0], 100) })`,
  );

  /** Builds {@link STAGED}, with or without its rules. */
  function stage(rules = true) {
    if (rules) {
      located(sheetMetal(2), 3, 0);
    }
    located(sketch('xy', () => {
      line([-50, -50], [50, -50]);
      line([50, -50], [50, 50]);
      line([50, 50], [-50, 50]);
      line([-50, 50], [-50, -50]);
    }), 4, 0);
    located(sketch(plane('xy', { offset: 50 }), () => {
      line([-30, -30], [30, -30]);
      line([30, -30], [30, 30]);
      line([30, 30], [-30, 30]);
      line([-30, 30], [-30, -30]);
    }), 5, 0);
    located(sketch(plane('xy', { offset: 80 }), () => {
      circle([0, 0], 60);
    }), 6, 0);
    located(sketch('xy', () => {
      circle([0, 0], 100);
    }), 7, 0);
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return scene;
  }

  const ghostBody = (fields: Record<string, unknown> = {}) => ({
    feature: 'lofted-flange', op: 'add', profile: { filePath: FILE, line: 4 }, second: { filePath: FILE, line: 5 },
    ...fields,
  });

  it('previews the hopper with where it is split, writes the statement and builds it', async () => {
    const scene = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const ghost = await post(`${base}/feature-ghost`, ghostBody());
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    const { ripX, ripY, ripZ } = ghost.body.derived;
    expect([ripX, ripY, ripZ].every(n => typeof n === 'number')).toBe(true);
    expect(ripZ).toBeCloseTo(0, 9);
    // The default rip is in the middle of a side of the first square.
    expect(Math.max(Math.abs(ripX), Math.abs(ripY))).toBeCloseTo(50, 6);
    expect(Math.min(Math.abs(ripX), Math.abs(ripY))).toBeCloseTo(0, 6);

    // A picked rip is where the preview says the sheet is split.
    const picked = await post(`${base}/feature-ghost`, ghostBody({ rip: [50, 10, 0] }));
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect([picked.body.derived.ripX, picked.body.derived.ripY, picked.body.derived.ripZ].map(n => +n.toFixed(6))).toEqual([50, 10, 0]);

    const create = {
      feature: 'lofted-flange', op: 'add', profile: { filePath: FILE, line: 4, column: 0 }, second: { filePath: FILE, line: 5, column: 0 },
      rip: [50, 10, 0], side: 'inside',
    };
    const text = await routes.previewed(base, create);
    expect(text).toBe(`loftedFlange(s, s2).rip([50, 10, 0]).side('inside')`);
    expect((await post(`${base}/apply-feature`, create)).status).toBe(200);
    const newCode = await routes.written(base, STAGED);
    expect(newCode).toContain(`import { loftedFlange, sheetMetal } from 'fluidcad/sheet-metal'`);
    expect(newCode).toContain(`\n${text}.name('Lofted Flange 1')\n`);

    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const flanges = built.getAllSceneObjects().filter((obj): obj is LoftedFlange => obj instanceof LoftedFlange);
    expect(flanges).toHaveLength(1);
    expect(flanges[0].getName()).toBe('Lofted Flange 1');
    expect(flanges[0].serialize()).toMatchObject({ rip: [50, 10, 0], side: 'inside', thickness: 2 });
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    // The sheet stands on both squares' planes, its thickness square to its slanted walls.
    const [bottom, top] = reach(solids, 'Z');
    expect(bottom).toBeLessThanOrEqual(0);
    expect(bottom).toBeGreaterThan(-2);
    expect(top).toBeGreaterThanOrEqual(50);
    expect(top).toBeLessThan(52);
    const model = SheetModel.of(solids[0] as Solid, built);
    // Four sides, one of them split by the rip, and the four corners' bends.
    expect(SheetModel.isFailure(model) ? model.reason : [model.walls.length, model.bends.length]).toEqual([5, 4]);

    // The written statement reads back into the dialog's values.
    const line = newCode.split('\n').findIndex(text => text.startsWith('loftedFlange(')) + 1;
    const parsed = await parseFeatureStatement(newCode, line);
    expect(parsed.ok && parsed.parsed).toMatchObject({
      feature: 'lofted-flange', profileText: 's', secondText: 's2', rip: [50, 10, 0], side: 'inside', rolled: false,
    });
  });

  it('previews a cone rolled and faceted, and warns of a region that stays faceted under rolled', async () => {
    const scene = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const cone = { profile: { filePath: FILE, line: 7 }, second: { filePath: FILE, line: 6 } };
    const rolled = await post(`${base}/feature-ghost`, ghostBody({ ...cone, rolled: true }));
    expect(rolled.status, JSON.stringify(rolled.body)).toBe(200);
    expect(rolled.body.derived.warning).toBeUndefined();
    const faceted = await post(`${base}/feature-ghost`, ghostBody({ ...cone, facets: 12 }));
    expect(faceted.status, JSON.stringify(faceted.body)).toBe(200);
    // A square to a circle is no cone: asked rolled, its corners stay faceted and the preview says so.
    const transition = await post(`${base}/feature-ghost`, ghostBody({ second: { filePath: FILE, line: 6 }, rolled: true }));
    expect(transition.status, JSON.stringify(transition.body)).toBe(200);
    expect(typeof transition.body.derived.warning).toBe('string');

    const create = {
      feature: 'lofted-flange', profile: { filePath: FILE, line: 7, column: 0 }, second: { filePath: FILE, line: 6, column: 0 },
      rolled: true, op: 'new',
    };
    expect(await routes.previewed(base, create)).toBe(`loftedFlange(s, s2).rolled().new()`);
    expect((await post(`${base}/apply-feature`, create)).status).toBe(200);
    const built = runFluid(await routes.written(base, STAGED));
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(built.getAllSceneObjects().filter(obj => obj instanceof LoftedFlange)).toHaveLength(1);
  });

  it('refuses in the build\'s words: profiles on one plane, and a part with no rules and no thickness', async () => {
    const scene = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, STAGED));
    const samePlane = await post(`${base}/feature-ghost`, ghostBody({ second: { filePath: FILE, line: 7 } }));
    expect(samePlane).toEqual({ status: 422, body: { success: false, reason: 'The profiles must be on different planes.', surface: true } });
  });

  it('starts a part that states no rules: the preview takes the dialog\'s thickness, and the route writes the rules first', async () => {
    const UNRULED = STAGED.replace(`sheetMetal(2)\n`, `\n`).replace(`import { sheetMetal } from 'fluidcad/sheet-metal'`, ``);
    const scene = stage(false);
    const base = await routes.serve(routes.engineHost(fakeServer, scene, UNRULED));
    const none = await post(`${base}/feature-ghost`, ghostBody());
    expect(none).toEqual({ status: 422, body: { success: false, reason: 'loftedFlange() needs sheet metal rules.', surface: true } });
    const ghost = await post(`${base}/feature-ghost`, ghostBody({ thickness: 1.5 }));
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);

    const create = {
      feature: 'lofted-flange', profile: { filePath: FILE, line: 4, column: 0 }, second: { filePath: FILE, line: 5, column: 0 }, thickness: 1.5,
    };
    expect(await routes.previewed(base, create)).toBe(`sheetMetal(1.5)\nloftedFlange(s, s2)`);
    expect((await post(`${base}/apply-feature`, create)).status).toBe(200);
    const newCode = await routes.written(base, UNRULED);
    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), newCode).toEqual([]);
    const [flange] = built.getAllSceneObjects().filter((obj): obj is LoftedFlange => obj instanceof LoftedFlange);
    expect(flange.serialize()).toMatchObject({ thickness: 1.5 });
  });
});
