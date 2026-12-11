// The jog — `jog(line, offset)` — written, read back and edited by the
// server: the statement from its line row's one pick, a line of a sketch
// exported from its sketch first, the offset after it, then its chains in
// canonical order — `.measure('outside' | 'overall')`, `.angle()` (none at
// 90), `.flip()`, `.keep('other')`, `.fixedLength()`, `.radius()`,
// `.kFactor()` — each only when set; its parse into the dialog's values, a
// `.rules(…)` kept as written; an edit of the line, the offset or the
// options with everything else kept; the refusals; its kind, name and
// binding; and the preview request. The transform is exercised on code
// alone; the routes on a fake server, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import jog from '../../lib/core/sheet-metal/jog.js';
import { line } from '../../lib/core/2d/index.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Jog } from '../../lib/features/sheet-metal/jog.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  JOG_ROWS,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { displayTypeOf, OPTION_MEMBERS } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type JogOptions = NonNullable<ApplyFeatureEditSpec['jog']>;
type JogEdit = NonNullable<NonNullable<ApplyFeatureEditSpec['edit']>['jog']>;

const RECT = `line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0])`;

/**
 * A 100 × 60 plate, 2 thick (line 6), with a sketch on its top face holding
 * two lines across it (lines 8 and 9) and a curve-like sketch `c` (line 11).
 */
