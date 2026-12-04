// The fill — `fill(...boundary)` — written, read back and edited by the
// server: the statement from its boundary row, its continuity, its two
// chained rows, the faces to be continuous with and the guides, and its
// operation — `.new()` for a fill kept apart from the surfaces whose rim it
// runs along — each chain written only when set; its parse into the
// dialog's values; an edit of any of them with everything else kept as
// written, the switch to position continuity that drops `.continuity()` and
// `.adjacent()` included; the refusals; its kind, name and binding; and the
// preview request with the warnings it answers. The transform is exercised
// on code alone; the routes on a fake server, then on a scene the real
// engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import fill from '../../lib/core/fill.js';
import plane from '../../lib/core/plane.js';
import { line, point } from '../../lib/core/2d/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { EdgeOps } from '../../lib/oc/edge-ops.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { Point } from '../../lib/math/point.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { Fill } from '../../lib/features/fill.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  FILL_ROWS,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
  type PointPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { displayTypeOf, OPTION_MEMBERS } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines, type TSNode } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { edgeBetween, locatedIn, post, ProfileFeatureRoutes, reach, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type FillOptions = NonNullable<ApplyFeatureEditSpec['fill']>;

const body = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
const curve = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });
/** The start of the edge `parts[part]` names: a solid's corner, as the point synthesis writes a picked vertex. */
const corner = (part: number): PointPick => ({ kind: 'point', point: { kind: 'edge', part, end: 'start' } });
const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });

const RECT = `line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0])`;

/**
 * A 40 × 20 × 10 tube of four walls `e` (line 4), a sketch `s` (line 5), a
 * bridge `br` (line 6) and a sketch `p` above the tube (line 7).
 */
const CODE = src(
  `import { sketch, line, extrude, bridge, plane, point } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { ${RECT} })`,
  `const e = extrude(10).surface()`,
  `const s = sketch(plane('xy', 10), () => { line([0, 0], [40, 0]) })`,
  `const br = bridge(e.endEdges(1).start(), e.endEdges(3).end())`,
  `const p = sketch(plane('xy', 14), () => { point([20, 10]) })`,
);

/** The import line once the fill is written into {@link CODE}. */
const IMPORTS = `import { fill, sketch, line, extrude, bridge, plane, point } from 'fluidcad/core'`;

/** A create spec over {@link CODE}: the tube's end rim filled, unless `fill` says otherwise. */
function createSpec(fill: Partial<FillOptions>, producers: Producer[] = [body(4, 10)], parts: Part[] = [bucket(0, 'endEdges')]): ApplyFeatureEditSpec {
  return {
    feature: 'fill',
    filePath: FILE,
    fill: { boundary: [selector(0)], continuity: 'g0', op: 'add', adjacent: [], guides: [], ...fill },
    producers,
    parts,
    imports: [],
  };
}

/** The spec of `fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p)`. */
const FULL = createSpec(
  { boundary: [whole(0), whole(1)], continuity: 'g1', adjacent: [selector(0)], guides: [whole(3)] },
  [curve(6, 11), curve(5, 10), body(4, 10), curve(7, 10)],
  [bucket(2, 'sideFaces')],
);

/** An edit of the fill statement on `line` of `code`. */
function editSpec(
  line: number,
  fill: NonNullable<ApplyFeatureEditSpec['edit']>['fill'],
  producers: Producer[] = [],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return { feature: 'fill', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, fill } };
}

/** The statement the create spec writes into {@link CODE}, its imports and name checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing a fill', () => {
  it('writes fill(e.endEdges()) for the rim of a surface, named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({}));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(IMPORTS, ...CODE.split('\n').slice(1, -1), `fill(e.endEdges()).name('Fill 1')`));
  });

  it('writes the continuity, the adjacent faces and the guides as chains, in that order', async () => {
    expect(await writes(FULL)).toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).name('Fill 1')`);
  });

  it('writes each chain only when it is set', async () => {
    expect(await writes(createSpec({ continuity: 'g2' }))).toBe(`fill(e.endEdges()).continuity('g2').name('Fill 1')`);
    expect(await writes(createSpec({ guides: [whole(1)] }, [body(4, 10), curve(7, 10)])))
      .toBe(`fill(e.endEdges()).guides(p).name('Fill 1')`);
    expect(await writes(createSpec({ continuity: 'g1', adjacent: [selector(1)] }, [body(4, 10)], [bucket(0, 'endEdges'), bucket(0, 'sideFaces', 0, 2)])))
      .toBe(`fill(e.endEdges()).continuity('g1').adjacent(e.sideFaces(0, 2)).name('Fill 1')`);
  });

  it('writes .new() for a fill kept apart, after every other chain', async () => {
    expect(await writes(createSpec({ op: 'new' }))).toBe(`fill(e.endEdges()).new().name('Fill 1')`);
    expect(await writes({ ...FULL, fill: { ...FULL.fill!, op: 'new' } }))
      .toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new().name('Fill 1')`);
  });

  it('writes no .adjacent() for position continuity, whatever the row holds', async () => {
    const spec = createSpec({ adjacent: [selector(1)] }, [body(4, 10)], [bucket(0, 'endEdges'), bucket(0, 'sideFaces')]);
    expect(await writes(spec)).toBe(`fill(e.endEdges()).name('Fill 1')`);
  });

  it('writes the picks of a row each as an argument, in pick order, a pick given twice once, and a point among the guides', async () => {
    const spec = createSpec(
      { boundary: [whole(1), selector(0), whole(2), whole(1)], guides: [corner(1), whole(3), selector(2), corner(1)] },
      [body(4, 10), curve(5, 10), curve(6, 11), curve(7, 10)],
      [bucket(0, 'startEdges', 1, 2), bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 3)],
    );
    expect(await writes(spec)).toBe(`fill(s, e.startEdges(1, 2), br).guides(e.endEdges(0).start(), p, e.sideEdges(3)).name('Fill 1')`);
  });

  it('writes a select(…) of a chained row as a statement before the fill, where it runs ahead of it', async () => {
    const spec = createSpec(
      { continuity: 'g1', adjacent: [selector(1)] },
      [body(4, 10)],
      [bucket(0, 'endEdges'), { producer: null, accessor: '', indices: null, filterArgs: `face().onPlane('xy', 10)` }],
    );
    const result = await applyFeatureEdit(CODE, { ...spec, imports: ['select', 'face'] });
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(-3, -1)).toEqual([
      `const sel = select(face().onPlane('xy', 10))`,
      `fill(e.endEdges()).continuity('g1').adjacent(sel).name('Fill 1')`,
    ]);
  });

  it('numbers its name past the fills the file already names', async () => {
    const result = await applyFeatureEdit(CODE + `fill(s).name('Fill 4')\n`, createSpec({}));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nfill(e.endEdges()).name('Fill 5')\n`);
  });

  it('refuses an empty boundary, a face in it, an edge among the adjacent faces, a face among the guides, a bad point, a bad continuity, a removal and a part no pick writes', async () => {
    const faces = [bucket(0, 'endEdges'), bucket(0, 'sideFaces')];
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ boundary: [] }, [], []), 'fill: the boundary row is empty — pick the edges of one closed loop for it'],
      [createSpec({ boundary: [selector(1)] }, [body(4, 10)], faces),
        'malformed fill edit spec: the boundary row takes curves and edges, not a face'],
      [createSpec({ continuity: 'g1', adjacent: [selector(0)] }),
        'malformed fill edit spec: the adjacent faces row takes surfaces and faces, not an edge'],
      [createSpec({ guides: [selector(1)] }, [body(4, 10)], faces),
        'malformed fill edit spec: the guides row takes curves and edges, not a face'],
      [createSpec({ guides: [corner(4)] }), 'malformed fill edit spec: a point of the guides row references no selector part'],
      [createSpec({ continuity: 'g3' as never }), 'malformed fill edit spec'],
      [createSpec({ op: 'remove' as never }), 'malformed fill edit spec'],
      [createSpec({ op: undefined as never }), 'malformed fill edit spec'],
      [createSpec({}, [body(4, 10)], faces), 'malformed fill edit spec: every selector part belongs to exactly one pick'],
      [{ ...createSpec({}), fill: undefined }, 'malformed fill edit spec'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify(spec.fill)).toBe(error);
      expect(result.newCode).toBe(CODE);
    }
  });

  it('is bound as fl when a later statement takes its face', async () => {
    const code = CODE + `fill(e.endEdges()).name('Fill 1')\n`;
    const result = await applyFeatureEdit(code, {
      feature: 'sketch',
      filePath: FILE,
      producers: [{ line: 8, column: 0, featureType: 'fill', nameHint: 'fl', bind: true }],
      parts: [bucket(0, 'faces', 0)],
      imports: [],
    });

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst fl = fill(e.endEdges()).name('Fill 1')\n`);
    expect(result.newCode).toContain(`sketch(fl.faces(0), () => {`);
  });
});

/**
 * {@link CODE} with fills from line 8 on: the rim alone, named (8); every
 * chain, named (9); the chains in another order over lists (10); a fill
 * left at position with adjacent faces written by hand (11); a chain the
 * dialog does not edit (12); the forms no dialog shows (13 to 16); a fill
 * kept apart (17), the same with every chain, named and coloured (18) and
 * with `.new()` before the others (19); and two `.new()` forms no dialog
 * shows (20, 21).
 */
