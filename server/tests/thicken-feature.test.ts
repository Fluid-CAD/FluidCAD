// The thicken — `thicken(thickness, surfaces)` — written, read back and
// edited by the server: the statement from its thickness and its row of
// surface picks, then `.symmetric()`, the operation and the scope; its parse
// into the dialog's values; an edit of any of them with everything else kept
// as written; the refusals, a literal zero thickness in the engine's words;
// its kind, name and binding; and the preview request. The transform is
// exercised on code alone; the routes on a fake server, then on a scene the
// real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import thicken from '../../lib/core/thicken.js';
import { line } from '../../lib/core/2d/index.js';
import { ThickenOps } from '../../lib/oc/thicken-ops.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { Thicken } from '../../lib/features/thicken.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

/** The engine's refusal of a zero thickness, hint left off. */
const ZERO = ThickenOps.zeroRefusal().diagnostic;

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
const surface = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'surface', nameHint: 's', bind: true });
const scoped = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'feature', nameHint: 'f', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

/**
 * A 40 × 20 × 10 block `b` (line 4), a wall surface `s` (line 6), a loaded
 * surface `wing` (line 7) and a parameter `t` (line 8).
 */
const CODE = src(
  `import { sketch, line, extrude, load, param } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
  `sketch('xy', () => { line([0, 30], [20, 30]) })`,
  `const s = extrude(10).surface()`,
  `const wing = load('wing.step')`,
  `const t = param('T', 2)`,
);

/** The import line once the thicken is written into {@link CODE}. */
const IMPORTS = `import { thicken, sketch, line, extrude, load, param } from 'fluidcad/core'`;

/** A create spec over {@link CODE}. */
function createSpec(
  thicken: Partial<NonNullable<ApplyFeatureEditSpec['thicken']>>,
  producers: Producer[],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return {
    feature: 'thicken',
    filePath: FILE,
    thicken: { op: 'add', thickness: 2, symmetric: false, surfaces: [whole(0)], ...thicken },
    producers,
    parts,
    imports: [],
  };
}

/** An edit of the thicken statement on `line`. */
function editSpec(
  line: number,
  thicken: NonNullable<ApplyFeatureEditSpec['edit']>['thicken'],
  producers: Producer[] = [],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return {
    feature: 'thicken', filePath: FILE, producers, parts, imports: [],
    edit: { line, column: 0, thicken },
  };
}

/** The statement the create spec writes into {@link CODE}, its imports and name checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing a thicken', () => {
  it('writes thicken(2, s) for a surface picked whole, named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({}, [surface(6, 10)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      IMPORTS,
      ``,
      `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
      `const b = extrude(10)`,
      `sketch('xy', () => { line([0, 30], [20, 30]) })`,
      `const s = extrude(10).surface()`,
      `const wing = load('wing.step')`,
      `const t = param('T', 2)`,
      `thicken(2, s).name('Thicken 1')`,
    ));
  });

  it('writes .symmetric() before the operation, and .new() for a body of its own', async () => {
    expect(await writes(createSpec({ symmetric: true, op: 'new' }, [surface(6, 10)])))
      .toBe(`thicken(2, s).symmetric().new().name('Thicken 1')`);
  });

  it('writes .remove() then the scope last, the scope solid by its variable', async () => {
    expect(await writes(createSpec({ op: 'remove', scope: [1] }, [surface(6, 10), scoped(4, 10)])))
      .toBe(`thicken(2, s).remove().scope(b).name('Thicken 1')`);
  });

  it('writes two surfaces as a list, in pick order, and a negative thickness as given', async () => {
    expect(await writes(createSpec({ thickness: -1.5, surfaces: [whole(0), whole(1)] }, [surface(6, 10), surface(7, 13)])))
      .toBe(`thicken(-1.5, [s, wing]).name('Thicken 1')`);
  });

  it('writes faces of a solid by their selector', async () => {
    expect(await writes(createSpec({ thickness: 1, op: 'new', surfaces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces', 0, 2)])))
      .toBe(`thicken(1, b.sideFaces(0, 2)).new().name('Thicken 1')`);
  });

  it('writes a parameter or an expression as the thickness, as written', async () => {
    for (const thickness of ['t', 't / 2', '-t']) {
      expect(await writes(createSpec({ thickness }, [surface(6, 10)])), thickness).toBe(`thicken(${thickness}, s).name('Thicken 1')`);
    }
  });

  it('numbers its name past the thickens the file already names', async () => {
    const result = await applyFeatureEdit(CODE + `thicken(1, wing).name('Thicken 4')\n`, createSpec({}, [surface(6, 10)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nthicken(2, s).name('Thicken 5')\n`);
  });

  it("refuses a literal zero thickness in the engine's words before anything is written", async () => {
    expect(ZERO).toBe('thicken: the thickness is zero.');
    for (const thickness of [0, '0', ' -0.0 ']) {
      const result = await applyFeatureEdit(CODE, createSpec({ thickness }, [surface(6, 10)]));
      expect(result.error, JSON.stringify(thickness)).toBe(ZERO);
      expect(result.newCode).toBe(CODE);
    }
  });

  it('refuses an edge among the surfaces, an empty row, a bad thickness, op or flag, a part no pick writes, and a scope that is no solid or beside .new()', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ surfaces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges')]),
        'malformed thicken edit spec: the surfaces row takes surfaces and faces, not an edge'],
      [createSpec({ surfaces: [] }, []), 'thicken: the surfaces row is empty — pick a surface or faces for it'],
      [createSpec({ thickness: Number.NaN }, [surface(6, 10)]), 'malformed thicken edit spec: thickness must be a number or expression'],
      [createSpec({ op: 'fuse' as never }, [surface(6, 10)]), 'malformed thicken edit spec'],
      [createSpec({ symmetric: 'yes' as never }, [surface(6, 10)]), 'malformed thicken edit spec'],
      [createSpec({ surfaces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces'), bucket(0, 'endFaces')]),
        'malformed thicken edit spec: every selector part belongs to exactly one pick'],
      [createSpec({ scope: [1] }, [surface(6, 10), surface(7, 13)]),
        'malformed thicken edit spec: a scope target is not a bound solid statement'],
      [createSpec({ op: 'new', scope: [1] }, [surface(6, 10), scoped(4, 10)]),
        'malformed thicken edit spec: a body of its own (op "new") takes no scope'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify(spec.thicken)).toBe(error);
      expect(result.newCode).toBe(CODE);
    }
  });

  it('is bound as th when a later statement takes its edge', async () => {
    const code = CODE + `thicken(2, s).name('Thicken 1')\n`;
    const result = await applyFeatureEdit(code, {
      feature: 'fillet',
      value: 0.5,
      filePath: FILE,
      producers: [{ line: 9, column: 0, featureType: 'thicken', nameHint: 'th', bind: true }],
      parts: [bucket(0, 'sideEdges', 0)],
      imports: [],
    });

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst th = thicken(2, s).name('Thicken 1')\n`);
    expect(result.newCode).toContain(`fillet(0.5, th.sideEdges(0))`);
  });
});

/**
 * {@link CODE} with thickens from line 9 on: symmetric, removing, scoped
 * and named (9); a parameter over a list (10); faces of the block kept
 * apart (11); a written `.add()` (12); a zero (13); and the forms no dialog
 * shows (14 on).
 */
const WRITTEN = src(
  `import { thicken, sketch, line, extrude, load, param } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
  `sketch('xy', () => { line([0, 30], [20, 30]) })`,
  `const s = extrude(10).surface()`,
  `const wing = load('wing.step')`,
  `const t = param('T', 2)`,
  `thicken(2, s).symmetric().remove().scope(b).name('Thicken 1')`,
  `const th = thicken(t / 2, [s, wing])`,
  `thicken(1, b.sideFaces(0)).new()`,
  `thicken(2.50, s).add()`,
  `thicken(0, wing).name('Thicken 9')`,
  `thicken(2, s, wing)`,
  `thicken(2)`,
  `thicken(2, ...surfaces)`,
  `thicken(2, s).add().new()`,
  `thicken(2, s).symmetric(true)`,
  `thicken(2, s).name('x').remove()`,
  `thicken(2, s).remove().thin(1)`,
);

/** A parsed thicken over {@link WRITTEN}, `thicken(2, s)` filled in. */
function parsedThicken(fields: Record<string, unknown>) {
  return {
    feature: 'thicken',
    op: 'add',
    thickness: 2,
    thicknessArg: '2',
    symmetric: false,
    surfacesTexts: ['s'],
    surfacesRefs: [{ line: 6, column: 10 }],
    surfacesArg: 's',
    scopeTexts: [],
    scopeRefs: [],
    ...fields,
  };
}

describe('reading a thicken back', () => {
  it('reads the thickness, the surfaces, .symmetric(), the operation and the scope, the name left out', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedThicken({ op: 'remove', symmetric: true, scopeTexts: ['b'], scopeRefs: [{ line: 4, column: 10 }] }),
      statement: 'thicken(2, s).symmetric().remove().scope(b)',
    });
  });

  it('reads a list element by element, with the statement each variable names, and an expression thickness as written', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: parsedThicken({
        thickness: 't / 2',
        thicknessArg: 't / 2',
        surfacesTexts: ['s', 'wing'],
        surfacesRefs: [{ line: 6, column: 10 }, { line: 7, column: 13 }],
        surfacesArg: '[s, wing]',
      }),
      statement: 'thicken(t / 2, [s, wing])',
    });
  });

  it('reads faces of a solid by their selector, and .new()', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: parsedThicken({
        op: 'new', thickness: 1, thicknessArg: '1', surfacesTexts: ['b.sideFaces(0)'], surfacesRefs: [null], surfacesArg: 'b.sideFaces(0)',
      }),
      statement: 'thicken(1, b.sideFaces(0)).new()',
    });
  });

  it('reads a written .add() as the default it is', async () => {
    expect(await parseFeatureStatement(WRITTEN, 12)).toMatchObject({
      ok: true,
      parsed: { op: 'add', thickness: 2.5, thicknessArg: '2.50' },
      statement: 'thicken(2.50, s).add()',
    });
  });

  it('reads back each statement the create path writes', async () => {
    const forms: [ApplyFeatureEditSpec, Record<string, unknown>][] = [
      [createSpec({}, [surface(6, 10)]), {}],
      [createSpec({ symmetric: true, op: 'new' }, [surface(6, 10)]), { symmetric: true, op: 'new' }],
      [createSpec({ op: 'remove', scope: [1] }, [surface(6, 10), scoped(4, 10)]),
        { op: 'remove', scopeTexts: ['b'], scopeRefs: [{ line: 4, column: 10 }] }],
      [createSpec({ surfaces: [whole(0), whole(1)] }, [surface(6, 10), surface(7, 13)]),
        { surfacesTexts: ['s', 'wing'], surfacesRefs: [{ line: 6, column: 10 }, { line: 7, column: 13 }], surfacesArg: '[s, wing]' }],
      [createSpec({ thickness: 1, op: 'new', surfaces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces')]),
        { op: 'new', thickness: 1, thicknessArg: '1', surfacesTexts: ['b.sideFaces()'], surfacesRefs: [null], surfacesArg: 'b.sideFaces()' }],
    ];
    for (const [spec, fields] of forms) {
      const written = await applyFeatureEdit(CODE, spec);
      expect(written.error).toBeUndefined();
      const parsed = await parseFeatureStatement(written.newCode, 9);
      expect(parsed, JSON.stringify(spec.thicken)).toMatchObject({ ok: true, parsed: parsedThicken(fields) });
    }
  });

  it('refuses a call that is not the thickness and the surfaces: a third argument, a missing one, a spread', async () => {
    for (const line of [14, 15, 16]) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({
        ok: false,
        reason: 'thicken() takes the thickness and the surfaces as its two arguments — edit it in the source',
      });
    }
  });

  it('refuses two operations, a .symmetric() given an argument, and an option behind another call', async () => {
    expect(await parseFeatureStatement(WRITTEN, 17)).toEqual({
      ok: false, reason: 'the statement chains more than one operation — edit it in the source',
    });
    expect(await parseFeatureStatement(WRITTEN, 18)).toEqual({
      ok: false, reason: 'the .symmetric() chain has arguments the dialog cannot edit',
    });
    expect(await parseFeatureStatement(WRITTEN, 19)).toEqual({
      ok: false, reason: 'a .remove() chain follows other calls the dialog cannot edit — edit the statement in the source instead',
    });
  });

  it('keeps a chain the dialog does not edit after the ones it reads, for the build to say what it makes of it', async () => {
    expect(await parseFeatureStatement(WRITTEN, 20)).toMatchObject({ ok: true, parsed: { op: 'remove' }, statement: 'thicken(2, s).remove()' });
  });
});

describe('editing a thicken', () => {
  /** {@link WRITTEN} with line `line` replaced by `text`. */
  const withLine = (line: number, text: string) => {
    const lines = WRITTEN.split('\n');
    lines[line - 1] = text;
    return lines.join('\n');
  };

  it('turns .symmetric() off and takes out that chain alone, the operation, the scope and the name kept', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(9, { symmetric: false }));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(withLine(9, `thicken(2, s).remove().scope(b).name('Thicken 1')`));
  });

  it('turns .symmetric() on, before the operation', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(11, { symmetric: true }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(withLine(11, `thicken(1, b.sideFaces(0)).symmetric().new()`));
  });

  it('changes the thickness alone, keeping the surfaces, the chains and the binding as written', async () => {
    const plain = await applyFeatureEdit(WRITTEN, editSpec(9, { thickness: 3 }));
    expect(plain.error).toBeUndefined();
    expect(plain.newCode).toBe(withLine(9, `thicken(3, s).symmetric().remove().scope(b).name('Thicken 1')`));

    const expression = await applyFeatureEdit(WRITTEN, editSpec(10, { thickness: '-t' }));
    expect(expression.error).toBeUndefined();
    expect(expression.newCode).toBe(withLine(10, `const th = thicken(-t, [s, wing])`));
  });

  it('keeps a thickness the edit leaves as the statement writes it', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(12, { op: 'remove' }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(withLine(12, `thicken(2.50, s).remove()`));
  });

  it('changes the operation: an add writes none, a body of its own drops the scope the edit empties', async () => {
    const added = await applyFeatureEdit(WRITTEN, editSpec(9, { op: 'add' }));
    expect(added.error).toBeUndefined();
    expect(added.newCode).toBe(withLine(9, `thicken(2, s).symmetric().scope(b).name('Thicken 1')`));

    const apart = await applyFeatureEdit(WRITTEN, editSpec(9, { op: 'new', scope: [] }));
    expect(apart.error).toBeUndefined();
    expect(apart.newCode).toBe(withLine(9, `thicken(2, s).symmetric().new().name('Thicken 1')`));
  });

  it('writes nothing new for an edit that leaves everything, bar a written .add(), which reads as the default', async () => {
    const same = await applyFeatureEdit(WRITTEN, editSpec(9, {}));
    expect(same.error).toBeUndefined();
    expect(same.newCode).toBe(WRITTEN);

    const add = await applyFeatureEdit(WRITTEN, editSpec(12, {}));
    expect(add.error).toBeUndefined();
    expect(add.newCode).toBe(withLine(12, `thicken(2.50, s)`));
  });

  it('adds a surface beside the one kept, takes one off, and puts faces of a solid in their place', async () => {
    const added = await applyFeatureEdit(WRITTEN, editSpec(
      9, { surfaces: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 0 }, whole(0)] } }, [surface(7, 13)],
    ));
    expect(added.error).toBeUndefined();
    expect(added.newCode).toBe(withLine(9, `thicken(2, [s, wing]).symmetric().remove().scope(b).name('Thicken 1')`));

    const removed = await applyFeatureEdit(WRITTEN, editSpec(10, { surfaces: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 1 }] } }));
    expect(removed.error).toBeUndefined();
    expect(removed.newCode).toBe(withLine(10, `const th = thicken(t / 2, wing)`));

    const faces = await applyFeatureEdit(WRITTEN, editSpec(
      10, { surfaces: { kind: 'picks', picks: [selector(0)] } }, [solid(4, 10)], [bucket(0, 'endFaces')],
    ));
    expect(faces.error).toBeUndefined();
    expect(faces.newCode).toBe(withLine(10, `const th = thicken(t / 2, b.endFaces())`));
  });

  it('replaces the scope: a kept target, a re-picked solid, or none', async () => {
    const kept = await applyFeatureEdit(WRITTEN, editSpec(9, { scope: [{ kind: 'verbatim', sourceIndex: 0 }] }));
    expect(kept.newCode).toBe(WRITTEN);

    const repicked = await applyFeatureEdit(WRITTEN, editSpec(10, { op: 'remove', scope: [{ kind: 'feature', producer: 0 }] }, [scoped(4, 10)]));
    expect(repicked.error).toBeUndefined();
    expect(repicked.newCode).toBe(withLine(10, `const th = thicken(t / 2, [s, wing]).remove().scope(b)`));

    const dropped = await applyFeatureEdit(WRITTEN, editSpec(9, { scope: [] }));
    expect(dropped.error).toBeUndefined();
    expect(dropped.newCode).toBe(withLine(9, `thicken(2, s).symmetric().remove().name('Thicken 1')`));
  });

  it("refuses a zero thickness, new or kept, in the engine's words", async () => {
    const added = await applyFeatureEdit(WRITTEN, editSpec(9, { thickness: 0 }));
    expect(added.error).toBe(ZERO);
    expect(added.newCode).toBe(WRITTEN);

    const kept = await applyFeatureEdit(WRITTEN, editSpec(13, { symmetric: true }));
    expect(kept.error).toBe(ZERO);

    const fixed = await applyFeatureEdit(WRITTEN, editSpec(13, { thickness: 1 }));
    expect(fixed.error).toBeUndefined();
    expect(fixed.newCode).toBe(withLine(13, `thicken(1, wing).name('Thicken 9')`));
  });

  it('refuses an edge among the surfaces, an emptied row, a bad operation, a stale scope target and a statement the dialog cannot show', async () => {
    const edge = await applyFeatureEdit(WRITTEN, editSpec(9, { surfaces: { kind: 'picks', picks: [selector(0)] } }, [solid(4, 10)], [bucket(0, 'endEdges')]));
    expect(edge.error).toBe('malformed thicken edit spec: the surfaces row takes surfaces and faces, not an edge');

    const empty = await applyFeatureEdit(WRITTEN, editSpec(9, { surfaces: { kind: 'picks', picks: [] } }));
    expect(empty.error).toBe('thicken: the surfaces row is empty — pick a surface or faces for it');

    const op = await applyFeatureEdit(WRITTEN, editSpec(9, { op: 'cut' as never }));
    expect(op.error).toBe('malformed thicken edit spec: bad operation or symmetric flag');

    const stale = await applyFeatureEdit(WRITTEN, editSpec(9, { scope: [{ kind: 'verbatim', sourceIndex: 3 }] }));
    expect(stale.error).toBe('malformed thicken edit spec: a kept scope target no longer matches the statement');

    const shown = await applyFeatureEdit(WRITTEN, editSpec(14, { thickness: 3 }));
    expect(shown.error).toBe('thicken() takes the thickness and the surfaces as its two arguments — edit it in the source');
    for (const result of [edge, empty, op, stale, shown]) {
      expect(result.newCode).toBe(WRITTEN);
    }
  });
});

describe('the kind, name and binding of a thicken', () => {
  it('is the thicken dialog kind, named Thicken n', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 9)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('thicken');
    expect(displayTypeOf('thicken', 'thicken')).toBe('Thicken');
    expect(FeatureNames.chainFor(tree, 'thicken', undefined, 'thicken')).toBe(`.name('Thicken 10')`);
  });

  it('binds as a solid producer, a repeat, move or scope target, and a surface where the scene says it holds one', async () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('thicken', 'thicken')).toBe(true);
    expect(callees.produces('feature', 'thicken')).toBe(true);
    // A helix producer never binds a thicken: it has none of its accessors.
    expect(callees.produces('helix', 'thicken')).toBe(false);
    expect(callees.produces('wire', 'thicken')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * The fake engine host: a pick on the block's faces synthesizes as
 * `b.sideFaces(<index>)`, one part per pick.
 */
const fakeServer = routes.fakeHost(picks => ({
  producers: [{ line: 4, column: 10, featureType: 'extrude', nameHint: 'e', bind: true }],
  parts: picks.map(pick => ({ producer: 0, accessor: 'sideFaces', indices: [pick.sub.index], filterArgs: null })),
}));

const serve = (host: unknown) => routes.serve(host);

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const facePick = (index: number) => ({ kind: 'face', shapeId: 'b1', index });
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

/** A create request over {@link CODE}: the wall `s` thickened by 2. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'thicken',
  op: 'add',
  thickness: 2,
  surfaces: [statement(6, 10)],
  ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a surface picked whole without synthesis, bound under its name', async () => {
    const base = await serve(fakeServer);

    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'thicken(2, s)' } });
    expect(routes.relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'thicken',
      thicken: { op: 'add', thickness: 2, symmetric: false, surfaces: [{ kind: 'producer', producer: 0 }] },
      producers: [{ line: 6, column: 10, featureType: 'surface', nameHint: 's', bind: true }],
      parts: [],
    });
    expect(routes.relayed[0].spec.thicken.scope).toBeUndefined();
    expect(routes.synthesized).toEqual([]);
    expect(await routes.written(base, CODE)).toContain(`\nthicken(2, s).name('Thicken 1')\n`);
  });

  it('writes .symmetric().new(), .remove().scope(b) and two surfaces as a list', async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request({ symmetric: true, op: 'new' }))).toBe('thicken(2, s).symmetric().new()');
    expect(await routes.previewed(base, request({ op: 'remove', scope: [at(4, 10)] }))).toBe('thicken(2, s).remove().scope(b)');
    expect(await routes.previewed(base, request({ surfaces: [statement(6, 10), statement(7, 13)] }))).toBe('thicken(2, [s, wing])');

    expect((await post(`${base}/apply-feature`, request({ op: 'remove', scope: [at(4, 10)] }))).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      thicken: { op: 'remove', scope: [1] },
      producers: [surface(6, 10), scoped(4, 10)],
    });
    expect(await routes.written(base, CODE)).toContain(`\nthicken(2, s).remove().scope(b).name('Thicken 1')\n`);
  });

  it('synthesizes picked faces of a solid together under the thicken kind, and folds a scope on the same solid into its producer', async () => {
    const base = await serve(fakeServer);
    const body = request({ thickness: 1, surfaces: [facePick(0), facePick(2)], scope: [at(4, 10)] });

    expect(await routes.previewed(base, body)).toBe('thicken(1, [b.sideFaces(0), b.sideFaces(2)]).scope(b)');
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['thicken', [{ shapeId: 'b1', sub: { type: 'face', index: 0 } }, { shapeId: 'b1', sub: { type: 'face', index: 2 } }]],
    ]);

    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      thicken: { surfaces: [{ kind: 'selector', part: 0 }, { kind: 'selector', part: 1 }], scope: [0] },
    });
    expect(routes.relayed[0].spec.producers).toHaveLength(1);
  });

  it('writes a parameter thickness, and a variable the expression field declares', async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request({ thickness: '-t' }))).toBe('thicken(-t, s)');

    expect((await post(`${base}/apply-feature`, request({ thickness: 'wall', newVariables: [{ name: 'wall', initializer: '3' }] }))).status).toBe(200);
    expect(await routes.written(base, CODE)).toContain(`\nconst wall = 3\nthicken(wall, s).name('Thicken 1')\n`);
  });

  it("refuses a zero thickness in the engine's words, and malformed fields, before anything is synthesized", async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ thickness: 0 }), ZERO],
      [request({ thickness: '0' }), ZERO],
      [request({ thickness: undefined }), 'thickness must be a number or expression'],
      [request({ thickness: 'a, b' }), 'thickness must be a number or expression'],
      [request({ op: 'cut' }), 'op must be "add", "remove" or "new"'],
      [request({ symmetric: 'yes' }), 'symmetric must be a boolean'],
      [request({ surfaces: [] }), /^surfaces must be a non-empty list of picks/],
      [request({ surfaces: undefined }), /^surfaces must be a non-empty list of picks/],
      [request({ surfaces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] }), 'surfaces takes surfaces and faces, not an edge'],
      [request({ op: 'new', scope: [at(4, 10)] }), 'a separate body (op "new") takes no scope — the scope narrows the boolean operation'],
      [request({ scope: 'b' }), 'scope must be 0-16 solid statements'],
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
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  it('refuses surfaces and a scope from another file than the statement', async () => {
    const base = await serve(fakeServer);
    const elsewhere = { kind: 'statement', filePath: '/ws/other.fluid.js', line: 3, column: 0 };
    expect(await post(`${base}/apply-feature`, request({ surfaces: [statement(6, 10), elsewhere] })))
      .toEqual({ status: 422, body: { success: false, reason: 'the surfaces come from different files' } });
    expect(await post(`${base}/apply-feature`, request({ scope: [{ filePath: '/ws/other.fluid.js', line: 4, column: 10 }] })))
      .toEqual({ status: 422, body: { success: false, reason: 'a scope solid comes from a different file than the feature inputs' } });
    expect(routes.relayed).toEqual([]);
  });

  describe('an edit', () => {
    const edit = (line: number, fields: Record<string, unknown> = {}) => ({
      feature: 'thicken',
      edit: at(line, 0),
      ...fields,
    });

    beforeEach(() => {
      routes.reset(WRITTEN);
    });

    it('turns Symmetric off alone without a boundary, leaving the rest as written', async () => {
      const base = await serve(fakeServer);
      const body = edit(9, { expectedStatement: 'thicken(2, s).symmetric().remove().scope(b)', symmetric: false });

      const preview = await post(`${base}/apply-feature`, { ...body, preview: true });
      expect(preview).toEqual({ status: 200, body: { success: true, preview: 'thicken(2, s).remove().scope(b)' } });

      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.thicken).toEqual({ symmetric: false });
      expect(await routes.written(base, WRITTEN)).toBe(WRITTEN.replace(
        `thicken(2, s).symmetric().remove().scope(b).name('Thicken 1')`,
        `thicken(2, s).remove().scope(b).name('Thicken 1')`,
      ));
    });

    it('changes the thickness and the operation, and drops the scope the dialog empties', async () => {
      const base = await serve(fakeServer);
      const body = edit(9, { thickness: 3, op: 'new', symmetric: true, scope: [] });
      expect(await routes.previewed(base, body)).toBe('thicken(3, s).symmetric().new()');

      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.thicken).toEqual({ thickness: 3, op: 'new', symmetric: true, scope: [] });
    });

    it('adds a surface by its statement beside the one kept, and a scope solid', async () => {
      const base = await serve(fakeServer);
      const body = edit(11, {
        op: 'add',
        surfaces: [{ kind: 'verbatim', sourceIndex: 0 }, statement(7, 13)],
        scope: [{ kind: 'feature', filePath: FILE, line: 4, column: 10 }],
      });
      expect(await routes.previewed(base, body)).toBe('thicken(1, [b.sideFaces(0), wing]).scope(b)');

      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      // The scope's solid is folded first, as every scoped edit's is.
      expect(routes.relayed[0].spec.edit.thicken).toEqual({
        op: 'add',
        surfaces: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'producer', producer: 1 }] },
        scope: [{ kind: 'feature', producer: 0 }],
      });
      expect(await routes.written(base, WRITTEN)).toContain(`\nthicken(1, [b.sideFaces(0), wing]).scope(b)\n`);
    });

    it('re-picks faces against the scene before the statement, which asks a boundary', async () => {
      const base = await serve(fakeServer);
      const unbounded = await post(`${base}/apply-feature`, edit(9, { surfaces: [facePick(3)] }));
      expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });

      const before = { index: 4, type: 'thicken', line: 9, column: 0 };
      expect(await routes.previewed(base, edit(9, { surfaces: [facePick(3)], before })))
        .toBe('thicken(2, b.sideFaces(3)).symmetric().remove().scope(b)');
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['thicken', before]]);
    });

    it("refuses a zero thickness, new in the request's words or kept in the statement's, a bad field, and a statement the dialog cannot show", async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(9, { thickness: 0 }))).toEqual({ status: 400, body: { error: ZERO } });
      expect(await post(`${base}/apply-feature`, edit(13, { symmetric: true })))
        .toEqual({ status: 422, body: { success: false, reason: ZERO } });
      expect(await post(`${base}/apply-feature`, edit(9, { op: 'cut' })))
        .toEqual({ status: 400, body: { error: 'op must be "add", "remove" or "new"' } });
      expect(await post(`${base}/apply-feature`, edit(9, { symmetric: 1 })))
        .toEqual({ status: 400, body: { error: 'symmetric must be a boolean' } });
      expect(await post(`${base}/apply-feature`, edit(9, { surfaces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] })))
        .toEqual({ status: 400, body: { error: 'surfaces takes surfaces and faces, not an edge' } });
      expect(await post(`${base}/apply-feature`, edit(9, { scope: [{ kind: 'feature' }] })))
        .toEqual({ status: 400, body: { error: 'each re-picked scope target must be the {filePath, line} of a solid statement' } });

      const reason = 'thicken() takes the thickness and the surfaces as its two arguments — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(14, { thickness: 3 }))).toEqual({ status: 422, body: { success: false, reason } });
      expect(await post(`${base}/feature/parse`, { line: 14, filePath: FILE })).toEqual({ status: 422, body: { error: reason } });
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('the preview', () => {
    it('hands the engine the surfaces in pick order, the thickness resolved, the flag and the operation', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, {
        feature: 'thicken',
        op: 'remove',
        thickness: '1 + 2',
        symmetric: true,
        surfaces: [statement(6, 10), facePick(2)],
      });
      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'thicken',
        op: 'remove',
        thickness: 3,
        symmetric: true,
        surfaces: [{ kind: 'statement', filePath: FILE, line: 6 }, { kind: 'face', shapeId: 'b1', index: 2 }],
      });

      await post(`${base}/feature-ghost`, { feature: 'thicken', op: 'new', thickness: -2, surfaces: [statement(6, 10)] });
      expect(routes.received).toEqual({
        feature: 'thicken', op: 'new', thickness: -2, symmetric: false, surfaces: [{ kind: 'statement', filePath: FILE, line: 6 }],
      });
    });

    it("names an edit's own statement, so the engine reads the surface it consumed as it was", async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, {
        feature: 'thicken', op: 'add', thickness: 2, surfaces: [statement(6, 10)], exclude: { filePath: FILE, line: 9 },
      });
      expect(routes.received).toMatchObject({ exclude: { filePath: FILE, line: 9 } });
    });

    it('leaves a zero thickness to the engine, which says why', async () => {
      const base = await serve(fakeServer);
      expect((await post(`${base}/feature-ghost`, { feature: 'thicken', op: 'add', thickness: 0, surfaces: [statement(6, 10)] })).status).toBe(200);
      expect(routes.received).toMatchObject({ thickness: 0 });
    });

    it('refuses a preview with no thickness, an empty or edge pick, an unknown operation or a malformed exclude', async () => {
      const base = await serve(fakeServer);
      const ghost = (fields: Record<string, unknown>) => ({
        feature: 'thicken', op: 'add', thickness: 2, surfaces: [statement(6, 10)], ...fields,
      });
      for (const [body, reason] of [
        [ghost({ thickness: undefined }), 'Invalid thickness'],
        [ghost({ thickness: true }), 'Invalid dimension'],
        [ghost({ surfaces: [] }), 'Invalid thicken surfaces'],
        [ghost({ surfaces: undefined }), 'Invalid thicken surfaces'],
        [ghost({ surfaces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] }), 'Invalid thicken surfaces'],
        [ghost({ op: undefined }), 'Invalid op'],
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

/** The volume of the shapes, to six decimals. */
const volumeOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).volumeMm3, 0));

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 10 block `b` (line 4), a
   * 20 × 10 wall surface `s` standing along y = 30 (line 6), and a 30 × 20
   * wall surface `cutter` across the block at x = 10 (line 8).
   */
  const STAGED = [
    `import { sketch, line, extrude } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const b = extrude(10)`,
    `sketch('xy', () => { line([0, 30], [20, 30]) })`,
    `const s = extrude(10).surface()`,
    `sketch('xy', () => { line([10, -5], [10, 25]) })`,
    `const cutter = extrude(20).surface()`,
  ];

  /** The statement {@link stage} writes on line 9 when asked, as the code holds it. */
  const APPLIED = `thicken(2, s).name('Thicken 1')`;

  /** Builds {@link STAGED} — with `applied`, the thicken of the wall on line 9 too. */
  function stage(applied = false) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const b = located(extrude(10), 4, 10);
    located(sketch('xy', () => {
      line([0, 30], [20, 30]);
    }), 5, 0);
    const s = located((extrude(10) as any).surface(), 6, 10);
    located(sketch('xy', () => {
      line([10, -5], [10, 25]);
    }), 7, 0);
    located((extrude(20) as any).surface(), 8, 15);
    const th = applied ? located(thicken(2, s) as unknown as SceneObject, 9, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const body = (b as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    const code = applied
      ? src(STAGED[0].replace('{ sketch', '{ thicken, sketch'), ...STAGED.slice(1), APPLIED)
      : src(...STAGED);
    return { scene, code, body, th, front: faceAt(body, 'y', 0) };
  }

  /** The index among the body's faces of the flat one whose centre lies at `value` along `axis`. */
  function faceAt(body: Shape, axis: 'x' | 'y' | 'z', value: number): number {
    return Explorer.findFacesWrapped(body).findIndex(face => Math.abs(ShapeMeasure.centerOfMass(face)[axis] - value) < 1e-6);
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** What `code` builds: every object checked to build without an error, the thickens, and every solid left standing. */
  function built(code: string): { thickens: Thicken[]; solids: Shape[] } {
    const scene = runFluid(code);
    const objects = scene.getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const shown = new Set(objects);
    return {
      thickens: objects.filter((obj): obj is Thicken => obj instanceof Thicken),
      solids: objects.flatMap(obj => obj.getShapes(undefined, undefined, shown)).filter(shape => shape.isSolid()),
    };
  }

  /** Creates through the routes and writes the code: the statement written, previewed first, and the new code. */
  async function create(base: string, code: string, body: Record<string, unknown>): Promise<{ text: string; newCode: string }> {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`\n${text}.name('Thicken 1')\n`);
    return { text, newCode };
  }

  it('thickens the wall picked whole into a 20 × 2 × 10 slab along its normal, the surface used up', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request());
    expect(text).toBe('thicken(2, s)');
    const { thickens, solids } = built(newCode);
    expect(thickens).toHaveLength(1);
    expect(thickens[0].getName()).toBe('Thicken 1');
    const slab = thickens[0].getShapes();
    expect(slab).toHaveLength(1);
    expect(volumeOf(slab)).toBe(400);
    expect([reach(slab, 'X'), reach(slab, 'Y'), reach(slab, 'Z')]).toEqual([[0, 20], [30, 32], [0, 10]]);
    // The block and the slab, nothing of the surface.
    expect(volumeOf(solids)).toBe(8000 + 400);
  });

  it('thickens half to each side as a body of its own with .symmetric().new()', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ thickness: 3, symmetric: true, op: 'new' }));
    expect(text).toBe('thicken(3, s).symmetric().new()');
    const slab = built(newCode).thickens[0].getShapes();
    expect(reach(slab, 'Y')).toEqual([28.5, 31.5]);
    expect(volumeOf(slab)).toBe(600);
  });

  it('cuts a slot the shape of the surface out of the scoped block with .remove().scope(b)', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ op: 'remove', surfaces: [statement(8, 15)], scope: [at(4, 10)] }));
    expect(text).toBe('thicken(2, cutter).remove().scope(b)');
    expect(volumeOf(built(newCode).solids)).toBe(8000 - 2 * 20 * 10);
  });

  it('thickens two surfaces as a list, one solid each', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ op: 'new', surfaces: [statement(6, 10), statement(8, 15)] }));
    expect(text).toBe('thicken(2, [s, cutter]).new()');
    const shapes = built(newCode).thickens[0].getShapes();
    expect(shapes).toHaveLength(2);
    expect(volumeOf(shapes)).toBe(400 + 2 * 30 * 20);
  });

  it('thickens a picked face of the block outward as a body of its own, the block left as it is', async () => {
    const { scene, code, body, front } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ thickness: 1, op: 'new', surfaces: [{ kind: 'face', shapeId: body.id, index: front }] }));
    expect(text).toBe(`thicken(1, b.sideFaces(face().onPlane('xz'))).new()`);
    expect(newCode).toContain(`import { face } from 'fluidcad/filters'`);
    const { thickens, solids } = built(newCode);
    const skin = thickens[0].getShapes();
    expect(volumeOf(skin)).toBe(400);
    expect([reach(skin, 'X'), reach(skin, 'Y'), reach(skin, 'Z')]).toEqual([[0, 40], [-1, 0], [0, 10]]);
    expect(volumeOf(solids)).toBe(8000 + 400);
  });

  it('reads an applied thicken back with its sources, then edits it: the thickness and Symmetric on, the surface as written', async () => {
    const { scene, code, th } = stage(true);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(th!), type: 'thicken', line: 9, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 9, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedThicken({}),
      statement: 'thicken(2, s)',
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources).toEqual({
      status: 200,
      body: { ok: true, feature: 'thicken', surfaces: [{ kind: 'sketch', filePath: FILE, line: 6, column: 10 }], scope: [] },
    });

    const edit = {
      feature: 'thicken',
      edit: at(9, 0),
      expectedStatement: 'thicken(2, s)',
      thickness: 3,
      symmetric: true,
    };
    expect(await routes.previewed(base, edit)).toBe('thicken(3, s).symmetric()');
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(APPLIED, `thicken(3, s).symmetric().name('Thicken 1')`));
    const slab = built(newCode).thickens[0].getShapes();
    expect(reach(slab, 'Y')).toEqual([28.5, 31.5]);
  });

  describe('the preview', () => {
    const ghost = (fields: Record<string, unknown>) => ({ feature: 'thicken', op: 'add', thickness: 2, surfaces: [statement(6, 10)], ...fields });
    const kinds = (body: { solids: { kind: string }[] }) => body.solids.map(solid => solid.kind);

    it('draws the solid as added material, removed material for a remove, and a new body as added', async () => {
      const { scene, code, body, front } = stage();
      const base = await serve(engineHost(scene, code));

      const added = await post(`${base}/feature-ghost`, ghost({}));
      expect(added.status, JSON.stringify(added.body)).toBe(200);
      expect(kinds(added.body)).toEqual(['add']);

      const removed = await post(`${base}/feature-ghost`, ghost({ op: 'remove', surfaces: [statement(8, 15)] }));
      expect(kinds(removed.body)).toEqual(['remove']);

      const faces = await post(`${base}/feature-ghost`, ghost({ op: 'new', thickness: 1, surfaces: [{ kind: 'face', shapeId: body.id, index: front }] }));
      expect(faces.status, JSON.stringify(faces.body)).toBe(200);
      expect(kinds(faces.body)).toEqual(['add']);
    });

    it("reads the surface an applied thicken consumed as it was, given the edited statement's own call site", async () => {
      const { scene, code } = stage(true);
      const base = await serve(engineHost(scene, code));

      const excluded = await post(`${base}/feature-ghost`, ghost({ thickness: 3, exclude: { filePath: FILE, line: 9 } }));
      expect(excluded.status, JSON.stringify(excluded.body)).toBe(200);
      expect(kinds(excluded.body)).toEqual(['add']);

      // Without it, the variable reaches the solid the surface became.
      const consumed = await post(`${base}/feature-ghost`, ghost({ thickness: 3 }));
      expect(consumed).toEqual({
        status: 422,
        body: { success: false, surface: true, reason: 'thicken: a whole solid has no open rim to thicken from.' },
      });
    });

    it("says the engine's refusal of a zero thickness and of a whole solid, and draws nothing for a pick the scene no longer holds", async () => {
      const { scene, code } = stage();
      const base = await serve(engineHost(scene, code));

      expect(await post(`${base}/feature-ghost`, ghost({ thickness: 0 })))
        .toEqual({ status: 422, body: { success: false, surface: true, reason: ZERO } });
      expect(await post(`${base}/feature-ghost`, ghost({ surfaces: [statement(4, 10)] })))
        .toEqual({ status: 422, body: { success: false, surface: true, reason: 'thicken: a whole solid has no open rim to thicken from.' } });

      const stale = await post(`${base}/feature-ghost`, ghost({ surfaces: [{ kind: 'face', shapeId: 'gone', index: 0 }] }));
      expect(stale).toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });
  });
});