const CODE = src(
  `import { sketch, line } from 'fluidcad/core'`,
  `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
  ``,
  `sheetMetal(2)`,
  `sketch('xy', () => { ${RECT} })`,
  `const tb = tab()`,
  `sketch(tb.endFaces(), () => {`,
  `  line([30, 0], [30, 60])`,
  `  line([70, 0], [70, 60])`,
  `})`,
  `const c = sketch(tb.endFaces(), () => { line([50, 0], [50, 60]) })`,
);

/** The sheet metal import once the jog is written into {@link CODE}. */
const IMPORTS = `import { jog, sheetMetal, tab } from 'fluidcad/sheet-metal'`;

/** The sketch on line 7, the lines' producer. */
const lineSketch: Producer = { line: 7, column: 0, featureType: 'sketch', nameHint: 's', bind: true };
/** The sketch `c` on line 11, taken whole. */
const curveSketch: Producer = { line: 11, column: 10, featureType: 'wire', nameHint: 'c', bind: true };
/** The tab on line 6, whose edges a pick names. */
const tabBody: Producer = { line: 6, column: 11, featureType: 'tab', nameHint: 'tb', bind: true };

/** The line of the sketch on `line`, by its own statement: a sketch entity, staged by the transform. */
const entity = (producer: number, line: number) => ({ kind: 'sketch' as const, producer, target: { line } });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });
const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });

/** Every option at its default, the offset 5. */
const DEFAULTS = {
  offset: 5, measure: 'inside', angle: null, flip: false, keep: 'larger', fixedLength: false, radius: null, kFactor: null,
} as const;

/** A create spec over {@link CODE}: the first line of the sketch on line 7, every option at its default unless `jg` says otherwise. */
function createSpec(jg: Partial<JogOptions>, producers: Producer[] = [lineSketch], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'jog',
    filePath: FILE,
    jog: { line: [entity(0, 8)], ...DEFAULTS, ...jg } as JogOptions,
    producers,
    parts,
    imports: [],
  };
}

/** The code once the first line of the sketch on line 7 is exported, as the transform writes it. */
const EXPORTED_SKETCH = [
  `const s = sketch(tb.endFaces(), () => {`,
  `  const l1 = line([30, 0], [30, 60])`,
  `  line([70, 0], [70, 60])`,
  `  return { l1 };`,
  `})`,
];

/** The statement the create spec writes into {@link CODE}, its import checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode).toContain(`\n${IMPORTS}\n`);
  return result.newCode.split('\n').at(-2)!;
}

/** The refusal a create spec meets. */
async function refusal(spec: ApplyFeatureEditSpec): Promise<string | undefined> {
  return (await applyFeatureEdit(CODE, spec)).error;
}

describe('writing a jog', () => {
  it('writes jog(s.geometries.l1, 5) for a line of a sketch, the line exported from its sketch first, named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({}));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      `import { sketch, line } from 'fluidcad/core'`,
      IMPORTS,
      ``,
      `sheetMetal(2)`,
      `sketch('xy', () => { ${RECT} })`,
      `const tb = tab()`,
      ...EXPORTED_SKETCH,
      `const c = sketch(tb.endFaces(), () => { line([50, 0], [50, 60]) })`,
      `jog(s.geometries.l1, 5).name('Jog 1')`,
    ));
  });

  it('writes a curve taken whole by its variable, and a straight edge of a body by its selector', async () => {
    expect(await writes(createSpec({ line: [whole(0)] }, [curveSketch]))).toBe(`jog(c, 5).name('Jog 1')`);
    expect(await writes(createSpec({ line: [selector(0)] }, [tabBody], [bucket(0, 'endEdges', 1)])))
      .toBe(`jog(tb.endEdges(1), 5).name('Jog 1')`);
  });

  it('writes every chain, in canonical order, each only when set, and the offset as written', async () => {
    expect(await writes(createSpec({
      offset: 'h + 1', measure: 'overall', angle: 45, flip: true, keep: 'other', fixedLength: true, radius: 1.5, kFactor: 0.33,
    }))).toBe(`jog(s.geometries.l1, h + 1).measure('overall').angle(45).flip().keep('other').fixedLength().radius(1.5).kFactor(0.33).name('Jog 1')`);
  });

  it('leaves out an angle of 90 and the inside measure, the defaults', async () => {
    expect(await writes(createSpec({ angle: 90, measure: 'inside' }))).toBe(`jog(s.geometries.l1, 5).name('Jog 1')`);
    expect(await writes(createSpec({ measure: 'outside' }))).toBe(`jog(s.geometries.l1, 5).measure('outside').name('Jog 1')`);
  });

  it('refuses an empty row, two lines, a face, an offset, an angle, a radius or a K-factor the engine refuses, a bad word and no payload', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ line: [] }), 'jog: the line row is empty — pick a line drawn on a wall, or a straight edge for it'],
      [createSpec({ line: [entity(0, 8), entity(0, 9)] }), 'malformed jog edit spec: the line row holds one line'],
      [createSpec({ line: [selector(0)] }, [tabBody], [bucket(0, 'endFaces')]), 'malformed jog edit spec: the line row takes curves and edges, not a face'],
      [createSpec({ offset: 0 }), 'malformed jog edit spec: the offset must be a number greater than 0, or an expression'],
      [createSpec({ offset: undefined as never }), 'malformed jog edit spec: the offset must be a number greater than 0, or an expression'],
      [createSpec({ angle: 120 }), 'malformed jog edit spec: the angle must be a number more than 0 and at most 90, or an expression'],
      [createSpec({ angle: 0 }), 'malformed jog edit spec: the angle must be a number more than 0 and at most 90, or an expression'],
      [createSpec({ radius: 0 }), 'malformed jog edit spec: the bend radius must be a number greater than 0, or an expression'],
      [createSpec({ kFactor: 2 }), 'malformed jog edit spec: the K-factor must be a number from 0 to 1, or an expression'],
      [createSpec({ keep: 'smaller' as never }), 'malformed jog edit spec: keep must be "larger" or "other"'],
      [createSpec({ measure: 'middle' as never }), 'malformed jog edit spec: measure must be "inside" or "outside" or "overall"'],
      [createSpec({ fixedLength: 'yes' as never }), 'malformed jog edit spec: fixedLength must be a boolean'],
      [{ ...createSpec({}), jog: undefined }, 'malformed jog edit spec'],
    ];
    for (const [spec, error] of refusals) {
      expect(await refusal(spec), error).toBe(error);
    }
  });
});

/** A part holding an applied jog on line 13, `statement` its text. */
function applied(statement: string): string {
  return src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { jog, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    ``,
    `sheetMetal(2)`,
    `sketch('xy', () => { ${RECT} })`,
    `const tb = tab()`,
    `const s = sketch(tb.endFaces(), () => {`,
    `  const l1 = line([30, 0], [30, 60])`,
    `  const l2 = line([70, 0], [70, 60])`,
    `  return { l1, l2 };`,
    `})`,
    `const r = sheetMetal(2).radius(3)`,
    statement,
  );
}

/** The parsed arm of a jog, every option at its default unless `fields` says otherwise. */
function parsedJog(fields: Record<string, unknown>) {
  return {
    feature: 'jog',
    lineTexts: ['s.geometries.l1'],
    lineRefs: [null],
    lineArg: 's.geometries.l1',
    offset: 5,
    offsetArg: '5',
    measure: 'inside',
    angleText: null,
    flip: false,
    keep: 'larger',
    fixedLength: false,
    radiusText: null,
    kFactorText: null,
    rulesText: null,
    ...fields,
  };
}

describe('reading a jog back', () => {
  async function parsed(statement: string) {
    const result = await parseFeatureStatement(applied(statement), 13);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    return (result as { parsed: unknown }).parsed;
  }

  async function refused(statement: string): Promise<string> {
    const result = await parseFeatureStatement(applied(statement), 13);
    expect(result.ok).toBe(false);
    return (result as { reason: string }).reason;
  }

  it('reads the line and the offset, every option at its default, the name left out', async () => {
    expect(await parsed(`jog(s.geometries.l1, 5).name('Jog 1')`)).toEqual(parsedJog({}));
  });

  it('reads every chain as written, in any order, and an offset expression', async () => {
    expect(await parsed(`jog(s.geometries.l1, h * 2).radius(r2).fixedLength().kFactor(0.3).keep('other').flip().angle(45).measure('outside')`)).toEqual(parsedJog({
      offset: 'h * 2',
      offsetArg: 'h * 2',
      measure: 'outside',
      angleText: '45',
      flip: true,
      keep: 'other',
      fixedLength: true,
      radiusText: 'r2',
      kFactorText: '0.3',
    }));
  });

  it('reads a bare variable with the statement it names, and keeps a .rules(…) as written', async () => {
    expect(await parsed(`jog(s, 5).rules(r)`)).toEqual(parsedJog({
      lineTexts: ['s'], lineRefs: [{ line: 7, column: 10 }], lineArg: 's', rulesText: 'r',
    }));
  });

  it('reads back the statement the create path writes', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ offset: 8, measure: 'overall', angle: 30, flip: true, keep: 'other', fixedLength: true, radius: 1, kFactor: 0.4 }));
    const line = result.newCode.split('\n').findIndex(text => text.startsWith('jog(')) + 1;
    const read = await parseFeatureStatement(result.newCode, line);
    expect(read).toMatchObject({
      ok: true,
      parsed: parsedJog({
        offset: 8, offsetArg: '8', measure: 'overall', angleText: '30', flip: true, keep: 'other', fixedLength: true, radiusText: '1', kFactorText: '0.4',
      }),
    });
  });

  it('refuses one argument, three, a list of lines, a spread, a word that is none of its option\'s, an argument to .fixedLength() and an offset that is no plain expression', async () => {
    const shape = 'jog() takes the line and the offset as its two arguments — edit it in the source';
    expect(await refused(`jog(s.geometries.l1)`)).toBe(shape);
    expect(await refused(`jog(s.geometries.l1, 5, 6)`)).toBe(shape);
    expect(await refused(`jog([s.geometries.l1, s.geometries.l2], 5)`)).toBe(shape);
    expect(await refused(`jog(...args)`)).toBe(shape);
    expect(await refused(`jog(s, ...rest)`)).toBe(shape);
    expect(await refused(`jog(s, 5).measure('middle')`)).toBe(`the .measure() argument is not 'inside' or 'outside' or 'overall' — edit it in the source`);
    expect(await refused(`jog(s, 5).fixedLength(true)`)).toBe('the .fixedLength() chain has arguments the dialog cannot edit');
    expect(await refused('jog(s, `${d}`)')).toBe('the jog offset is not a plain number or expression — edit it in the source');
  });
});

/** An edit of the jog statement on line 13: every option restated, as the dialog sends them. */
function editSpec(edit: Partial<JogEdit>, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'jog', filePath: FILE, producers, parts, imports: [],
    edit: { line: 13, column: 0, jog: { ...DEFAULTS, ...edit } as JogEdit },
  };
}

describe('editing a jog', () => {
  /** The statement on line 13 once `edit` is applied to `statement`. */
  async function edited(statement: string, edit: ApplyFeatureEditSpec): Promise<string> {
    const result = await applyFeatureEdit(applied(statement), edit);
    expect(result.error).toBeUndefined();
    return result.newCode.split('\n')[12];
  }

  it('rewrites the offset and the chains from the options, the line and the name kept as written', async () => {
    expect(await edited(`jog(s.geometries.l1, 5).name('Jog 1')`, editSpec({ offset: 8, angle: 45, measure: 'outside' })))
      .toBe(`jog(s.geometries.l1, 8).measure('outside').angle(45).name('Jog 1')`);
    expect(await edited(`jog(s.geometries.l1, 5).angle(45).fixedLength().name('Jog 1')`, editSpec({})))
      .toBe(`jog(s.geometries.l1, 5).name('Jog 1')`);
  });

  it('writes nothing new for an edit that restates the statement, keeps the offset as written and a .rules(…) after the chains', async () => {
    const statement = `jog(s.geometries.l1, 2.50).measure('overall').angle(a).flip().fixedLength().radius(2).rules(r).name('Jog 1')`;
    const restated = { offset: 2.5, measure: 'overall', angle: 'a', flip: true, fixedLength: true, radius: 2 } as const;
    expect(await edited(statement, editSpec(restated))).toBe(statement);
    expect(await edited(statement, editSpec({ ...restated, line: { kind: 'picks', picks: [kept(0)] } }))).toBe(statement);
  });

  it('re-picks the line: a new line of the sketch, exported first', async () => {
    const code = src(
      `import { sketch, line } from 'fluidcad/core'`,
      `import { jog, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
      ``,
      `sheetMetal(2)`,
      `sketch('xy', () => { ${RECT} })`,
      `const tb = tab()`,
      `const s = sketch(tb.endFaces(), () => {`,
      `  const l1 = line([30, 0], [30, 60])`,
      `  line([70, 0], [70, 60])`,
      `  return { l1 };`,
      `})`,
      `const r = sheetMetal(2).radius(3)`,
      `jog(s.geometries.l1, 5).name('Jog 1')`,
    );
    const result = await applyFeatureEdit(code, editSpec(
      { line: { kind: 'picks', picks: [entity(0, 9)] } },
      [{ line: 7, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
    ));
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(6, 13)).toEqual([
      `const s = sketch(tb.endFaces(), () => {`,
      `  const l1 = line([30, 0], [30, 60])`,
      `  const l2 = line([70, 0], [70, 60])`,
      `  return { l1, l2 };`,
      `})`,
      `const r = sheetMetal(2).radius(3)`,
      `jog(s.geometries.l2, 5).name('Jog 1')`,
    ]);
  });

  it('refuses an emptied row, two lines, a kept line the statement does not have, an option the engine refuses and a statement the dialog cannot show', async () => {
    const statement = `jog(s.geometries.l1, 5).name('Jog 1')`;
    const refused = async (edit: ApplyFeatureEditSpec, text = statement) => (await applyFeatureEdit(applied(text), edit)).error;
    expect(await refused(editSpec({ line: { kind: 'picks', picks: [] } })))
      .toBe('malformed jog edit spec: the line row holds one line');
    expect(await refused(editSpec({ line: { kind: 'picks', picks: [kept(0), kept(0)] } })))
      .toBe('malformed jog edit spec: the line row holds one line');
    expect(await refused(editSpec({ line: { kind: 'picks', picks: [kept(3)] } })))
      .toBe('malformed jog edit spec: the line row keeps an operand the statement does not have');
    expect(await refused(editSpec({ offset: -1 }))).toBe('malformed jog edit spec: the offset must be a number greater than 0, or an expression');
    expect(await refused(editSpec({}), `jog(s, 5).keep(side)`)).toBe(`the .keep() argument is not 'larger' or 'other' — edit it in the source`);
  });
});