const WRITTEN = src(
  IMPORTS,
  ...CODE.split('\n').slice(1, -1),
  `fill(e.endEdges()).name('Fill 1')`,
  `const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).name('Fill 2')`,
  `fill([br, s], e.endEdges(0)).guides([p, s], br).adjacent([e.sideFaces(0)], e.sideFaces(2)).continuity('g2')`,
  `fill(e.endEdges()).adjacent(e.sideFaces()).guides(p)`,
  `fill(e.endEdges()).continuity('g1').color('red')`,
  `fill(...pieces)`,
  `fill(e.endEdges()).guides(...peaks)`,
  `fill(e.endEdges()).continuity(level)`,
  `fill(e.endEdges(), [])`,
  `fill(e.endEdges()).new()`,
  `const lid = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new().name('Lid').color('red')`,
  `fill(e.endEdges()).new().guides(p)`,
  `fill(e.endEdges()).new().new()`,
  `fill(e.endEdges()).color('red').new()`,
);

/** The parsed fill of the rim alone, with `fields` over it. */
const parsedFill = (fields: Record<string, unknown>) => ({
  feature: 'fill',
  continuity: 'g0',
  op: 'add',
  boundaryTexts: ['e.endEdges()'], boundaryRefs: [null], boundaryArg: 'e.endEdges()',
  adjacentTexts: [], adjacentRefs: [], adjacentArg: '',
  guidesTexts: [], guidesRefs: [], guidesArg: '',
  ...fields,
});

/** {@link WRITTEN} with `line` (1-based) replaced. */
const withLine = (line: number, text: string) => WRITTEN.split('\n').map((own, i) => i === line - 1 ? text : own).join('\n');

describe('reading a fill back', () => {
  it('reads the boundary alone, at position, with no adjacent face and no guide, the name left out', async () => {
    expect(await parseFeatureStatement(WRITTEN, 8)).toEqual({ ok: true, parsed: parsedFill({}), statement: 'fill(e.endEdges())' });
  });

  it('reads the continuity, the adjacent faces and the guides off their chains, with the statement each variable names', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedFill({
        continuity: 'g1',
        boundaryTexts: ['br', 's'], boundaryRefs: [{ line: 6, column: 11 }, { line: 5, column: 10 }], boundaryArg: 'br, s',
        adjacentTexts: ['e.sideFaces()'], adjacentRefs: [null], adjacentArg: 'e.sideFaces()',
        guidesTexts: ['p'], guidesRefs: [{ line: 7, column: 10 }], guidesArg: 'p',
      }),
      statement: `fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p)`,
    });
  });

  it("reads the chains in any order, and a list's elements as the picks of its row", async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toMatchObject({
      ok: true,
      parsed: parsedFill({
        continuity: 'g2',
        boundaryTexts: ['br', 's', 'e.endEdges(0)'], boundaryArg: '[br, s], e.endEdges(0)',
        boundaryRefs: [{ line: 6, column: 11 }, { line: 5, column: 10 }, null],
        adjacentTexts: ['e.sideFaces(0)', 'e.sideFaces(2)'], adjacentRefs: [null, null], adjacentArg: '[e.sideFaces(0)], e.sideFaces(2)',
        guidesTexts: ['p', 's', 'br'], guidesArg: '[p, s], br',
        guidesRefs: [{ line: 7, column: 10 }, { line: 5, column: 10 }, { line: 6, column: 11 }],
      }),
    });
  });

  it('keeps a chain the dialog does not edit after the ones it does', async () => {
    expect(await parseFeatureStatement(WRITTEN, 12)).toMatchObject({
      ok: true, parsed: parsedFill({ continuity: 'g1' }), statement: `fill(e.endEdges()).continuity('g1')`,
    });
  });

  it('reads .new() as a fill kept apart, before or after the other chains, the members after it kept', async () => {
    expect(await parseFeatureStatement(WRITTEN, 17)).toEqual({ ok: true, parsed: parsedFill({ op: 'new' }), statement: 'fill(e.endEdges()).new()' });
    expect(await parseFeatureStatement(WRITTEN, 18)).toEqual({
      ok: true,
      parsed: parsedFill({
        op: 'new',
        continuity: 'g1',
        boundaryTexts: ['br', 's'], boundaryRefs: [{ line: 6, column: 11 }, { line: 5, column: 10 }], boundaryArg: 'br, s',
        adjacentTexts: ['e.sideFaces()'], adjacentRefs: [null], adjacentArg: 'e.sideFaces()',
        guidesTexts: ['p'], guidesRefs: [{ line: 7, column: 10 }], guidesArg: 'p',
      }),
      statement: `fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new()`,
    });
    expect(await parseFeatureStatement(WRITTEN, 19)).toMatchObject({
      ok: true,
      parsed: parsedFill({ op: 'new', guidesTexts: ['p'], guidesRefs: [{ line: 7, column: 10 }], guidesArg: 'p' }),
      statement: 'fill(e.endEdges()).new().guides(p)',
    });
  });

  it('reads back the statement the create path writes', async () => {
    const written = await applyFeatureEdit(CODE, FULL);
    expect(written.error).toBeUndefined();
    const { parsed } = await parseFeatureStatement(WRITTEN, 9) as { parsed: unknown };
    expect(await parseFeatureStatement(written.newCode, 8)).toMatchObject({ ok: true, parsed });
  });

  it('refuses a spread in a row, a continuity that is no literal word, an empty list, .new() twice and .new() after a chain it does not edit', async () => {
    const refusals: [number, string][] = [
      [13, 'fill() spreads a list into its boundary pieces, so they cannot be shown one by one — edit it in the source'],
      [14, '.guides() spreads a list into its guides, so they cannot be shown one by one — edit it in the source'],
      [15, `the .continuity() argument is not 'g0' or 'g1' or 'g2' — edit it in the source`],
      [16, 'fill() is given an empty list among its picks — edit it in the source'],
      [20, 'the statement chains .new() twice'],
      [21, 'a .new() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
    ];
    for (const [line, reason] of refusals) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });
});

