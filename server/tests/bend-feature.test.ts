// The bend — `bend(lines)` — written, read back and edited by the server:
// the statement from its row of line picks, one bare and several as a list,
// a line of a sketch exported from its sketch first, then its chains in
// canonical order — `.angle()` (none at 90), `.flip()`, `.keep('other')`,
// `.align('start' | 'end')`, `.radius()`, `.kFactor()` — each only when set;
// its parse into the dialog's values, a `.rules(…)` kept as written; an edit
// of the lines or the options with everything else kept; the refusals; its
// kind, name and binding; and the preview request. The transform is
// exercised on code alone; the routes on a fake server, then on a scene the
// real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import bend from '../../lib/core/sheet-metal/bend.js';
import { line } from '../../lib/core/2d/index.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Bend } from '../../lib/features/sheet-metal/bend.js';
import {
  applyFeatureEdit,
  BEND_ROWS,
  editableKindOf,
  FeatureCallees,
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
type BendOptions = NonNullable<ApplyFeatureEditSpec['bend']>;
type BendEdit = NonNullable<NonNullable<ApplyFeatureEditSpec['edit']>['bend']>;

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

/** The sheet metal import once the bend is written into {@link CODE}. */
const IMPORTS = `import { bend, sheetMetal, tab } from 'fluidcad/sheet-metal'`;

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

/** Every option at its default. */
const DEFAULTS = { angle: null, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null } as const;

/** A create spec over {@link CODE}: the first line of the sketch on line 7, every option at its default unless `bend` says otherwise. */
function createSpec(bend: Partial<BendOptions>, producers: Producer[] = [lineSketch], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'bend',
    filePath: FILE,
    bend: { lines: [entity(0, 8)], ...DEFAULTS, ...bend } as BendOptions,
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

describe('writing a bend', () => {
  it('writes bend(s.geometries.l1) for a line of a sketch, the line exported from its sketch first, named and imported', async () => {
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
      `bend(s.geometries.l1).name('Bend 1')`,
    ));
  });

  it('writes two lines as a list, in pick order — each exported under the next name — and a curve taken whole by its variable', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ lines: [entity(0, 9), entity(0, 8)] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(src(
      `const s = sketch(tb.endFaces(), () => {`,
      `  const l2 = line([30, 0], [30, 60])`,
      `  const l1 = line([70, 0], [70, 60])`,
      `  return { l1, l2 };`,
      `})`,
    ));
    expect(result.newCode.split('\n').at(-2)).toBe(`bend([s.geometries.l1, s.geometries.l2]).name('Bend 1')`);
    expect(await writes(createSpec({ lines: [whole(0)] }, [curveSketch]))).toBe(`bend(c).name('Bend 1')`);
  });

  it('writes a straight edge of a body by its selector', async () => {
    expect(await writes(createSpec({ lines: [selector(0)] }, [tabBody], [bucket(0, 'endEdges', 1)])))
      .toBe(`bend(tb.endEdges(1)).name('Bend 1')`);
  });

  it('writes every chain, in canonical order, each only when set', async () => {
    const all = createSpec({ angle: 45, flip: true, keep: 'other', align: 'start', radius: 1, kFactor: 0.3 });
    expect(await writes(all)).toBe(`bend(s.geometries.l1).angle(45).flip().keep('other').align('start').radius(1).kFactor(0.3).name('Bend 1')`);
    expect(await writes(createSpec({ align: 'end' }))).toBe(`bend(s.geometries.l1).align('end').name('Bend 1')`);
    expect(await writes(createSpec({ keep: 'other' }))).toBe(`bend(s.geometries.l1).keep('other').name('Bend 1')`);
  });

  it('leaves out an angle of 90, the default, and writes an expression as written', async () => {
    expect(await writes(createSpec({ angle: 90 }))).toBe(`bend(s.geometries.l1).name('Bend 1')`);
    expect(await writes(createSpec({ angle: 'fold / 2', radius: 'r' }))).toBe(`bend(s.geometries.l1).angle(fold / 2).radius(r).name('Bend 1')`);
  });

  it('numbers its name past the bends the file already names', async () => {
    const result = await applyFeatureEdit(CODE + `bend(c).name('Bend 2')\n`, createSpec({}));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nbend(s.geometries.l1).name('Bend 3')\n`);
  });

  it('refuses an empty row, a face among the lines, an angle, a radius or a K-factor the engine refuses, a bad word and no payload', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ lines: [] }), 'bend: the lines row is empty — pick a line drawn on a wall, or a straight edge for it'],
      [createSpec({ lines: [selector(0)] }, [tabBody], [bucket(0, 'endFaces')]), 'malformed bend edit spec: the lines row takes curves and edges, not a face'],
      [createSpec({ angle: 180 }), 'malformed bend edit spec: the angle must be a number more than 0 and less than 180, or an expression'],
      [createSpec({ angle: 0 }), 'malformed bend edit spec: the angle must be a number more than 0 and less than 180, or an expression'],
      [createSpec({ radius: 0 }), 'malformed bend edit spec: the bend radius must be a number greater than 0, or an expression'],
      [createSpec({ kFactor: 2 }), 'malformed bend edit spec: the K-factor must be a number from 0 to 1, or an expression'],
      [createSpec({ keep: 'smaller' as never }), 'malformed bend edit spec: keep must be "larger" or "other"'],
      [createSpec({ align: 'middle' as never }), 'malformed bend edit spec: align must be "center" or "start" or "end"'],
      [createSpec({ flip: 'yes' as never }), 'malformed bend edit spec: flip must be a boolean'],
      [{ ...createSpec({}), bend: undefined }, 'malformed bend edit spec'],
    ];
    for (const [spec, error] of refusals) {
      expect(await refusal(spec), error).toBe(error);
    }
  });
});

/** A part holding an applied bend on line 13, `statement` its text. */
function applied(statement: string): string {
  return src(
    `import { sketch, line } from 'fluidcad/core'`,
    `import { bend, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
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

/** The parsed arm of a bend, every option at its default unless `fields` says otherwise. */
function parsedBend(fields: Record<string, unknown>) {
  return {
    feature: 'bend',
    linesTexts: ['s.geometries.l1'],
    linesRefs: [null],
    linesArg: 's.geometries.l1',
    angleText: null,
    flip: false,
    keep: 'larger',
    align: 'center',
    radiusText: null,
    kFactorText: null,
    rulesText: null,
    ...fields,
  };
}

describe('reading a bend back', () => {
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

  it('reads one line, every option at its default, the name left out', async () => {
    expect(await parsed(`bend(s.geometries.l1).name('Bend 1')`)).toEqual(parsedBend({}));
  });

  it("reads a list's elements as the lines, and every chain as written, in any order", async () => {
    expect(await parsed(`bend([s.geometries.l1, s.geometries.l2]).radius(r2).align('end').kFactor(0.3).keep('other').flip().angle(45)`)).toEqual(parsedBend({
      linesTexts: ['s.geometries.l1', 's.geometries.l2'],
      linesRefs: [null, null],
      linesArg: '[s.geometries.l1, s.geometries.l2]',
      angleText: '45',
      flip: true,
      keep: 'other',
      align: 'end',
      radiusText: 'r2',
      kFactorText: '0.3',
    }));
  });

  it('reads a bare variable with the statement it names, and keeps a .rules(…) as written', async () => {
    expect(await parsed(`bend(s).rules(r)`)).toEqual(parsedBend({
      linesTexts: ['s'], linesRefs: [{ line: 7, column: 10 }], linesArg: 's', rulesText: 'r',
    }));
  });

  it('reads back the statement the create path writes', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ angle: 30, flip: true, keep: 'other', align: 'start', radius: 1, kFactor: 0.4 }));
    const line = result.newCode.split('\n').findIndex(text => text.startsWith('bend(')) + 1;
    const read = await parseFeatureStatement(result.newCode, line);
    expect(read).toMatchObject({
      ok: true,
      parsed: parsedBend({ angleText: '30', flip: true, keep: 'other', align: 'start', radiusText: '1', kFactorText: '0.4' }),
    });
  });

  it('refuses two arguments, none, a spread, a word that is none of its option\'s, an argument to .flip() and a value that is no plain expression', async () => {
    const shape = 'bend() takes the line, or a list of lines, as its one argument — edit it in the source';
    expect(await refused(`bend(s.geometries.l1, s.geometries.l2)`)).toBe(shape);
    expect(await refused(`bend()`)).toBe(shape);
    expect(await refused(`bend(...lines)`)).toBe(shape);
    expect(await refused(`bend([])`)).toBe(shape);
    expect(await refused(`bend(s).keep('smaller')`)).toBe(`the .keep() argument is not 'larger' or 'other' — edit it in the source`);
    expect(await refused(`bend(s).align(where)`)).toBe(`the .align() argument is not 'center' or 'start' or 'end' — edit it in the source`);
    expect(await refused(`bend(s).flip(true)`)).toBe('the .flip() chain has arguments the dialog cannot edit');
    expect(await refused(`bend(s).angle(...a)`)).toBe('the .angle() argument is not a plain number or expression — edit it in the source');
  });
});