describe('the jog among the tools', () => {
  it('is the jog kind, edits its chains and .rules(), and is named Jog n', async () => {
    const code = applied(`jog(s.geometries.l1, 5).angle(45)`);
    const tree = (await getJavaScriptParser()).parse(code);
    const call = findEditableCallAt(tree, splitLines(code), 13)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('jog');
    expect(displayTypeOf('jog', 'jog')).toBe('Jog');
    expect(new Jog(null as never, null as never, 5).getDisplayType()).toBe('Jog');
    expect(FeatureNames.chainFor(tree, 'jog', undefined, 'jog')).toBe(`.name('Jog 1')`);
    expect([...OPTION_MEMBERS.jog].sort()).toEqual(['angle', 'fixedLength', 'flip', 'kFactor', 'keep', 'measure', 'radius', 'rules']);
  });

  it('binds as a jog producer — for its bendFaces() — and as a repeat target, never as a curve', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('jog', 'jog')).toBe(true);
    expect(callees.produces('feature', 'jog')).toBe(true);
    expect(callees.produces('wire', 'jog')).toBe(false);
    expect(callees.produces('bend', 'jog')).toBe(false);
  });

  it('has one curve row', () => {
    expect(JOG_ROWS.names).toEqual(['line']);
    expect(JOG_ROWS.kinds).toEqual({ line: 'curve' });
    expect(JOG_ROWS.ordered).toEqual([]);
    expect(JOG_ROWS.optional).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/** The fake engine host: a pick on the tab's solid synthesizes as `tb.endEdges(<indices>)`, the picks of one call together. */
const fakeServer = routes.fakeHost(picks => ({
  producers: [tabBody],
  parts: [bucket(0, 'endEdges', ...picks.map(pick => pick.sub.index))],
}));

const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const edgePick = (index: number) => ({ kind: 'edge', shapeId: 'tab1', index });
const facePick = (index: number) => ({ kind: 'face', shapeId: 'tab1', index });
/** The line on `line` of the sketch on line 7, as the dialog sends a sketch line: its sketch and its own statement. */
const linePick = (line: number) => ({ kind: 'sketch-entity', sketch: at(7), entity: at(line, 2) });
const statement = (line: number, column = 0) => ({ kind: 'statement', ...at(line, column) });

/** A create request over {@link CODE}: the first line of the sketch on line 7, every option at its default. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'jog', line: [linePick(8)], ...DEFAULTS,
  ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the create route', () => {
  it('previews the statement under the name its export will write, then writes the export and the statement', async () => {
    const base = await routes.serve(fakeServer);
    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'jog(s.geometries.l1, 5)' } });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'jog',
      jog: { line: [{ kind: 'sketch', producer: 0, target: { line: 8 } }], ...DEFAULTS },
      producers: [{ line: 7, column: 0, featureType: 'sketch' }],
      parts: [],
    });
    const newCode = await routes.written(base, CODE);
    expect(newCode).toContain(`\n${EXPORTED_SKETCH.join('\n')}\n`);
    expect(newCode).toContain(`\njog(s.geometries.l1, 5).name('Jog 1')\n`);
  });

  it('writes its options as chains, and a sketch taken whole by its variable', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ offset: 'd', measure: 'outside', angle: 60, flip: true, keep: 'other', fixedLength: true, radius: 1.5, kFactor: 0.33 })))
      .toBe(`jog(s.geometries.l1, d).measure('outside').angle(60).flip().keep('other').fixedLength().radius(1.5).kFactor(0.33)`);
    expect(await routes.previewed(base, request({ line: [statement(11, 10)] }))).toBe('jog(c, 5)');
  });

  it('synthesizes a picked edge as a composite curve names its edges', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ line: [edgePick(2)] }))).toBe('jog(tb.endEdges(2), 5)');
    expect(routes.synthesized.map(call => [call.feature, call.picks.map(pick => pick.sub.index)])).toEqual([['curve', [2]]]);
  });

  it('refuses malformed fields before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ line: [] }), /^line must be a non-empty list of picks/],
      [request({ line: [linePick(8), linePick(9)] }), 'a jog takes one line'],
      [request({ line: [facePick(0)] }), 'line takes curves and edges, not a face'],
      [request({ offset: 0 }), 'the offset must be a number greater than 0, or an expression'],
      [request({ offset: undefined }), 'the offset must be a number greater than 0, or an expression'],
      [request({ angle: 100 }), 'the angle must be a number more than 0 and at most 90, or an expression'],
      [request({ radius: -1 }), 'the bend radius must be a number greater than 0, or an expression'],
      [request({ kFactor: 1.5 }), 'the K-factor must be a number from 0 to 1, or an expression'],
      [request({ keep: 'smaller' }), 'keep must be "larger" or "other"'],
      [request({ measure: 'middle' }), 'measure must be "inside" or "outside" or "overall"'],
      [request({ fixedLength: 'yes' }), 'fixedLength must be a boolean'],
      [request({ flip: 'yes' }), 'flip must be a boolean'],
    ];
    for (const [body, error] of refusals) {
      const result = await post(`${base}/apply-feature`, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      if (typeof error === 'string') {
        expect(result.body.error).toBe(error);
      } else {
        expect(result.body.error).toMatch(error);
      }
    }
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });
});

describe('the edit route', () => {
  /** The code the edit route serves: {@link applied} with the jog on line 13. */
  const APPLIED = applied(`jog(s.geometries.l1, 5).angle(45).rules(r).name('Jog 1')`);
  const edit = (fields: Record<string, unknown>) => ({
    feature: 'jog', edit: at(13), ...DEFAULTS, angle: 45, ...fields,
  });

  it('rewrites the offset and the options, the line and the rules kept as written', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, edit({ flip: true, measure: 'overall' }))).toBe(`jog(s.geometries.l1, 5).measure('overall').angle(45).flip().rules(r)`);
    expect((await post(`${base}/apply-feature`, edit({ angle: 90, offset: 7, fixedLength: true }))).status).toBe(200);
    expect(routes.relayed[0].spec.edit.jog).toEqual({ ...DEFAULTS, angle: 90, offset: 7, fixedLength: true });
    expect(await routes.written(base, APPLIED)).toBe(APPLIED.replace(`jog(s.geometries.l1, 5).angle(45).rules(r)`, `jog(s.geometries.l1, 7).fixedLength().rules(r)`));
  });

  it('re-picks the line: a new line exported from its sketch, an edge synthesized as a curve\'s', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    const before = { index: 4, type: 'jog', line: 13, column: 0 };
    const picked = edit({ line: [{ kind: 'sketch-entity', sketch: at(7, 10), entity: at(9, 8) }] });
    expect(await routes.previewed(base, picked)).toBe('jog(s.geometries.l2, 5).angle(45).rules(r)');
    expect(await routes.previewed(base, edit({ line: [edgePick(3)], before }))).toBe('jog(tb.endEdges(3), 5).angle(45).rules(r)');
    expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['curve', before]]);
  });

  it('refuses options the engine refuses, an emptied row and two lines', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    expect((await post(`${base}/apply-feature`, edit({ angle: 0 }))).body.error)
      .toBe('the angle must be a number more than 0 and at most 90, or an expression');
    expect((await post(`${base}/apply-feature`, edit({ line: [] }))).body.error).toMatch(/^line /);
    expect((await post(`${base}/apply-feature`, edit({ line: [kept(0), edgePick(3)] }))).body.error).toBe('a jog takes one line');
    expect(routes.relayed).toEqual([]);
  });
});