describe('editing a fill', () => {
  /** The statement line an edit of `line` leaves, and the rest of the file checked to be as it was. */
  async function edited(line: number, spec: ApplyFeatureEditSpec): Promise<string> {
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result.error).toBeUndefined();
    const text = result.newCode.split('\n')[line - 1];
    expect(result.newCode).toBe(withLine(line, text));
    return text;
  }

  it('switches to position: .continuity() and .adjacent() go, .guides() and the name stay as written', async () => {
    expect(await edited(9, editSpec(9, { continuity: 'g0' }))).toBe(`const fl = fill(br, s).guides(p).name('Fill 2')`);
  });

  it('changes the continuity alone, every row left as written', async () => {
    expect(await edited(9, editSpec(9, { continuity: 'g2' })))
      .toBe(`const fl = fill(br, s).continuity('g2').adjacent(e.sideFaces()).guides(p).name('Fill 2')`);
    expect(await edited(8, editSpec(8, { continuity: 'g1' }))).toBe(`fill(e.endEdges()).continuity('g1').name('Fill 1')`);
  });

  it('writes nothing new for an edit that leaves everything, the rows given back whole too', async () => {
    expect((await applyFeatureEdit(WRITTEN, editSpec(9, {}))).newCode).toBe(WRITTEN);
    const same = editSpec(9, {
      boundary: { kind: 'picks', picks: [kept(0), kept(1)] },
      adjacent: { kind: 'keep' },
      guides: { kind: 'picks', picks: [kept(0)] },
    });
    expect((await applyFeatureEdit(WRITTEN, same)).newCode).toBe(WRITTEN);
  });

  it('adds .new() last, every row and chain left as written, and takes it off again', async () => {
    expect(await edited(9, editSpec(9, { op: 'new' })))
      .toBe(`const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new().name('Fill 2')`);
    expect(await edited(8, editSpec(8, { op: 'new' }))).toBe(`fill(e.endEdges()).new().name('Fill 1')`);

    expect(await edited(17, editSpec(17, { op: 'add' }))).toBe('fill(e.endEdges())');
    expect(await edited(18, editSpec(18, { op: 'add' })))
      .toBe(`const lid = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).name('Lid').color('red')`);
  });

  it('keeps .new() through an edit of the rest, and writes nothing new for one that leaves it', async () => {
    expect(await edited(17, editSpec(17, { continuity: 'g1' }))).toBe(`fill(e.endEdges()).continuity('g1').new()`);
    expect((await applyFeatureEdit(WRITTEN, editSpec(18, {}))).newCode).toBe(WRITTEN);
    expect((await applyFeatureEdit(WRITTEN, editSpec(17, { op: 'new' }))).newCode).toBe(WRITTEN);
    // Written before the other chains, it is written back last, where the dialog writes it.
    expect(await edited(19, editSpec(19, {}))).toBe('fill(e.endEdges()).guides(p).new()');
  });

  it('writes the chains in their order when it rewrites a statement that has them in another', async () => {
    expect(await edited(10, editSpec(10, { continuity: 'g1' })))
      .toBe(`fill([br, s], e.endEdges(0)).continuity('g1').adjacent([e.sideFaces(0)], e.sideFaces(2)).guides([p, s], br)`);
  });

  it('adds a guide beside the one kept, a point too, and takes the guides off with an empty list', async () => {
    const added = editSpec(9, { guides: { kind: 'picks', picks: [kept(0), whole(0), corner(0)] } }, [curve(5, 10), body(4, 10)], [bucket(1, 'endEdges', 2)]);
    expect(await edited(9, added))
      .toBe(`const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p, s, e.endEdges(2).start()).name('Fill 2')`);

    expect(await edited(9, editSpec(9, { guides: { kind: 'picks', picks: [] } })))
      .toBe(`const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces()).name('Fill 2')`);
  });

  it('gives a fill its first adjacent faces, replaces them, and takes them off', async () => {
    const first = editSpec(8, { continuity: 'g1', adjacent: { kind: 'picks', picks: [selector(0)] } }, [body(4, 10)], [bucket(0, 'sideFaces', 1)]);
    expect(await edited(8, first)).toBe(`fill(e.endEdges()).continuity('g1').adjacent(e.sideFaces(1)).name('Fill 1')`);

    const replaced = editSpec(9, { adjacent: { kind: 'picks', picks: [selector(0)] } }, [body(4, 10)], [bucket(0, 'sideFaces', 3)]);
    expect(await edited(9, replaced)).toBe(`const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces(3)).guides(p).name('Fill 2')`);

    expect(await edited(9, editSpec(9, { adjacent: { kind: 'picks', picks: [] } })))
      .toBe(`const fl = fill(br, s).continuity('g1').guides(p).name('Fill 2')`);
  });

  it('re-picks the boundary, the pieces kept by their place', async () => {
    const spec = editSpec(9, { boundary: { kind: 'picks', picks: [kept(1), selector(0)] } }, [body(4, 10)], [bucket(0, 'endEdges', 1, 2, 3)]);
    expect(await edited(9, spec)).toBe(`const fl = fill(s, e.endEdges(1, 2, 3)).continuity('g1').adjacent(e.sideFaces()).guides(p).name('Fill 2')`);
  });

  it('drops an .adjacent() written by hand at position when it rewrites the statement, and writes it as it was once the edit sets a continuity that reads it', async () => {
    expect((await applyFeatureEdit(WRITTEN, editSpec(11, {}))).newCode).toBe(withLine(11, 'fill(e.endEdges()).guides(p)'));
    expect(await edited(11, editSpec(11, { continuity: 'g1' }))).toBe(`fill(e.endEdges()).continuity('g1').adjacent(e.sideFaces()).guides(p)`);
  });

  it('refuses an emptied boundary, a kept operand the statement does not have, a bad continuity, a removal and a statement the dialog cannot show', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [editSpec(9, { boundary: { kind: 'picks', picks: [] } }), 'fill: the boundary row is empty — pick the edges of one closed loop for it'],
      [editSpec(9, { guides: { kind: 'picks', picks: [kept(3)] } }), 'malformed fill edit spec: the guides row keeps an operand the statement does not have'],
      [editSpec(9, { continuity: 'smooth' as never }), 'malformed fill edit spec: bad continuity'],
      [editSpec(9, { op: 'remove' as never }), 'malformed fill edit spec: bad operation'],
      [editSpec(13, { continuity: 'g1' }), 'fill() spreads a list into its boundary pieces, so they cannot be shown one by one — edit it in the source'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(WRITTEN, spec);
      expect(result.error, JSON.stringify(spec.edit)).toBe(error);
      expect(result.newCode).toBe(WRITTEN);
    }
  });
});