/** An edit of the bend statement on line 13: every option restated, as the dialog sends them. */
function editSpec(edit: Partial<BendEdit>, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'bend', filePath: FILE, producers, parts, imports: [],
    edit: { line: 13, column: 0, bend: { ...DEFAULTS, ...edit } as BendEdit },
  };
}

describe('editing a bend', () => {
  /** The statement on line 13 once `edit` is applied to `statement`. */
  async function edited(statement: string, edit: ApplyFeatureEditSpec): Promise<string> {
    const result = await applyFeatureEdit(applied(statement), edit);
    expect(result.error).toBeUndefined();
    return result.newCode.split('\n')[12];
  }

  it('rewrites the chains from the options, the lines and the name kept as written', async () => {
    expect(await edited(`bend(s.geometries.l1).name('Bend 1')`, editSpec({ angle: 45, keep: 'other' })))
      .toBe(`bend(s.geometries.l1).angle(45).keep('other').name('Bend 1')`);
    expect(await edited(`bend(s.geometries.l1).angle(45).flip().name('Bend 1')`, editSpec({})))
      .toBe(`bend(s.geometries.l1).name('Bend 1')`);
  });

  it('writes nothing new for an edit that restates the statement, and keeps a .rules(…) as written, after the chains', async () => {
    const statement = `bend([s.geometries.l1, s.geometries.l2]).angle(a).flip().align('end').radius(2).rules(r).name('Bend 1')`;
    expect(await edited(statement, editSpec({ angle: 'a', flip: true, align: 'end', radius: 2 }))).toBe(statement);
    expect(await edited(statement, editSpec({ angle: 'a', flip: true, align: 'end', radius: 2, lines: { kind: 'picks', picks: [kept(0), kept(1)] } })))
      .toBe(statement);
  });

  it('re-picks the lines: one kept by its place beside a new line of the sketch, exported first', async () => {
    const code = src(
      `import { sketch, line } from 'fluidcad/core'`,
      `import { bend, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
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
      `bend(s.geometries.l1).name('Bend 1')`,
    );
    const result = await applyFeatureEdit(code, editSpec(
      { lines: { kind: 'picks', picks: [kept(0), entity(0, 9)] } },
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
      `bend([s.geometries.l1, s.geometries.l2]).name('Bend 1')`,
    ]);
  });

  it('refuses an emptied row, a kept line the statement does not have, an option the engine refuses and a statement the dialog cannot show', async () => {
    const statement = `bend(s.geometries.l1).name('Bend 1')`;
    const refused = async (edit: ApplyFeatureEditSpec, text = statement) => (await applyFeatureEdit(applied(text), edit)).error;
    expect(await refused(editSpec({ lines: { kind: 'picks', picks: [] } })))
      .toBe('bend: the lines row is empty — pick a line drawn on a wall, or a straight edge for it');
    expect(await refused(editSpec({ lines: { kind: 'picks', picks: [kept(3)] } })))
      .toBe('malformed bend edit spec: the lines row keeps an operand the statement does not have');
    expect(await refused(editSpec({ kFactor: -1 }))).toBe('malformed bend edit spec: the K-factor must be a number from 0 to 1, or an expression');
    expect(await refused(editSpec({}), `bend(s).keep(side)`)).toBe(`the .keep() argument is not 'larger' or 'other' — edit it in the source`);
  });
});

describe('the bend among the tools', () => {
  it('is the bend kind, edits its chains and .rules(), and is named Bend n', async () => {
    const code = applied(`bend(s.geometries.l1).angle(45)`);
    const tree = (await getJavaScriptParser()).parse(code);
    const call = findEditableCallAt(tree, splitLines(code), 13)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('bend');
    expect(displayTypeOf('bend', 'bend')).toBe('Bend');
    expect(new Bend(null as never, []).getDisplayType()).toBe('Bend');
    expect(FeatureNames.chainFor(tree, 'bend', undefined, 'bend')).toBe(`.name('Bend 1')`);
    expect([...OPTION_MEMBERS.bend].sort()).toEqual(['align', 'angle', 'flip', 'kFactor', 'keep', 'radius', 'rules']);
  });

  it('binds as a bend producer — for its bendFaces() and movedFaces() — and as a repeat target, never as a curve', () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('bend', 'bend')).toBe(true);
    expect(callees.produces('feature', 'bend')).toBe(true);
    expect(callees.produces('wire', 'bend')).toBe(false);
    expect(callees.produces('helix', 'bend')).toBe(false);
  });

  it('has one curve row, written one bare and several as a list, every pick of it synthesized together', () => {
    expect(BEND_ROWS.names).toEqual(['lines']);
    expect(BEND_ROWS.kinds).toEqual({ lines: 'curve' });
    expect(BEND_ROWS.ordered).toEqual([]);
    expect(BEND_ROWS.optional).toEqual([]);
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
  feature: 'bend', lines: [linePick(8)], angle: null, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null,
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
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'bend(s.geometries.l1)' } });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'bend',
      bend: { lines: [{ kind: 'sketch', producer: 0, target: { line: 8 } }], ...DEFAULTS },
      producers: [{ line: 7, column: 0, featureType: 'sketch' }],
      parts: [],
    });
    const newCode = await routes.written(base, CODE);
    expect(newCode).toContain(`\n${EXPORTED_SKETCH.join('\n')}\n`);
    expect(newCode).toContain(`\nbend(s.geometries.l1).name('Bend 1')\n`);
  });

  it('writes its options as chains, and a sketch taken whole by its variable', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ angle: 120, flip: true, keep: 'other', align: 'end', radius: 1.5, kFactor: 0.33 })))
      .toBe(`bend(s.geometries.l1).angle(120).flip().keep('other').align('end').radius(1.5).kFactor(0.33)`);
    expect(await routes.previewed(base, request({ lines: [statement(11, 10)] }))).toBe('bend(c)');
    expect(await routes.previewed(base, request({ lines: [linePick(8), linePick(9)], angle: 90 })))
      .toBe('bend([s.geometries.l1, s.geometries.l2])');
  });

  it('synthesizes picked edges together, as a composite curve names its edges', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, request({ lines: [edgePick(2), edgePick(5)] }))).toBe('bend(tb.endEdges(2, 5))');
    expect(routes.synthesized.map(call => [call.feature, call.picks.map(pick => pick.sub.index)])).toEqual([['curve', [2, 5]]]);
  });

  it('refuses malformed fields before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ lines: [] }), /^lines must be a non-empty list of picks/],
      [request({ lines: undefined }), /^lines must be a non-empty list of picks/],
      [request({ lines: [facePick(0)] }), 'lines takes curves and edges, not a face'],
      [request({ angle: 180 }), 'the angle must be a number more than 0 and less than 180, or an expression'],
      [request({ radius: -1 }), 'the bend radius must be a number greater than 0, or an expression'],
      [request({ kFactor: 1.5 }), 'the K-factor must be a number from 0 to 1, or an expression'],
      [request({ keep: 'smaller' }), 'keep must be "larger" or "other"'],
      [request({ align: 'middle' }), 'align must be "center" or "start" or "end"'],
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
  /** The code the edit route serves: {@link applied} with the bend on line 13. */
  const APPLIED = applied(`bend(s.geometries.l1).angle(45).rules(r).name('Bend 1')`);
  const edit = (fields: Record<string, unknown>) => ({
    feature: 'bend', edit: at(13), angle: 45, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null, ...fields,
  });

  it('rewrites the options, the lines and the rules kept as written', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, edit({ flip: true, align: 'start' }))).toBe(`bend(s.geometries.l1).angle(45).flip().align('start').rules(r)`);
    expect((await post(`${base}/apply-feature`, edit({ angle: 90, keep: 'other' }))).status).toBe(200);
    expect(routes.relayed[0].spec.edit.bend).toEqual({ ...DEFAULTS, angle: 90, keep: 'other' });
    expect(await routes.written(base, APPLIED)).toBe(APPLIED.replace(`.angle(45).rules(r)`, `.keep('other').rules(r)`));
  });

  it('re-picks the lines: the one kept by its place, a new line exported from its sketch, an edge synthesized as a curve\'s', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    const before = { index: 4, type: 'bend', line: 13, column: 0 };
    const picked = edit({ lines: [kept(0), { kind: 'sketch-entity', sketch: at(7, 10), entity: at(9, 8) }] });
    expect(await routes.previewed(base, picked)).toBe('bend([s.geometries.l1, s.geometries.l2]).angle(45).rules(r)');
    expect(await routes.previewed(base, edit({ lines: [edgePick(3)], before }))).toBe('bend(tb.endEdges(3)).angle(45).rules(r)');
    expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['curve', before]]);
  });

  it('refuses options the engine refuses, and an emptied row', async () => {
    routes.reset(APPLIED);
    const base = await routes.serve(fakeServer);
    expect((await post(`${base}/apply-feature`, edit({ angle: 0 }))).body.error)
      .toBe('the angle must be a number more than 0 and less than 180, or an expression');
    expect((await post(`${base}/apply-feature`, edit({ lines: [] }))).body.error).toMatch(/^lines /);
    expect(routes.relayed).toEqual([]);
  });
});

describe('the preview route', () => {
  it('hands the engine the lines and every option, the defaults where the dialog leaves them out, with no operation', async () => {
    const base = await routes.serve(fakeServer);
    const ghost = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [{ kind: 'statement', filePath: FILE, line: 8 }] });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(routes.received).toEqual({
      feature: 'bend',
      lines: [{ kind: 'statement', filePath: FILE, line: 8 }],
      angle: 90, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null,
    });

    await post(`${base}/feature-ghost`, {
      feature: 'bend', lines: [edgePick(2), { kind: 'statement', filePath: FILE, line: 9 }],
      angle: '120 / 2', flip: true, keep: 'other', align: 'end', radius: 1.5, kFactor: 0.3,
    });
    expect(routes.received).toEqual({
      feature: 'bend', lines: [{ kind: 'edge', shapeId: 'tab1', index: 2 }, { kind: 'statement', filePath: FILE, line: 9 }],
      angle: 60, flip: true, keep: 'other', align: 'end', radius: 1.5, kFactor: 0.3,
    });
  });

  it('hands an edit\'s preview the edited statement\'s call site, so the engine reads the lines and the wall as of before it', async () => {
    const base = await routes.serve(fakeServer);
    const exclude = { filePath: FILE, line: 13 };
    await post(`${base}/feature-ghost`, { feature: 'bend', lines: [{ kind: 'statement', filePath: FILE, line: 8 }], exclude });
    expect(routes.received).toMatchObject({ feature: 'bend', exclude });
    const bad = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [edgePick(1)], exclude: { line: 'x' } });
    expect(bad).toEqual({ status: 400, body: { success: false, reason: 'Invalid exclude reference' } });
  });

  it('refuses no lines, a face among them and options that are none of their words', async () => {
    const base = await routes.serve(fakeServer);
    const ghost = (body: Record<string, unknown>) => post(`${base}/feature-ghost`, { feature: 'bend', lines: [edgePick(1)], ...body });
    expect((await ghost({ lines: [] })).body).toEqual({ success: false, reason: 'Invalid bend lines' });
    expect((await ghost({ lines: [facePick(1)] })).body).toEqual({ success: false, reason: 'Invalid bend lines' });
    expect((await ghost({ keep: 'smaller' })).body).toEqual({ success: false, reason: 'Invalid bend options' });
    expect((await ghost({ align: 3 })).body).toEqual({ success: false, reason: 'Invalid bend options' });
    expect((await ghost({ flip: 'yes' })).body).toEqual({ success: false, reason: 'Invalid bend flip' });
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
   * x = 30 (line 8) — with `applied`, the bend of that line on line 11.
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
  const APPLIED = `bend(s.geometries.l1).angle(60).name('Bend 1')`;

  function stage(withBend = false) {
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
    const bd = withBend ? located((bend(l) as any).angle(60) as unknown as SceneObject, 11, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const code = withBend
      ? src(...STAGED.map(text => text.replace('{ sheetMetal, tab }', '{ bend, sheetMetal, tab }')), APPLIED)
      : src(...STAGED);
    return { scene, code, bd };
  }

  it('previews the fold of a sketch line, with the line\'s frame for the glyph, and refuses an angle the engine refuses in its words', async () => {
    const { scene, code } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const lineRef = { kind: 'statement', filePath: FILE, line: 8 };

    const ghost = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [lineRef] });
    expect(ghost.status, JSON.stringify(ghost.body)).toBe(200);
    expect(ghost.body.success).toBe(true);
    expect(ghost.body.solids.length).toBeGreaterThan(0);
    // The larger side, x > 30, stays: the arrow on the line points to it.
    expect(ghost.body.derived).toMatchObject({ lineCount: 1, middleX: 30, middleY: 30, middleZ: 2, fixedX: 1, normalZ: 1, length: 60 });
    const other = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [lineRef], keep: 'other' });
    expect(other.body.derived).toMatchObject({ lineCount: 1, fixedX: -1 });

    const refused = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [lineRef], kFactor: 3 });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ success: false, surface: true, reason: expect.stringContaining('bend: the K-factor must be between 0 and 1; got 3.') });
  });

  it('writes the bend of the picked sketch line and builds it: the narrow side folds up, the plate keeps its flat length', async () => {
    const { scene, code } = stage();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const body = request({ lines: [{ kind: 'sketch-entity', sketch: at(7, 10), entity: at(8, 13) }] });
    const text = await routes.previewed(base, body);
    expect(text).toBe('bend(s.geometries.l1)');
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`import { bend, sheetMetal, tab } from 'fluidcad/sheet-metal'`);
    expect(newCode).toContain(`\n})\nbend(s.geometries.l1).name('Bend 1')\n`);

    const built = runFluid(newCode);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const bends = built.getAllSceneObjects().filter((obj): obj is Bend => obj instanceof Bend);
    expect(bends).toHaveLength(1);
    expect(bends[0].getName()).toBe('Bend 1');
    const solids = built.getAllSceneObjects().flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
    expect(solids).toHaveLength(1);
    // The 30 wide side stands up: the part now rises above the plate.
    expect(reach(solids, 'Z')[1]).toBeGreaterThan(20);
  });

  it('reads an applied bend back with its sources — the line by its own statement — previews it as it was and rewrites its angle', async () => {
    const { scene, code, bd } = stage(true);
    expect(bd!.getError()).toBeNull();
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(bd!), type: 'bend', line: 11, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 11, filePath: FILE });
    expect(parsed.body).toEqual({ ok: true, parsed: parsedBend({ angleText: '60' }), statement: `bend(s.geometries.l1).angle(60)` });
    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toEqual({ ok: true, feature: 'bend', lines: [{ kind: 'sketch', filePath: FILE, line: 8, column: 13 }] });

    // The applied bend took its line and folded the wall: its edit previews them as of before it.
    const lineRef = { kind: 'statement', filePath: FILE, line: 8 };
    const spent = await post(`${base}/feature-ghost`, { feature: 'bend', lines: [lineRef], angle: 60 });
    expect(spent).toMatchObject({ status: 422, body: { success: false, reason: 'That line is not in the rendered scene.' } });
    const asBefore = await post(`${base}/feature-ghost`, {
      feature: 'bend', lines: [lineRef], angle: 60, exclude: { filePath: FILE, line: 11 }, valueScope: { kind: 'statement', ...at(11) },
    });
    expect(asBefore.status, JSON.stringify(asBefore.body)).toBe(200);
    expect(asBefore.body.solids.length).toBeGreaterThan(0);
    expect(asBefore.body.derived).toMatchObject({ lineCount: 1, middleX: 30, middleZ: 2, fixedX: 1, length: 60 });

    const edited = { feature: 'bend', edit: at(11), angle: 120, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null };
    expect(await routes.previewed(base, edited)).toBe('bend(s.geometries.l1).angle(120)');
    expect((await post(`${base}/apply-feature`, edited)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(APPLIED, `bend(s.geometries.l1).angle(120).name('Bend 1')`));
    expect(runFluid(newCode).getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
  });
});