describe('the preview route', () => {
  it('hands the engine the line, the offset and every option, the defaults where the dialog leaves them out, with no operation', async () => {
    const base = await routes.serve(fakeServer);
    const ghost = await post(`${base}/feature-ghost`, { feature: 'jog', line: [{ kind: 'statement', filePath: FILE, line: 8 }], offset: 5 });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(routes.received).toEqual({
      feature: 'jog',
      line: [{ kind: 'statement', filePath: FILE, line: 8 }],
      offset: 5, measure: 'inside', angle: 90, flip: false, keep: 'larger', fixedLength: false, radius: null, kFactor: null,
    });

    await post(`${base}/feature-ghost`, {
      feature: 'jog', line: [edgePick(2)], offset: '4 + 4',
      measure: 'overall', angle: '120 / 2', flip: true, keep: 'other', fixedLength: true, radius: 1.5, kFactor: 0.3,
    });
    expect(routes.received).toEqual({
      feature: 'jog', line: [{ kind: 'edge', shapeId: 'tab1', index: 2 }],
      offset: 8, measure: 'overall', angle: 60, flip: true, keep: 'other', fixedLength: true, radius: 1.5, kFactor: 0.3,
    });
  });

  it('hands an edit\'s preview the edited statement\'s call site, so the engine reads the line and the wall as of before it', async () => {
    const base = await routes.serve(fakeServer);
    const exclude = { filePath: FILE, line: 13 };
    await post(`${base}/feature-ghost`, { feature: 'jog', line: [{ kind: 'statement', filePath: FILE, line: 8 }], offset: 5, exclude });
    expect(routes.received).toMatchObject({ feature: 'jog', exclude });
  });

  it('refuses no line, two, a face, no offset and options that are none of their words', async () => {
    const base = await routes.serve(fakeServer);
    const ghost = (body: Record<string, unknown>) => post(`${base}/feature-ghost`, { feature: 'jog', line: [edgePick(1)], offset: 5, ...body });
    expect((await ghost({ line: [] })).body).toEqual({ success: false, reason: 'Invalid jog line' });
    expect((await ghost({ line: [edgePick(1), edgePick(2)] })).body).toEqual({ success: false, reason: 'Invalid jog line' });
    expect((await ghost({ line: [facePick(1)] })).body).toEqual({ success: false, reason: 'Invalid jog line' });
    expect((await ghost({ keep: 'smaller' })).body).toEqual({ success: false, reason: 'Invalid jog options' });
    expect((await ghost({ measure: 3 })).body).toEqual({ success: false, reason: 'Invalid jog options' });
    expect((await ghost({ fixedLength: 'yes' })).body).toEqual({ success: false, reason: 'Invalid jog options' });
    expect((await ghost({ flip: 'yes' })).body).toEqual({ success: false, reason: 'Invalid jog flip' });
    expect((await ghost({ offset: null })).body).toEqual({ success: false, reason: 'Give the offset.' });
    expect(routes.received).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Through the real engine.

describe('through the real engine', () => {
  setupOC();
  const located = locatedIn(FILE);

  /**
   * The code the scene below mirrors: a 100 × 60 plate, 2 thick, on the XY
   * plane (line 6), and a sketch on its top face of one line across it at
   * x = 30 (line 8) — with `applied`, the jog of that line on line 11.
   */
  const STAGED = [
    `import { sketch, line } from 'fluidcad/core'`,
    `import { sheetMetal, tab } from 'fluidcad/sheet-metal'`,
    ``,
    `sheetMetal(2)`,
    `sketch('xy', () => { ${RECT} })`,
    `const tb = tab()`,
    `const s = sketch(tb.endFaces(), () => {`,
    `  const l1 = line([30, 0], [30, 60])`,
    `  return { l1 };`,
    `})`,
  ];
  const APPLIED_JOG = `jog(s.geometries.l1, 8).angle(60).name('Jog 1')`;

  function stage(withJog = false) {
    located(sheetMetal(2), 4, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 5, 0);
    const tb = located(tab(), 6, 11) as any;
    let l: any;
    located(sketch(tb.endFaces(), () => {
      l = located(line([30, 0], [30, 60]), 8, 13);
    }), 7, 10);
    const jg = withJog ? located((jog(l, 8) as any).angle(60) as unknown as SceneObject, 11, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const code = withJog
      ? src(...STAGED.map(text => text.replace('{ sheetMetal, tab }', '{ jog, sheetMetal, tab }')), APPLIED_JOG)
      : src(...STAGED);
    return { scene, code, jg };
  }

  it('previews the step of a sketch line, with the line\'s frame for the glyph, and refuses an offset too small in the engine\'s words', async () => {
    const { scene, code } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const lineRef = { kind: 'statement', filePath: FILE, line: 8 };

    const ghost = await post(`${base}/feature-ghost`, { feature: 'jog', line: [lineRef], offset: 5 });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.success).toBe(true);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    // The larger side, x > 30, stays: the arrow on the line points to it.
    expect(ghost.body.derived).toMatchObject({ lineCount: 1, middleX: 30, middleY: 30, middleZ: 2, fixedX: 1, normalZ: 1, length: 60, added: 0 });
    const other = await post(`${base}/feature-ghost`, { feature: 'jog', line: [lineRef], offset: 5, keep: 'other' });
    expect(other.body.derived).toMatchObject({ lineCount: 1, fixedX: -1 });

    const refused = await post(`${base}/feature-ghost`, { feature: 'jog', line: [lineRef], offset: 3 });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ success: false, surface: true, reason: 'The offset is too small for two bends of this radius and angle (minimum 4 mm).' });
  });

  it('writes the jog of the picked sketch line and builds it: the narrow side steps up, the plate keeps its flat length', async () => {
    const { scene, code } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const body = request({ line: [{ kind: 'sketch-entity', sketch: at(7, 10), entity: at(8, 13) }] });
    const text = await routes.previewed(base, body);
    expect(text).toBe('jog(s.geometries.l1, 5)');
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`import { jog, sheetMetal, tab } from 'fluidcad/sheet-metal'`);
    expect(newCode).toContain(`\n})\njog(s.geometries.l1, 5).name('Jog 1')\n`);

    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const jogs = built.getAllSceneObjects().filter((obj): obj is Jog => obj instanceof Jog);
    expect(jogs).toHaveLength(1);
    expect(jogs[0].getName()).toBe('Jog 1');
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    // The 30 wide side steps up 5 between the facing skins: its top stands at 2 + 5 + 2.
    expect(reach(solids, 'Z')[1]).toBeCloseTo(9, 6);
  });

  it('reads an applied jog back with its sources — the line by its own statement — previews it as it was and rewrites its offset', async () => {
    const { scene, code, jg } = stage(true);
    expect(jg!.getError()).toBeNull();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(jg!), type: 'jog', line: 11, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 11, filePath: FILE });
    expect(parsed.body).toEqual({ ok: true, parsed: parsedJog({ offset: 8, offsetArg: '8', angleText: '60' }), statement: `jog(s.geometries.l1, 8).angle(60)` });
    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toEqual({ ok: true, feature: 'jog', line: [{ kind: 'sketch', filePath: FILE, line: 8, column: 13 }] });

    // The applied jog took its line and stepped the wall: its edit previews them as of before it.
    const lineRef = { kind: 'statement', filePath: FILE, line: 8 };
    const spent = await post(`${base}/feature-ghost`, { feature: 'jog', line: [lineRef], offset: 8, angle: 60 });
    expect(spent).toMatchObject({ status: 422, body: { success: false, reason: 'That line is not in the rendered scene.' } });
    const asBefore = await post(`${base}/feature-ghost`, {
      feature: 'jog', line: [lineRef], offset: 8, angle: 60, exclude: { filePath: FILE, line: 11 }, valueScope: { kind: 'statement', ...at(11) },
    });
    expect(asBefore.status, JSON.stringify(asBefore.body)).toBe(200);
    expect(asBefore.body.solids.length).toBeGreaterThan(0);
    expect(asBefore.body.derived).toMatchObject({ lineCount: 1, middleX: 30, middleZ: 2, fixedX: 1, length: 60 });

    const edited = { feature: 'jog', edit: at(11), ...DEFAULTS, offset: 10, angle: 60 };
    expect(await routes.previewed(base, edited)).toBe('jog(s.geometries.l1, 10).angle(60)');
    expect((await post(`${base}/apply-feature`, edited)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(APPLIED_JOG, `jog(s.geometries.l1, 10).angle(60).name('Jog 1')`));
    expect(runFluid(newCode).getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
  });
});