describe('the fill among the tools', () => {
  /** The statement call on `line` of {@link WRITTEN}. */
  async function callAt(line: number): Promise<TSNode> {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    return findEditableCallAt(tree, splitLines(WRITTEN), line)!;
  }

  it('is the fill kind, edits its three chains and .new() and is named Fill n', async () => {
    const call = await callAt(9);
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('fill');
    expect([...OPTION_MEMBERS.fill]).toEqual(['continuity', 'adjacent', 'guides', 'new']);
    expect(displayTypeOf('fill', 'fill')).toBe('Fill');
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    expect(FeatureNames.chainFor(tree, 'fill', undefined, 'fill')).toBe(`.name('Fill 3')`);
  });

  it('binds as a fill producer, a repeat target and a surface, never as a curve or a solid', async () => {
    const callees = FeatureCallees.BUILT_IN;
    const call = await callAt(8);
    expect(callees.produces('fill', 'fill')).toBe(true);
    for (const featureType of ['fill', 'feature', 'surface']) {
      expect(callees.binds({ featureType, line: 8 }, call), featureType).toBe(true);
    }
    expect(callees.binds({ featureType: 'wire', line: 8 }, call)).toBe(false);
    // The accessors of a solid's producer (endEdges(), sideFaces()) are not a fill's.
    expect(callees.produces('extrude', 'fill')).toBe(false);
    expect(callees.produces('fill', 'extrude')).toBe(false);
  });

  it('resolves the boundary together and the guides pick by pick, and lets the two chained rows be empty', () => {
    expect(FILL_ROWS.kinds).toEqual({ boundary: 'curve', adjacent: 'surface', guides: 'guide' });
    expect(FILL_ROWS.ordered).toEqual(['guides']);
    expect(FILL_ROWS.optional).toEqual(['adjacent', 'guides']);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * The fake engine host: picks on the tube synthesize as `e.endEdges(<i>…)`
 * for edges and `e.sideFaces(<i>…)` for faces, one part per call.
 */
const fakeServer = routes.fakeHost(picks => ({
  producers: [{ line: 4, column: 10, featureType: 'extrude', nameHint: 'e', bind: true }],
  parts: [{
    producer: 0,
    accessor: picks[0].sub.type === 'face' ? 'sideFaces' : 'endEdges',
    indices: picks.map(pick => pick.sub.index),
    filterArgs: null,
  }],
}));

const serve = (host: unknown) => routes.serve(host);

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (index: number, shapeId = 'e1') => ({ kind: 'edge', shapeId, index });
const facePick = (index: number, shapeId = 'e1') => ({ kind: 'face', shapeId, index });
const vertexPick = (index: number, shapeId = 'e1') => ({ kind: 'vertex', shapeId, index });
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

/** A create request over {@link CODE}: the bridge and the sketch as the boundary. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'fill',
  boundary: [statement(6, 11), statement(5, 10)],
  ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a boundary of whole curves without synthesis, at position with no chain', async () => {
    const base = await serve(fakeServer);

    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'fill(br, s)' } });
    expect(routes.relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'fill',
      fill: { boundary: [{ kind: 'producer', producer: 0 }, { kind: 'producer', producer: 1 }], continuity: 'g0', adjacent: [], guides: [] },
      producers: [
        { line: 6, column: 11, featureType: 'wire', nameHint: 'c', bind: true },
        { line: 5, column: 10, featureType: 'wire', nameHint: 'c', bind: true },
      ],
      parts: [],
    });
    expect(routes.synthesized).toEqual([]);
    expect(await routes.written(base, CODE)).toContain(`\nfill(br, s).name('Fill 1')\n`);
  });

  it('synthesizes the boundary edges together, the adjacent faces together and each guide edge on its own, under the fill kind', async () => {
    const base = await serve(fakeServer);
    const body = request({
      boundary: [edgePick(0), edgePick(1), edgePick(2), edgePick(3)],
      continuity: 'g1',
      adjacent: [facePick(0), facePick(2)],
      guides: [statement(7, 10), edgePick(5), edgePick(6), edgePick(5)],
    });

    expect(await routes.previewed(base, body))
      .toBe(`fill(e.endEdges(0, 1, 2, 3)).continuity('g1').adjacent(e.sideFaces(0, 2)).guides(p, e.endEdges(5), e.endEdges(6))`);
    expect(routes.synthesized.map(call => [call.feature, call.picks.map(pick => `${pick.sub.type} ${pick.sub.index}`)])).toEqual([
      ['fill', ['edge 0', 'edge 1', 'edge 2', 'edge 3']],
      ['fill', ['face 0', 'face 2']],
      ['fill', ['edge 5']],
      ['fill', ['edge 6']],
    ]);

    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    expect(routes.relayed[0].spec.fill).toEqual({
      boundary: [{ kind: 'selector', part: 0 }],
      continuity: 'g1',
      op: 'add',
      adjacent: [{ kind: 'selector', part: 1 }],
      guides: [{ kind: 'producer', producer: 1 }, { kind: 'selector', part: 2 }, { kind: 'selector', part: 3 }],
    });
  });

  it("writes .new() for the operation 'new', and nothing for a join, the default", async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request({ op: 'new' }))).toBe('fill(br, s).new()');
    expect(await routes.previewed(base, request({ op: 'add' }))).toBe('fill(br, s)');

    expect((await post(`${base}/apply-feature`, request({ op: 'new', guides: [statement(7, 10)] }))).status).toBe(200);
    expect(routes.relayed[0].spec.fill).toMatchObject({ op: 'new' });
    expect(await routes.written(base, CODE)).toContain(`\nfill(br, s).guides(p).new().name('Fill 1')\n`);
  });

  it('leaves the adjacent faces out at position, with nothing synthesized for them', async () => {
    const base = await serve(fakeServer);
    const body = request({ adjacent: [facePick(0)], guides: [statement(7, 10)] });
    expect(await routes.previewed(base, body)).toBe('fill(br, s).guides(p)');
    expect(routes.synthesized).toEqual([]);
  });

  it('refuses malformed fields and picks from another file before anything is synthesized', async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ boundary: [] }), 'boundary must be a non-empty list of picks: {kind: "statement", filePath, line, column} or {kind: "edge", shapeId, index}'],
      [request({ boundary: undefined }), /^boundary must be a non-empty list of picks/],
      [request({ boundary: [facePick(0)] }), 'boundary takes curves and edges, not a face'],
      [request({ boundary: [vertexPick(0)] }), 'boundary takes curves and edges, not a vertex'],
      [request({ continuity: 'smooth' }), 'continuity must be "g0" or "g1" or "g2"'],
      [request({ op: 'remove' }), 'op must be "add" or "new"'],
      [request({ op: true }), 'op must be "add" or "new"'],
      [request({ continuity: 'g1', adjacent: [edgePick(0)] }), 'adjacent takes surfaces and faces, not an edge'],
      [request({ continuity: 'g1', adjacent: 'all' }), 'adjacent must be a list of picks: {kind: "statement", filePath, line, column} or {kind: "face", shapeId, index}'],
      [request({ guides: [facePick(0)] }), 'guides takes curves, edges and points, not a face'],
      [request({ guides: [{ kind: 'vertex', shapeId: 'e1' }] }), 'guides holds a vertex pick without its {shapeId, index}'],
      [request({ guides: {} }), 'guides must be a list of picks: {kind: "statement", filePath, line, column} or {kind: "edge"|"vertex", shapeId, index}'],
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
    const elsewhere = { kind: 'statement', filePath: '/ws/other.fluid.js', line: 3, column: 0 };
    expect(await post(`${base}/apply-feature`, request({ guides: [elsewhere] }))).toEqual({
      status: 422, body: { success: false, reason: 'the boundary, the adjacent faces and the guides come from different files' },
    });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  describe('an edit', () => {
    const edit = (line: number, fields: Record<string, unknown> = {}) => ({ feature: 'fill', edit: at(line, 0), ...fields });

    beforeEach(() => {
      routes.reset(WRITTEN);
    });

    it('switches to position without a boundary: .continuity() and .adjacent() go, .guides() stays as written', async () => {
      const base = await serve(fakeServer);
      const body = edit(9, {
        expectedStatement: `fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p)`,
        continuity: 'g0',
        // The row the dialog still holds is not written at position.
        adjacent: [facePick(1)],
      });

      expect(await routes.previewed(base, body)).toBe('fill(br, s).guides(p)');
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.fill).toEqual({ continuity: 'g0' });
      expect(routes.synthesized).toEqual([]);
      expect(await routes.written(base, WRITTEN)).toBe(withLine(9, `const fl = fill(br, s).guides(p).name('Fill 2')`));
    });

    it('sends only what changed: a guide added by its statement beside the one kept, the guides emptied, the rest as written', async () => {
      const base = await serve(fakeServer);
      const added = edit(9, { guides: [kept(0), statement(5, 10)] });
      expect(await routes.previewed(base, added)).toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p, s)`);
      expect((await post(`${base}/apply-feature`, added)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.fill).toEqual({
        guides: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'producer', producer: 0 }] },
      });

      expect(await routes.previewed(base, edit(9, { guides: [], boundary: { kind: 'keep' } })))
        .toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces())`);
    });

    it('adds .new() alone and takes it off alone, sending only the operation', async () => {
      const base = await serve(fakeServer);
      const added = edit(9, { op: 'new' });
      expect(await routes.previewed(base, added)).toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new()`);
      expect((await post(`${base}/apply-feature`, added)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.fill).toEqual({ op: 'new' });
      expect(await routes.written(base, WRITTEN))
        .toBe(withLine(9, `const fl = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).new().name('Fill 2')`));

      routes.reset(WRITTEN);
      expect((await post(`${base}/apply-feature`, edit(18, { op: 'add' }))).status).toBe(200);
      expect(await routes.written(base, WRITTEN))
        .toBe(withLine(18, `const lid = fill(br, s).continuity('g1').adjacent(e.sideFaces()).guides(p).name('Lid').color('red')`));
    });

    it('re-picks edges, faces and vertices against the scene before the statement, which asks a boundary', async () => {
      const base = await serve(fakeServer);
      for (const fields of [{ boundary: [edgePick(3)] }, { adjacent: [facePick(3)] }, { guides: [vertexPick(0)] }]) {
        expect(await post(`${base}/apply-feature`, edit(9, fields)), JSON.stringify(fields))
          .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      }

      const before = { index: 4, type: 'fill', line: 9, column: 0 };
      expect(await routes.previewed(base, edit(9, { adjacent: [facePick(3)], guides: [kept(0), edgePick(2)], before })))
        .toBe(`fill(br, s).continuity('g1').adjacent(e.sideFaces(3)).guides(p, e.endEdges(2))`);
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['fill', before], ['fill', before]]);
    });

    it('refuses a bad continuity, a removal, a pick of the wrong kind, an emptied boundary and a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(9, { continuity: 'g3' })))
        .toEqual({ status: 400, body: { error: 'continuity must be "g0" or "g1" or "g2"' } });
      expect(await post(`${base}/apply-feature`, edit(9, { op: 'remove' })))
        .toEqual({ status: 400, body: { error: 'op must be "add" or "new"' } });
      expect(await post(`${base}/apply-feature`, edit(9, { adjacent: [edgePick(0)] })))
        .toEqual({ status: 400, body: { error: 'adjacent takes surfaces and faces, not an edge' } });
      expect((await post(`${base}/apply-feature`, edit(9, { boundary: [] }))).body.error).toMatch(/^boundary must be a non-empty list of picks/);

      const reason = 'fill() spreads a list into its boundary pieces, so they cannot be shown one by one — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(13, { continuity: 'g1' }))).toEqual({ status: 422, body: { success: false, reason } });
      expect(await post(`${base}/feature/parse`, { line: 13, filePath: FILE })).toEqual({ status: 422, body: { error: reason } });
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('the preview', () => {
    const ghost = (fields: Record<string, unknown> = {}) => ({ feature: 'fill', boundary: [statement(6, 11), edgePick(2)], ...fields });

    it('hands the engine each row in pick order, the chained rows empty, the continuity position and the operation a join when left out', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature-ghost`, ghost()))
        .toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'fill',
        operation: 'add',
        boundary: [{ kind: 'statement', filePath: FILE, line: 6 }, { kind: 'edge', shapeId: 'e1', index: 2 }],
        continuity: 'g0',
        adjacent: [],
        guides: [],
      });

      await post(`${base}/feature-ghost`, ghost({
        continuity: 'g2', adjacent: [facePick(1), statement(4, 10)], guides: [vertexPick(3), statement(7, 10), edgePick(4)],
      }));
      expect(routes.received).toMatchObject({
        continuity: 'g2',
        adjacent: [{ kind: 'face', shapeId: 'e1', index: 1 }, { kind: 'statement', filePath: FILE, line: 4 }],
        guides: [{ kind: 'vertex', shapeId: 'e1', index: 3 }, { kind: 'statement', filePath: FILE, line: 7 }, { kind: 'edge', shapeId: 'e1', index: 4 }],
      });
    });

    it("hands the engine the operation 'new' for a fill kept apart, so it checks no join", async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost({ op: 'new' }));
      expect(routes.received).toMatchObject({ feature: 'fill', operation: 'new' });
      await post(`${base}/feature-ghost`, ghost({ op: 'add' }));
      expect(routes.received).toMatchObject({ feature: 'fill', operation: 'add' });
    });

    it('answers a join the build would refuse with the surface, marked approximate', async () => {
      const approximate = 'fill: the surface could not be joined to the surface from line 4 along its rim.';
      const base = await serve({ ...fakeServer, featureGhost: async () => ({ status: 200, solids: [], approximate }) });
      expect(await post(`${base}/feature-ghost`, ghost())).toEqual({ status: 200, body: { success: true, solids: [], approximate } });
    });

    it('leaves the adjacent faces out at position, as the statement does', async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost({ adjacent: [facePick(1)], guides: [edgePick(4)] }));
      expect(routes.received).toMatchObject({ continuity: 'g0', adjacent: [], guides: [{ kind: 'edge', shapeId: 'e1', index: 4 }] });
    });

    it("names an edit's own statement, so the engine reads the bodies beside the boundary as they were before it", async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost({ exclude: { filePath: FILE, line: 9 } }));
      expect(routes.received).toMatchObject({ exclude: { filePath: FILE, line: 9 } });
    });

    it('answers what the build would warn of beside the surface', async () => {
      const warnings = ['fill: edge 1 lies between two faces and was matched by position only; list one of them in .adjacent().'];
      const base = await serve({ ...fakeServer, featureGhost: async () => ({ status: 200, solids: [], warnings }) });
      expect(await post(`${base}/feature-ghost`, ghost())).toEqual({ status: 200, body: { success: true, solids: [], warnings } });
    });

    it('answers a stand-in for a boundary still open marked approximate, with the refusal the build gives', async () => {
      const approximate = 'fill: the boundary is not closed: it has open ends at (0, 0, 10) and (0, 20, 10).';
      const base = await serve({ ...fakeServer, featureGhost: async () => ({ status: 200, solids: [], approximate }) });
      expect(await post(`${base}/feature-ghost`, ghost())).toEqual({ status: 200, body: { success: true, solids: [], approximate } });
    });

    it('refuses a preview with no boundary, a pick of the wrong kind, a bad continuity, a removal or a malformed exclude', async () => {
      const base = await serve(fakeServer);
      for (const [body, reason] of [
        [ghost({ boundary: [] }), 'Invalid fill picks'],
        [ghost({ boundary: undefined }), 'Invalid fill picks'],
        [ghost({ boundary: [facePick(0)] }), 'Invalid fill picks'],
        [ghost({ adjacent: [edgePick(0)] }), 'Invalid fill picks'],
        [ghost({ adjacent: [vertexPick(0)] }), 'Invalid fill picks'],
        [ghost({ guides: [facePick(0)] }), 'Invalid fill picks'],
        [ghost({ continuity: 'smooth' }), 'Invalid fill continuity'],
        [ghost({ op: 'remove' }), 'Invalid op'],
        [ghost({ exclude: { line: 9 } }), 'Invalid exclude reference'],
      ] as const) {
        expect(await post(`${base}/feature-ghost`, body), JSON.stringify(body)).toEqual({ status: 400, body: { success: false, reason } });
      }
      expect(routes.received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// The routes over a scene the real engine built.

const located = locatedIn(FILE);

/** The area of the shapes, to six decimals. */
const areaOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).surfaceAreaMm2, 0));

/** How far the shapes pass from the point `at`. */
const distanceTo = (shapes: Shape[], at: number[]) =>
  Math.min(...shapes.map(shape => EdgeOps.distancePointToShapeRaw(new Point(at[0], at[1], at[2]), shape.getShape())));

/** The engine's warning of a boundary edge of a solid no listed face is beside. */
const leftAtPosition = (index: number) =>
  `fill: edge ${index} lies between two faces and was matched by position only; list one of them in .adjacent().`;

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 10 tube of four walls `w`
   * (line 4), a 40 × 20 × 10 block `b` beside it, from x = 60 (line 6), a
   * sketch point at (20, 10, 13) above the tube (line 8) and a sketch line
   * from (10, 10, 12) to (30, 10, 12) (line 11).
   */
  const STAGED = [
    `import { sketch, line, extrude, plane, point } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { ${RECT} })`,
    `const w = extrude(10).surface()`,
    `sketch('xy', () => { line([60, 0], [100, 0]); line([100, 0], [100, 20]); line([100, 20], [60, 20]); line([60, 20], [60, 0]) })`,
    `const b = extrude(10)`,
    `const s = sketch(plane('xy', 13), () => {`,
    `  point([20, 10])`,
    `})`,
    `const crown = sketch(plane('xy', 12), () => {`,
    `  line([10, 10], [30, 10])`,
    `})`,
  ];

  /** The statement {@link stage} writes on line 13 when asked, as the code holds it. */
  const APPLIED = `fill(b.endEdges()).continuity('g1').adjacent(b.endFaces()).guides(crown).name('Fill 1')`;

  /** Builds {@link STAGED} — with `applied`, the tangent fill of the block's top rim on line 13 too. */
  function stage(applied = false) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const w = located((extrude(10) as any).surface(), 4, 10);
    located(sketch('xy', () => {
      line([60, 0], [100, 0]);
      line([100, 0], [100, 20]);
      line([100, 20], [60, 20]);
      line([60, 20], [60, 0]);
    }), 5, 0);
    const b = located(extrude(10), 6, 10);
    let p: unknown;
    located(sketch(plane('xy', 13), () => {
      p = located(point([20, 10]), 8, 2);
    }), 7, 10);
    const crown = located(sketch(plane('xy', 12), () => {
      located(line([10, 10], [30, 10]), 11, 2);
    }), 10, 14);
    const fl = applied
      ? located(fill((b as any).endEdges()).continuity('g1').adjacent((b as any).endFaces()).guides(crown) as unknown as SceneObject, 13, 0)
      : null;
    const scene = render();
    const errors = scene.getAllSceneObjects().filter(obj => obj !== fl).map(obj => obj.getError()).filter(Boolean);
    expect(errors).toEqual([]);
    const code = applied
      ? src(STAGED[0].replace('{ sketch', '{ fill, sketch'), ...STAGED.slice(1), APPLIED)
      : src(...STAGED);
    const tube = (w as unknown as SceneObject).getShapes()[0];
    const block = (b as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    return {
      scene, code, tube, block, fl,
      pointVertex: (p as SceneObject).getAddedShapes()[0],
    };
  }

  /** The picks of the four edges of the 40 × 20 rectangle of `shape` at height 10, from x = `x`, in walk order. */
  function rimPicks(shape: Shape, x = 0) {
    const corners = [[x, 0, 10], [x + 40, 0, 10], [x + 40, 20, 10], [x, 20, 10]];
    return corners.map((from, i) => edgePick(edgeBetween(shape, from, corners[(i + 1) % 4]), shape.id));
  }

  /** The pick of the flat face of `shape` whose centre lies at height `z`. */
  function facePickAt(shape: Shape, z: number) {
    const index = Explorer.findFacesWrapped(shape).findIndex(face => Math.abs(ShapeMeasure.centerOfMass(face).z - z) < 1e-6);
    return facePick(index, shape.id);
  }

  /** The pick of the vertex of `shape` at `at`. */
  function vertexPickAt(shape: Shape, at: number[]) {
    const index = Explorer.findVerticesWrapped(shape).findIndex(vertex => {
      const p = vertex.toPoint();
      return [p.x, p.y, p.z].every((v, i) => Math.abs(v - at[i]) < 1e-6);
    });
    return vertexPick(index, shape.id);
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The scene `code` builds and its fills, every object checked to build without an error. */
  function built(code: string): { scene: Scene; fills: Fill[] } {
    const scene = runFluid(code);
    const objects = scene.getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, fills: objects.filter((obj): obj is Fill => obj instanceof Fill) };
  }

  /**
   * Creates through the routes and writes the code: the statement written,
   * previewed first, and the fill it builds with its scene — what it holds
   * (`sheet`, the surfaces it joined too) and its own faces (`lid`).
   */
  async function create(base: string, code: string, body: Record<string, unknown>) {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode, newCode).toContain(`\n${text}.name('Fill 1')\n`);
    const { scene, fills } = built(newCode);
    expect(fills).toHaveLength(1);
    expect(fills[0].getName()).toBe('Fill 1');
    const lid = (fills[0].getState(Fill.FACES_KEY) ?? []) as Shape[];
    return { text, newCode, scene, fill: fills[0], sheet: fills[0].getShapes(), lid };
  }

  it("caps the rim loop of a surface, its four edges picked one by one, with a flat face joined to it", async () => {
    const { scene, code, tube } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, fill: fl, sheet, lid } = await create(base, code, { feature: 'fill', boundary: rimPicks(tube) });
    expect(text).toBe('fill(w.endEdges())');
    // One surface: the four walls and the cap, open at the bottom.
    expect(sheet).toHaveLength(1);
    expect(sheet[0].isSheet()).toBe(true);
    expect(areaOf(sheet)).toBe(2000);
    expect([reach(sheet, 'X'), reach(sheet, 'Y'), reach(sheet, 'Z')]).toEqual([[0, 40], [0, 20], [0, 10]]);
    expect(areaOf(lid)).toBe(800);
    expect([reach(lid, 'X'), reach(lid, 'Y'), reach(lid, 'Z')]).toEqual([[0, 40], [0, 20], [10, 10]]);
    expect(fl.getWarnings()).toEqual([]);
  });

  it("keeps the cap a surface of its own with the operation 'new', written .new()", async () => {
    const { scene, code, tube } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, sheet, lid } = await create(base, code, { feature: 'fill', boundary: rimPicks(tube), op: 'new' });
    expect(text).toBe('fill(w.endEdges()).new()');
    expect(sheet.every(shape => shape.isSheet())).toBe(true);
    expect(areaOf(sheet)).toBe(800);
    expect([reach(sheet, 'X'), reach(sheet, 'Y'), reach(sheet, 'Z')]).toEqual([[0, 40], [0, 20], [10, 10]]);
    expect(areaOf(lid)).toBe(800);
  });

  it('fills a loop of edges of a solid tangent to the adjacent face picked, and warns on its row when none is', async () => {
    const { scene, code, block } = stage();
    const base = await serve(engineHost(scene, code));
    const boundary = rimPicks(block, 60);

    const matched = await create(base, code, { feature: 'fill', boundary, continuity: 'g1', adjacent: [facePickAt(block, 10)] });
    expect(matched.text).toBe(`fill(b.endEdges()).continuity('g1').adjacent(b.endFaces())`);
    expect(areaOf(matched.sheet)).toBe(800);
    expect(matched.fill.getWarnings()).toEqual([]);
    expect(matched.scene.getRenderedObject(matched.fill)!.object).not.toHaveProperty('warnings');

    const alone = await create(base, code, { feature: 'fill', boundary, continuity: 'g1' });
    expect(alone.text).toBe(`fill(b.endEdges()).continuity('g1')`);
    // The row carries the warnings, where the timeline reads them.
    expect(alone.scene.getRenderedObject(alone.fill)!.object.warnings).toEqual([1, 2, 3, 4].map(leftAtPosition));
  });

  it('leads the fill through a guide vertex, a sketch point exported from its sketch, and through a guide curve', async () => {
    const { scene, code, tube, block, pointVertex } = stage();
    const base = await serve(engineHost(scene, code));
    const boundary = rimPicks(tube);

    const byPoint = await create(base, code, { feature: 'fill', boundary, guides: [vertexPick(0, pointVertex.id)] });
    expect(byPoint.text).toBe('fill(w.endEdges()).guides(s.geometries.p1)');
    expect(byPoint.newCode).toContain(`  const p1 = point([20, 10])\n  return { p1 };\n`);
    expect(distanceTo(byPoint.sheet, [20, 10, 13])).toBeLessThan(1e-6);
    // The fill's own face rises from the rim to the point; it is joined to the walls below.
    expect(reach(byPoint.lid, 'Z')).toEqual([10, 13]);
    expect(reach(byPoint.sheet, 'Z')).toEqual([0, 13]);

    const byCurve = await create(base, code, { feature: 'fill', boundary, guides: [statement(10, 14)] });
    expect(byCurve.text).toBe('fill(w.endEdges()).guides(crown)');
    expect(distanceTo(byCurve.sheet, [20, 10, 12])).toBeLessThan(1e-3);

    // A solid's corner is written as the end of the edge that names it.
    expect(await routes.previewed(base, { feature: 'fill', boundary, guides: [vertexPickAt(block, [60, 0, 10])] }))
      .toMatch(/^fill\(w\.endEdges\(\)\)\.guides\(b\.\w+\(.*\)\.(start|end)\(\)\)$/);
  });

  describe('single edges of a sketch', () => {
    /** A sketch of a 40 × 20 rectangle drawn a line to a line (lines 4 to 7 of a sketch on line 3), one of them bound, and a ridge 6 above it (line 10). */
    const DRAWN = [
      `import { sketch, line, plane } from 'fluidcad/core'`,
      ``,
      `sketch('xy', () => {`,
      `  line([0, 0], [40, 0])`,
      `  line([40, 0], [40, 20])`,
      `  const far = line([40, 20], [0, 20])`,
      `  line([0, 20], [0, 0])`,
      `})`,
      `const marks = sketch(plane('xy', 6), () => {`,
      `  line([10, 10], [30, 10])`,
      `})`,
    ];
    const COLUMNS = [2, 2, 14, 2];
    const side = (index: number) => ({ kind: 'sketch-entity', sketch: at(3, 0), entity: at(4 + index, COLUMNS[index]) });
    const ridge = { kind: 'sketch-entity', sketch: at(9, 14), entity: at(10, 2) };
    const sideGhost = (index: number) => ({ kind: 'statement', filePath: FILE, line: 4 + index });

    /** Builds {@link DRAWN}, every statement on its line. */
    function drawn() {
      located(sketch('xy', () => {
        located(line([0, 0], [40, 0]), 4, 2);
        located(line([40, 0], [40, 20]), 5, 2);
        located(line([40, 20], [0, 20]), 6, 14);
        located(line([0, 20], [0, 0]), 7, 2);
      }), 3, 0);
      located(sketch(plane('xy', 6), () => {
        located(line([10, 10], [30, 10]), 10, 2);
      }), 9, 14);
      const scene = render();
      expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
      return { scene, code: src(...DRAWN) };
    }

    it('writes each picked edge through its sketch, bound and exported first, and fills the loop they close', async () => {
      const { scene, code } = drawn();
      const base = await serve(engineHost(scene, code));

      const { text, newCode, sheet } = await create(base, code, { feature: 'fill', boundary: [0, 1, 2, 3].map(side) });
      expect(text).toBe('fill(s.geometries.l1, s.geometries.l2, s.geometries.far, s.geometries.l3)');
      expect(newCode).toContain(`const s = sketch('xy', () => {\n  const l1 = line([0, 0], [40, 0])\n  const l2 = line([40, 0], [40, 20])\n  const far = line([40, 20], [0, 20])\n  const l3 = line([0, 20], [0, 0])\n  return { l1, l2, far, l3 };\n})`);
      expect(areaOf(sheet)).toBe(800);
      // Nothing was synthesized: an edge of a sketch is no selector.
      expect(routes.synthesized).toEqual([]);
    });

    it('takes one as a guide beside a vertex, and mixes them with a sketch taken whole', async () => {
      const { scene, code } = drawn();
      const base = await serve(engineHost(scene, code));
      const byGuide = await create(base, code, { feature: 'fill', boundary: [statement(3, 0)], guides: [ridge] });
      expect(byGuide.text).toBe('fill(c).guides(marks.geometries.l1)');
      expect(distanceTo(byGuide.sheet, [20, 10, 6])).toBeLessThan(1e-3);
    });

    it('refuses a sketch entity among the adjacent faces, one without its call sites and one drawn in another file', async () => {
      const { scene, code } = drawn();
      const base = await serve(engineHost(scene, code));
      const refused = async (body: Record<string, unknown>) => (await post(`${base}/apply-feature`, { feature: 'fill', ...body })).body.error;
      expect(await refused({ boundary: [side(0)], continuity: 'g1', adjacent: [side(1)] }))
        .toBe('adjacent takes surfaces and faces, not an entity of a sketch');
      expect(await refused({ boundary: [{ kind: 'sketch-entity', sketch: at(3, 0) }] }))
        .toBe('boundary holds a sketch entity pick without its {sketch, entity} call sites');
      expect(await refused({ boundary: [{ kind: 'sketch-entity', sketch: at(3, 0), entity: { filePath: '/ws/other.fluid.js', line: 4, column: 2 } }] }))
        .toBe("boundary holds a sketch entity that is not in its sketch's file");
    });

    it('reads the applied fill back one chip an edge, gives each its own statement, and re-picks one beside the ones kept', async () => {
      const applied = [
        `import { fill, sketch, line, plane } from 'fluidcad/core'`,
        ``,
        `const s = sketch('xy', () => {`,
        `  const l1 = line([0, 0], [40, 0])`,
        `  const l2 = line([40, 0], [40, 20])`,
        `  const far = line([40, 20], [0, 20])`,
        `  const l3 = line([0, 20], [0, 0])`,
        `  return { l1, l2, far, l3 };`,
        `})`,
        `fill(s.geometries.l1, s.geometries.l2, s.geometries.far).name('Fill 1')`,
      ];
      const lines: unknown[] = [];
      const s = located(sketch('xy', () => {
        lines.push(located(line([0, 0], [40, 0]), 4, 13));
        lines.push(located(line([40, 0], [40, 20]), 5, 13));
        lines.push(located(line([40, 20], [0, 20]), 6, 14));
        lines.push(located(line([0, 20], [0, 0]), 7, 13));
      }), 3, 10);
      void s;
      const fl = located(fill(...lines.slice(0, 3) as SceneObject[]) as unknown as SceneObject, 10, 0);
      const scene = render();
      const code = src(...applied);
      const base = await serve(engineHost(scene, code));
      const before = { index: scene.getTimelineObjects().indexOf(fl), type: 'fill', line: 10, column: 0 };

      const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
      expect(parsed.body.parsed).toMatchObject({
        boundaryTexts: ['s.geometries.l1', 's.geometries.l2', 's.geometries.far'],
        boundaryArg: 's.geometries.l1, s.geometries.l2, s.geometries.far',
      });
      const sources = await post(`${base}/feature/sources`, { before });
      expect(sources.body.boundary).toEqual([4, 5, 6].map((at, i) => ({ kind: 'sketch', filePath: FILE, line: at, column: [13, 13, 14][i] })));

      // The open statement previews approximately from its own edges, and exactly once the fourth is picked.
      const ghostOf = (sides: number[]) => post(`${base}/feature-ghost`, {
        feature: 'fill', boundary: sides.map(sideGhost), exclude: { filePath: FILE, line: 10 },
      });
      expect((await ghostOf([0, 1, 2])).body).toMatchObject({ success: true, approximate: expect.stringContaining('not closed') });
      expect((await ghostOf([0, 1, 2, 3])).body).not.toHaveProperty('approximate');

      // The fourth side picked beside the three kept: only it is written, already bound.
      const edit = {
        feature: 'fill', edit: at(10, 0),
        boundary: [kept(0), kept(1), kept(2), { kind: 'sketch-entity', sketch: at(3, 10), entity: at(7, 13) }],
      };
      expect(await routes.previewed(base, edit)).toBe('fill(s.geometries.l1, s.geometries.l2, s.geometries.far, s.geometries.l3)');
      expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
      const newCode = await routes.written(base, code);
      expect(newCode).toBe(code.replace('s.geometries.far)', 's.geometries.far, s.geometries.l3)'));
      expect(built(newCode).fills[0].getShapes().every(shape => shape.isSheet())).toBe(true);
    });
  });

  it('reads an applied fill back with its sources, then switches it to position: the chains go, the guide stays', async () => {
    const { scene, code, fl } = stage(true);
    expect(fl!.getError()).toBeNull();
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(fl!), type: 'fill', line: 13, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 13, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedFill({
        continuity: 'g1',
        boundaryTexts: ['b.endEdges()'], boundaryArg: 'b.endEdges()',
        adjacentTexts: ['b.endFaces()'], adjacentRefs: [null], adjacentArg: 'b.endFaces()',
        guidesTexts: ['crown'], guidesRefs: [{ line: 10, column: 14 }], guidesArg: 'crown',
      }),
      statement: `fill(b.endEdges()).continuity('g1').adjacent(b.endFaces()).guides(crown)`,
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({
      ok: true,
      feature: 'fill',
      boundary: [{ kind: 'entities', entities: [{ sub: { type: 'edge' } }, { sub: { type: 'edge' } }, { sub: { type: 'edge' } }, { sub: { type: 'edge' } }] }],
      adjacent: [{ kind: 'entities', entities: [{ sub: { type: 'face' } }] }],
      guides: [{ kind: 'sketch', filePath: FILE, line: 10, column: 14 }],
    });

    const edit = { feature: 'fill', edit: at(13, 0), continuity: 'g0' };
    expect(await routes.previewed(base, edit)).toBe('fill(b.endEdges()).guides(crown)');
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(APPLIED, `fill(b.endEdges()).guides(crown).name('Fill 1')`));
  });

  it('re-picks the guides of an applied fill against the scene before it: a vertex beside the curve kept', async () => {
    const { scene, code, fl, block } = stage(true);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(fl!), type: 'fill', line: 13, column: 0 };

    const edit = { feature: 'fill', edit: at(13, 0), guides: [kept(0), vertexPickAt(block, [60, 0, 0])], before };
    expect(await routes.previewed(base, edit))
      .toMatch(/^fill\(b\.endEdges\(\)\)\.continuity\('g1'\)\.adjacent\(b\.endFaces\(\)\)\.guides\(crown, b\.\w+\(.*\)\.(start|end)\(\)\)$/);
  });

  describe('the preview', () => {
    const ghost = (fields: Record<string, unknown>) => ({ feature: 'fill', ...fields });
    const kinds = (answer: { solids: { kind: string }[] }) => answer.solids.map(solid => solid.kind);

    it('draws the fill on a rim alone as a surface whether it joins or is kept apart', async () => {
      const { scene, code, tube } = stage();
      const base = await serve(engineHost(scene, code));

      for (const op of [undefined, 'add', 'new']) {
        const answer = await post(`${base}/feature-ghost`, ghost({ boundary: rimPicks(tube), ...(op ? { op } : {}) }));
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(kinds(answer.body), String(op)).toEqual(['surface']);
        expect(answer.body, String(op)).not.toHaveProperty('approximate');
      }
    });

    it('draws the fill as a surface, and answers the warnings its row would carry', async () => {
      const { scene, code, tube, block, pointVertex } = stage();
      const base = await serve(engineHost(scene, code));

      const cap = await post(`${base}/feature-ghost`, ghost({ boundary: rimPicks(tube), guides: [vertexPick(0, pointVertex.id)] }));
      expect(cap.status, JSON.stringify(cap.body)).toBe(200);
      expect(kinds(cap.body)).toEqual(['surface']);
      expect(cap.body).not.toHaveProperty('warnings');

      const boundary = rimPicks(block, 60);
      const alone = await post(`${base}/feature-ghost`, ghost({ boundary, continuity: 'g1' }));
      expect(alone.status, JSON.stringify(alone.body)).toBe(200);
      expect(kinds(alone.body)).toEqual(['surface']);
      expect(alone.body.warnings).toEqual([1, 2, 3, 4].map(leftAtPosition));

      const matched = await post(`${base}/feature-ghost`, ghost({ boundary, continuity: 'g1', adjacent: [facePickAt(block, 10)] }));
      expect(matched.status, JSON.stringify(matched.body)).toBe(200);
      expect(matched.body).not.toHaveProperty('warnings');
    });

    it('draws a boundary still open closed by a straight side, marked approximate with the open ends; one edge alone is the refusal; a pick the scene no longer holds draws nothing', async () => {
      const { scene, code, tube } = stage();
      const base = await serve(engineHost(scene, code));

      const open = await post(`${base}/feature-ghost`, ghost({ boundary: rimPicks(tube).slice(0, 3) }));
      expect(open.status).toBe(200);
      expect(open.body).toMatchObject({
        success: true,
        solids: [{ kind: 'surface' }],
        approximate: 'fill: the boundary is not closed: it has open ends at (0, 0, 10) and (0, 20, 10).',
      });

      const one = await post(`${base}/feature-ghost`, ghost({ boundary: rimPicks(tube).slice(0, 1) }));
      expect(one).toEqual({
        status: 422,
        body: { success: false, surface: true, reason: 'fill: the boundary is not closed: it has open ends at (0, 0, 10) and (40, 0, 10).' },
      });

      const stale = await post(`${base}/feature-ghost`, ghost({ boundary: [edgePick(0, 'gone')] }));
      expect(stale.status).toBe(422);
      expect(stale.body).not.toHaveProperty('surface');
    });

    it("reads the bodies beside the boundary as of an edited statement's own call site", async () => {
      const { scene, code, block } = stage(true);
      const base = await serve(engineHost(scene, code));

      const edited = await post(`${base}/feature-ghost`, ghost({
        boundary: rimPicks(block, 60), continuity: 'g1', adjacent: [facePickAt(block, 10)], guides: [statement(10, 14)],
        exclude: { filePath: FILE, line: 13 },
      }));
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(kinds(edited.body)).toEqual(['surface']);
    });
  });
});
