import { describe, it, expect } from 'vitest';
import { DrawingEdit, NewDrawing, type DrawingEditSpec } from '../src/drawing-edit/index.ts';
import { applyFeatureEdit } from '../src/apply-feature-edit/index.ts';
import { setFeatureName } from '../src/code-editor/index.ts';

// What the mouse writes into a `*.drawing.js` file, as text in and text
// out: each edit against the plan's sample, then against the ways a
// statement can be written — no call yet, a call already there, the chain
// in another order, a comment on the line, a chain over several lines, a
// view bound to a variable or left bare, a file with two sheets.

const SAMPLE = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { bracket } from './bracket.part.js';`,
  ``,
  `export const bracketDrawing = drawing('Bracket', () => {`,
  `  sheet('A3', { standard: 'iso' });            // landscape, first angle`,
  `  const front = view(bracket, 'front').at(120, 170).scale(1, 1);`,
  `  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`,
  `  const side = projectedView(front, 'right');`,
  `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
  `});`,
  ``,
].join('\n');

const TWO_SHEETS = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { bracket } from './bracket.part.js';`,
  ``,
  `export const d = drawing('Bracket', () => {`,
  `  sheet('A3').name('Overview');`,
  `  const front = view(bracket, 'front').at(120, 170);`,
  `  projectedView(front, 'right');`,
  ``,
  `  sheet('A4', { orientation: 'portrait' }).name('Detail');`,
  `  view(bracket, 'top').at(100, 200).scale(2, 1);`,
  `});`,
  ``,
].join('\n');

/** A drawing whose body is `lines`, each indented, under the sample's imports. */
function drawingOf(...lines: string[]): string {
  return [
    `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
    `import { bracket } from './bracket.part.js';`,
    ``,
    `export const d = drawing('D', () => {`,
    ...lines.map((line) => (line === '' ? '' : `  ${line}`)),
    `});`,
    ``,
  ].join('\n');
}

/** The 1-based line of the first line of `code` holding `text`. */
function lineOf(code: string, text: string): number {
  const index = code.split('\n').findIndex((line) => line.includes(text));
  if (index < 0) {
    throw new Error(`no line holds ${text}`);
  }
  return index + 1;
}

async function edit(code: string, spec: DrawingEditSpec) {
  const result = await DrawingEdit.apply(code, spec);
  expect(result.error).toBeUndefined();
  return result;
}

/** The line `text` is on after the edit: the whole line. */
async function lineAfter(code: string, spec: DrawingEditSpec, text: string): Promise<string> {
  const { newCode } = await edit(code, spec);
  return newCode.split('\n')[lineOf(newCode, text) - 1];
}

/** The lines the edit changed, added or took away: `+` and `-`. */
async function diff(code: string, spec: DrawingEditSpec): Promise<string[]> {
  const { newCode } = await edit(code, spec);
  const before = code.split('\n');
  const after = newCode.split('\n');
  return [
    ...before.filter((line) => !after.includes(line)).map((line) => `- ${line.trim()}`),
    ...after.filter((line) => !before.includes(line)).map((line) => `+ ${line.trim()}`),
  ];
}

async function refusal(code: string, spec: DrawingEditSpec): Promise<string> {
  const result = await DrawingEdit.apply(code, spec);
  expect(result.newCode).toBe(code);
  expect(result.error).toBeDefined();
  return result.error!;
}

describe('move a view — .at(x, y)', () => {
  it('replaces the arguments of a call that is there and leaves the rest of the chain', async () => {
    expect(await diff(SAMPLE, { op: 'move-view', line: 6, at: [100, 150.5] })).toEqual([
      `- const front = view(bracket, 'front').at(120, 170).scale(1, 1);`,
      `+ const front = view(bracket, 'front').at(100, 150.5).scale(1, 1);`,
    ]);
  });

  it('adds the call when there is none, before a comment on the line', async () => {
    expect(await diff(SAMPLE, { op: 'move-view', line: 7, at: [120, 60] })).toEqual([
      `- const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`,
      `+ const top = projectedView(front, 'below').at(120, 60);   // aligned with its parent, inherits scale`,
    ]);
  });

  it('rounds to tenths of a millimetre, without trailing zeros or a negative zero', async () => {
    const line = await lineAfter(SAMPLE, { op: 'move-view', line: 9, at: [330.04, -0.04] }, `(bracket, 'iso')`);
    expect(line).toBe(`  view(bracket, 'iso').at(330, 0).scale(1, 2).hiddenLines(false);`);
    expect(await lineAfter(SAMPLE, { op: 'move-view', line: 9, at: [12.349, 7.25] }, `(bracket, 'iso')`)).toContain('.at(12.3, 7.3)');
    expect(DrawingEdit.coordinate(1e-9)).toBe('0');
    expect(DrawingEdit.coordinate(-12.96)).toBe('-13');
  });

  it('finds the call wherever it is in the chain, and replaces arguments that are no literals', async () => {
    const code = drawingOf(`sheet('A3');`, `view(bracket, 'front').scale(1, 2).at(x0, y0 + 5).name('Front');`);
    expect(await lineAfter(code, { op: 'move-view', line: 6, at: [10, 20] }, `'front'`))
      .toBe(`  view(bracket, 'front').scale(1, 2).at(10, 20).name('Front');`);
  });

  it('keeps one call of a chain that has two: the last, which is the one in force', async () => {
    const code = drawingOf(`sheet('A3');`, `view(bracket, 'front').at(1, 2).scale(1, 2).at(3, 4);`);
    expect(await lineAfter(code, { op: 'move-view', line: 6, at: [10, 20] }, `'front'`))
      .toBe(`  view(bracket, 'front').scale(1, 2).at(10, 20);`);
  });

  it('edits a chain written over several lines in place, and appends to it on a line of its own', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front')`,
      `  .at(120, 170) // where the origin lands`,
      `  .scale(1, 2);`,
      `const side = projectedView(front, 'right')`,
      `  .hiddenLines(false);`,
    );
    const moved = await edit(code, { op: 'move-view', line: 6, at: [90, 80] });
    expect(moved.line).toBe(6);
    expect(moved.newCode).toBe(code.replace('.at(120, 170)', '.at(90, 80)'));
    const placed = await edit(code, { op: 'move-view', line: 9, at: [200, 170] });
    expect(placed.newCode).toBe(code.replace(`  .hiddenLines(false);`, `  .hiddenLines(false)\n    .at(200, 170);`));
  });

  it('is the same text when the view is already there', async () => {
    const { newCode } = await edit(SAMPLE, { op: 'move-view', line: 6, at: [120, 170] });
    expect(newCode).toBe(SAMPLE);
  });

  it('moves a view of the second sheet, and a bare one', async () => {
    expect(await diff(TWO_SHEETS, { op: 'move-view', line: 10, at: [50, 60] })).toEqual([
      `- view(bracket, 'top').at(100, 200).scale(2, 1);`,
      `+ view(bracket, 'top').at(50, 60).scale(2, 1);`,
    ]);
    expect(await diff(TWO_SHEETS, { op: 'move-view', line: 7, at: [260, 170] })).toEqual([
      `- projectedView(front, 'right');`,
      `+ projectedView(front, 'right').at(260, 170);`,
    ]);
  });

  it('refuses a line that is no view, and a place that is no two numbers', async () => {
    expect(await refusal(SAMPLE, { op: 'move-view', line: 5, at: [1, 2] })).toContain('line 5 is not a view() or projectedView() statement');
    expect(await refusal(SAMPLE, { op: 'move-view', line: 40, at: [1, 2] })).toContain('is not a view()');
    expect(await refusal(SAMPLE, { op: 'move-view', line: 6, at: [1, Number.NaN] })).toContain('two finite numbers');
  });
});

describe('break and restore the alignment of a projected view', () => {
  it('frees the view where it is: .aligned(false) and the place it has', async () => {
    expect(await diff(SAMPLE, { op: 'align-view', line: 8, aligned: false, at: [214.26, 170] })).toEqual([
      `- const side = projectedView(front, 'right');`,
      `+ const side = projectedView(front, 'right').aligned(false).at(214.3, 170);`,
    ]);
  });

  it('rewrites a place already written, wherever it is in the chain', async () => {
    const code = drawingOf(`sheet('A3');`, `const f = view(bracket, 'front');`, `projectedView(f, 'below').at(0, 60).name('Top'); // under`);
    expect(await lineAfter(code, { op: 'align-view', line: 7, aligned: false, at: [120, 60] }, `'below'`))
      .toBe(`  projectedView(f, 'below').at(120, 60).name('Top').aligned(false); // under`);
  });

  it('keeps the place a statement has when none is given, and refuses when there is none at all', async () => {
    const code = drawingOf(`sheet('A3');`, `const f = view(bracket, 'front');`, `projectedView(f, 'below').at(120, 60);`);
    expect(await lineAfter(code, { op: 'align-view', line: 7, aligned: false }, `'below'`)).toBe(`  projectedView(f, 'below').at(120, 60).aligned(false);`);
    expect(await refusal(SAMPLE, { op: 'align-view', line: 8, aligned: false })).toContain('needs where it is now');
  });

  it('restores it: the call goes, whatever it said, and a place written is rewritten to where the view lands', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const f = view(bracket, 'front').at(120, 170);`,
      `projectedView(f, 'right').aligned(false).at(300, 60);`,
      `projectedView(f, 'below').aligned(false);`,
      `projectedView(f, 'left')`,
      `  .aligned(false)`,
      `  .at(20, 40);`,
    );
    expect(await lineAfter(code, { op: 'align-view', line: 7, aligned: true, at: [300, 170] }, `'right'`)).toBe(`  projectedView(f, 'right').at(300, 170);`);
    expect(await lineAfter(code, { op: 'align-view', line: 7, aligned: true }, `'right'`)).toBe(`  projectedView(f, 'right').at(300, 60);`);
    // No place written: none is added.
    expect(await lineAfter(code, { op: 'align-view', line: 8, aligned: true, at: [120, 60] }, `'below'`)).toBe(`  projectedView(f, 'below');`);
    const multi = await edit(code, { op: 'align-view', line: 9, aligned: true });
    expect(multi.newCode).toBe(code.replace(`\n    .aligned(false)`, ''));
  });

  it('is the same text when the view is already as asked', async () => {
    expect((await edit(SAMPLE, { op: 'align-view', line: 8, aligned: true })).newCode).toBe(SAMPLE);
    const freed = (await edit(SAMPLE, { op: 'align-view', line: 8, aligned: false, at: [214, 170] })).newCode;
    expect((await edit(freed, { op: 'align-view', line: 8, aligned: false, at: [214, 170] })).newCode).toBe(freed);
  });

  it('refuses a view(), which is lined up with nothing', async () => {
    expect(await refusal(SAMPLE, { op: 'align-view', line: 6, aligned: false, at: [1, 2] })).toContain('only a projected view, a section view and an auxiliary view are lined up');
  });
});

describe('view properties', () => {
  it('writes a value, replaces one, and takes the call off for the default of a view()', async () => {
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 9, set: { scale: [2, 1], hiddenLines: true, tangentEdges: 'phantom' } }, `(bracket, 'iso')`))
      .toBe(`  view(bracket, 'iso').at(330, 230).scale(2, 1).tangentEdges('phantom');`);
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 9, set: { scale: [1, 1], hiddenLines: false, tangentEdges: 'solid' } }, `(bracket, 'iso')`))
      .toBe(`  view(bracket, 'iso').at(330, 230).hiddenLines(false);`);
    // 1:1 written on the front view is the default: the call goes.
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 6, set: { scale: [1, 1] } }, `'front'`))
      .toBe(`  const front = view(bracket, 'front').at(120, 170);`);
  });

  it('clears a call with null, and leaves alone what is not named', async () => {
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 9, set: { scale: null } }, `(bracket, 'iso')`))
      .toBe(`  view(bracket, 'iso').at(330, 230).hiddenLines(false);`);
    expect((await edit(SAMPLE, { op: 'view-properties', line: 9, set: {} })).newCode).toBe(SAMPLE);
    expect((await edit(SAMPLE, { op: 'view-properties', line: 9, set: { scale: [1, 2], hiddenLines: false } })).newCode).toBe(SAMPLE);
  });

  it('sets the turn and the configuration of a view(), and drops them at zero and Default', async () => {
    const turned = (await edit(SAMPLE, { op: 'view-properties', line: 6, set: { rotate: 90, configuration: 'Long' } })).newCode;
    expect(turned.split('\n')[5]).toBe(`  const front = view(bracket, 'front').at(120, 170).scale(1, 1).rotate(90).configuration('Long');`);
    expect((await edit(turned, { op: 'view-properties', line: 6, set: { rotate: 360, configuration: 'Default' } })).newCode).toBe(SAMPLE);
    expect((await edit(turned, { op: 'view-properties', line: 6, set: { rotate: null, configuration: null } })).newCode).toBe(SAMPLE);
    expect(await lineAfter(turned, { op: 'view-properties', line: 6, set: { rotate: -22.5, configuration: "O'Neil" } }, `'front'`))
      .toContain(`.rotate(-22.5).configuration('O\\'Neil')`);
  });

  it('changes the orientation of a view(): a name, a direction, and one never written', async () => {
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 6, set: { orientation: 'top' } }, `const front`))
      .toBe(`  const front = view(bracket, 'top').at(120, 170).scale(1, 1);`);
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 9, set: { orientation: { direction: [-1, 2, -1], up: [0, 0, 1] } } }, `.at(330`))
      .toBe(`  view(bracket, { direction: [-1, 2, -1], up: [0, 0, 1] }).at(330, 230).scale(1, 2).hiddenLines(false);`);
    const bare = drawingOf(`sheet('A3');`, `view(bracket).at(1, 2);`);
    expect(await lineAfter(bare, { op: 'view-properties', line: 6, set: { orientation: 'xz' } }, `view(bracket`)).toBe(`  view(bracket, 'xz').at(1, 2);`);
    // The default orientation stays written: a view says where it looks from.
    expect(await lineAfter(bare, { op: 'view-properties', line: 6, set: { orientation: 'front' } }, `view(bracket`)).toBe(`  view(bracket, 'front').at(1, 2);`);
  });

  it('changes the side of a projected view', async () => {
    expect(await lineAfter(SAMPLE, { op: 'view-properties', line: 7, set: { side: 'above' } }, `const top`))
      .toBe(`  const top = projectedView(front, 'above');   // aligned with its parent, inherits scale`);
  });

  it('a lined up view goes to its new side: the place it had on the old one is taken off, a freed view keeps its', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front').at(120, 170);`,
      `projectedView(front, 'right').name('Side').at(330, 170);`,
      `projectedView(front, 'below').at(120, 60).aligned(false);`,
      `projectedView(front, 'above').aligned().at(120, 250);`,
    );
    // Else a 'left' view would stay to the right of its parent, and a 'below' one would land on top of it.
    expect(await lineAfter(code, { op: 'view-properties', line: 7, set: { side: 'left' } }, `'Side'`)).toBe(`  projectedView(front, 'left').name('Side');`);
    expect(await lineAfter(code, { op: 'view-properties', line: 7, set: { side: 'below', scale: [1, 2] } }, `'Side'`)).toBe(`  projectedView(front, 'below').name('Side').scale(1, 2);`);
    expect(await lineAfter(code, { op: 'view-properties', line: 9, set: { side: 'below' } }, `.aligned()`)).toBe(`  projectedView(front, 'below').aligned();`);
    // The side it has already: nothing moves.
    expect((await edit(code, { op: 'view-properties', line: 7, set: { side: 'right' } })).newCode).toBe(code);
    // Freed, it is where its .at() says whatever its side.
    expect(await lineAfter(code, { op: 'view-properties', line: 8, set: { side: 'left' } }, `aligned(false)`)).toBe(`  projectedView(front, 'left').at(120, 60).aligned(false);`);
  });

  it('a projected view: a value its parent gives it anyway is not written', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front').scale(1, 2).hiddenLines(false);`,
      `const side = projectedView(front, 'right').scale(5, 1).tangentEdges('phantom');`,
      `projectedView(side, 'right');`,
      `projectedView(view(bracket, 'top').scale(1, 5), 'below');`,
    );
    // The parent's 1:2 and no hidden lines: the calls go. Solid is the head's default: it goes.
    expect(await lineAfter(code, { op: 'view-properties', line: 7, set: { scale: [1, 2], hiddenLines: false, tangentEdges: 'solid' } }, `const side`))
      .toBe(`  const side = projectedView(front, 'right');`);
    // 1:1 is not what it inherits: written.
    expect(await lineAfter(code, { op: 'view-properties', line: 7, set: { scale: [1, 1], hiddenLines: true } }, `const side`))
      .toBe(`  const side = projectedView(front, 'right').scale(1, 1).tangentEdges('phantom').hiddenLines(true);`);
    // Two parents up: the side view's own scale, the front view's hidden lines.
    expect(await lineAfter(code, { op: 'view-properties', line: 8, set: { scale: [5, 1], hiddenLines: false, tangentEdges: 'phantom' } }, `projectedView(side`))
      .toBe(`  projectedView(side, 'right');`);
    expect(await lineAfter(code, { op: 'view-properties', line: 8, set: { scale: [1, 2] } }, `projectedView(side`))
      .toBe(`  projectedView(side, 'right').scale(1, 2);`);
    // A parent written in place.
    expect(await lineAfter(code, { op: 'view-properties', line: 9, set: { scale: [1, 5] } }, `'below'`)).toBe(`  projectedView(view(bracket, 'top').scale(1, 5), 'below');`);
  });

  it('a projected view whose parent the text does not settle gets the value written', async () => {
    const code = drawingOf(`sheet('A3');`, `const front = view(bracket, 'front').scale(1, k);`, `projectedView(front, 'right');`, `projectedView(views[0], 'left');`);
    expect(await lineAfter(code, { op: 'view-properties', line: 7, set: { scale: [1, 1] } }, `'right'`)).toBe(`  projectedView(front, 'right').scale(1, 1);`);
    expect(await lineAfter(code, { op: 'view-properties', line: 8, set: { hiddenLines: true } }, `'left'`)).toBe(`  projectedView(views[0], 'left').hiddenLines(true);`);
  });

  it('edits a chain over several lines, taking a line that empties with its call', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `view(bracket, 'front')`,
      `  .at(120, 170)`,
      `  .scale(1, 2) // half size`,
      `  .hiddenLines(false);`,
    );
    const cleared = await edit(code, { op: 'view-properties', line: 6, set: { hiddenLines: null, tangentEdges: 'hidden' } });
    expect(cleared.newCode).toBe(code.replace(`\n    .hiddenLines(false);`, `\n    .tangentEdges('hidden');`));
    const rescaled = await edit(code, { op: 'view-properties', line: 6, set: { scale: [1, 5] } });
    expect(rescaled.newCode).toBe(code.replace('.scale(1, 2) // half size', '.scale(1, 5) // half size'));
    const reset = await edit(code, { op: 'view-properties', line: 6, set: { scale: null } });
    expect(reset.newCode).toBe(code.replace(`\n    .scale(1, 2) // half size`, ` // half size`));
  });

  it('refuses what the engine would: a turned or configured projected view, an orientation for one, a side for a view()', async () => {
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 7, set: { rotate: 30 } })).toContain('cannot be turned');
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 7, set: { configuration: 'Long' } })).toContain('set the configuration on the parent');
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 7, set: { orientation: 'top' } })).toContain('set its side');
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 6, set: { side: 'left' } })).toContain('only a projected view has a side');
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 6, set: { scale: [0, 1] } })).toContain('two positive numbers');
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 6, set: { tangentEdges: 'dotted' as any } })).toContain("'solid', 'phantom' or 'hidden'");
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 7, set: { side: 'behind' as any } })).toContain("'above', 'below', 'left' or 'right'");
    expect(await refusal(SAMPLE, { op: 'view-properties', line: 5, set: { scale: [1, 2] } })).toContain('line 5 is not a view()');
  });
});

describe('insert a view', () => {
  const bracket = { importFrom: './bracket.part.js', exportName: 'bracket' };

  it("appends it at the sheet's end, named, placed, with its scale unless 1:1", async () => {
    const result = await edit(SAMPLE, { op: 'insert-view', sheetLine: 5, model: bracket, orientation: 'top', at: [200.04, 100], scale: [1, 2] });
    expect(result.newCode).toBe(SAMPLE.replace(
      `.hiddenLines(false);\n`,
      `.hiddenLines(false);\n  view(bracket, 'top').name('View 3').at(200, 100).scale(1, 2);\n`,
    ));
    expect(result.line).toBe(10);
    expect(await diff(SAMPLE, { op: 'insert-view', sheetLine: 5, model: bracket, at: [200, 100], scale: [1, 1] }))
      .toEqual([`+ view(bracket, 'front').name('View 3').at(200, 100);`]);
    expect(await diff(SAMPLE, { op: 'insert-view', sheetLine: 5, model: bracket, name: "Plan  view", configuration: 'Long' }))
      .toEqual([`+ view(bracket, 'front').name('Plan view').configuration('Long');`]);
  });

  it('goes after a given row, past the comment on its line', async () => {
    const result = await edit(SAMPLE, { op: 'insert-view', sheetLine: 5, afterLine: 7, model: bracket, at: [1, 2] });
    expect(result.line).toBe(8);
    expect(result.newCode.split('\n').slice(6, 9)).toEqual([
      `  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`,
      `  view(bracket, 'front').name('View 3').at(1, 2);`,
      `  const side = projectedView(front, 'right');`,
    ]);
    // After the sheet itself: its first view.
    expect((await edit(SAMPLE, { op: 'insert-view', sheetLine: 5, afterLine: 5, model: bracket })).line).toBe(6);
  });

  it('imports a part the file does not import yet, and tells the line the statement ends up on', async () => {
    const result = await edit(SAMPLE, { op: 'insert-view', sheetLine: 5, model: { importFrom: './plate.part.js', exportName: 'plate' }, at: [10, 20] });
    const lines = result.newCode.split('\n');
    expect(lines[2]).toBe(`import { plate } from './plate.part.js';`);
    expect(lines[result.line! - 1]).toBe(`  view(plate, 'front').name('View 3').at(10, 20);`);
    // A second view of it adds no second import.
    const again = await edit(result.newCode, { op: 'insert-view', sheetLine: 6, model: { importFrom: './plate.part.js', exportName: 'plate' } });
    expect(again.newCode.match(/import \{ plate \}/g)).toHaveLength(1);
    expect(again.newCode.split('\n')[again.line! - 1]).toBe(`  view(plate, 'front').name('View 4');`);
  });

  it('imports under another name a part whose name the file has taken, and calls a factory', async () => {
    const result = await edit(SAMPLE, { op: 'insert-view', sheetLine: 5, model: { importFrom: './front.part.js', exportName: 'front', kind: 'factory' } });
    expect(result.newCode).toContain(`import { front as front2 } from './front.part.js';`);
    expect(result.newCode.split('\n')[result.line! - 1]).toBe(`  view(front2(), 'front').name('View 3');`);
  });

  it('adds the view import to a file that has none, and takes a part the file binds itself', async () => {
    const code = [
      `import { drawing, sheet } from 'fluidcad/drawing';`,
      `import { plate } from './plate.part.js';`,
      ``,
      `export const d = drawing('D', () => {`,
      `  sheet('A3');`,
      `});`,
      ``,
    ].join('\n');
    const result = await edit(code, { op: 'insert-view', sheetLine: 5, model: { importFrom: null, exportName: 'plate' }, at: [100, 100] });
    expect(result.newCode).toBe(code
      .replace(`{ drawing, sheet }`, `{ view, drawing, sheet }`)
      .replace(`  sheet('A3');\n`, `  sheet('A3');\n  view(plate, 'front').name('View 1').at(100, 100);\n`));
    expect(result.line).toBe(6);
  });

  it('puts a view under the sheet asked for in a file with two', async () => {
    const first = await edit(TWO_SHEETS, { op: 'insert-view', sheetLine: 5, model: bracket, orientation: 'iso' });
    expect(first.line).toBe(8);
    expect(first.newCode.split('\n').slice(6, 10)).toEqual([
      `  projectedView(front, 'right');`,
      `  view(bracket, 'iso').name('View 3');`,
      ``,
      `  sheet('A4', { orientation: 'portrait' }).name('Detail');`,
    ]);
    const second = await edit(TWO_SHEETS, { op: 'insert-view', sheetLine: 9, model: bracket, orientation: 'iso' });
    expect(second.line).toBe(11);
    expect(second.newCode.split('\n').slice(9, 12)).toEqual([
      `  view(bracket, 'top').at(100, 200).scale(2, 1);`,
      `  view(bracket, 'iso').name('View 3');`,
      `});`,
    ]);
    expect(await refusal(TWO_SHEETS, { op: 'insert-view', sheetLine: 5, afterLine: 10, model: bracket })).toContain('line 10 is no statement of the sheet at line 5');
  });

  it('numbers its name past the names written and past the views there are', async () => {
    const code = drawingOf(`sheet('A3');`, `view(bracket, 'front').name('View 7');`, `view(bracket, 'top');`);
    expect(await diff(code, { op: 'insert-view', sheetLine: 5, model: bracket })).toEqual([`+ view(bracket, 'front').name('View 8');`]);
  });

  it('refuses a line that is no sheet, a name that is no identifier, a scale that is none', async () => {
    expect(await refusal(SAMPLE, { op: 'insert-view', sheetLine: 6, model: bracket })).toContain('line 6 is not a sheet() statement');
    expect(await refusal(SAMPLE, { op: 'insert-view', sheetLine: 5, model: { importFrom: './a.part.js', exportName: 'a-b' } })).toContain('not an importable identifier');
    expect(await refusal(SAMPLE, { op: 'insert-view', sheetLine: 5, model: bracket, scale: [1, -2] })).toContain('two positive numbers');
  });
});

describe('insert a projected view', () => {
  const model = { importFrom: './bracket.part.js', exportName: 'bracket' };

  it('goes after the views already projected from its parent, naming the variable the parent is bound to', async () => {
    const result = await edit(SAMPLE, { op: 'insert-projected-view', parentLine: 6, side: 'above', at: [120, 250] });
    expect(result.line).toBe(9);
    expect(result.newCode.split('\n').slice(5, 10)).toEqual([
      `  const front = view(bracket, 'front').at(120, 170).scale(1, 1);`,
      `  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`,
      `  const side = projectedView(front, 'right');`,
      `  projectedView(front, 'above').name('Projected view 3').at(120, 250);`,
      `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
    ]);
  });

  // Each was written right after the parent, so the file read newest first:
  // 'Projected view 2' above 'Projected view 1'.
  it('writes the views projected from one parent in the order they are made, each under the next free number', async () => {
    let code = drawingOf(`sheet('A3');`, `view(bracket, 'front').at(120, 170);`, `view(bracket, 'iso').at(330, 230);`);
    for (const side of ['right', 'below', 'above'] as const) {
      code = (await edit(code, { op: 'insert-projected-view', parentLine: 6, side })).newCode;
    }
    for (const orientation of ['top', 'back'] as const) {
      code = (await edit(code, { op: 'insert-view', sheetLine: 5, model, orientation })).newCode;
    }
    expect(code.split('\n').slice(4, 12)).toEqual([
      `  sheet('A3');`,
      `  const front = view(bracket, 'front').at(120, 170);`,
      `  projectedView(front, 'right').name('Projected view 1');`,
      `  projectedView(front, 'below').name('Projected view 2');`,
      `  projectedView(front, 'above').name('Projected view 3');`,
      `  view(bracket, 'iso').at(330, 230);`,
      `  view(bracket, 'top').name('View 3');`,
      `  view(bracket, 'back').name('View 4');`,
    ]);
  });

  it('goes after the views projected from those views too, and stops at a statement of another view', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front');`,
      `const side = projectedView(front, 'right');`,
      `projectedView(side, 'below').name('Under the side');`,
      `const iso = view(bracket, 'iso');`,
      `projectedView(front, 'above');`,
      `projectedView(iso, 'right');`,
    );
    const result = await edit(code, { op: 'insert-projected-view', parentLine: 6, side: 'below' });
    expect(result.line).toBe(9);
    expect(result.newCode.split('\n').slice(7, 10)).toEqual([
      `  projectedView(side, 'below').name('Under the side');`,
      `  projectedView(front, 'below').name('Projected view 4');`,
      `  const iso = view(bracket, 'iso');`,
    ]);
  });

  // A drawing made by "Create drawing…" names its views Front, Top, Side and
  // Isometric: the fifth view was written 'View 3', counting the two named ones.
  it('numbers from 1 where the views there are have names of their own', async () => {
    let code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front').name('Front').at(98, 204);`,
      `projectedView(front, 'below').name('Top');`,
      `projectedView(front, 'right').name('Side');`,
      `view(bracket, 'iso').name('Isometric').at(218, 153);`,
    );
    code = (await edit(code, { op: 'insert-view', sheetLine: 5, model })).newCode;
    code = (await edit(code, { op: 'insert-view', sheetLine: 5, model })).newCode;
    code = (await edit(code, { op: 'insert-projected-view', parentLine: 6, side: 'above' })).newCode;
    code = (await edit(code, { op: 'insert-projected-view', parentLine: 6, side: 'left' })).newCode;
    expect(code.split('\n').slice(5, 12)).toEqual([
      `  const front = view(bracket, 'front').name('Front').at(98, 204);`,
      `  projectedView(front, 'below').name('Top');`,
      `  projectedView(front, 'right').name('Side');`,
      `  projectedView(front, 'above').name('Projected view 1');`,
      `  projectedView(front, 'left').name('Projected view 2');`,
      `  view(bracket, 'iso').name('Isometric').at(218, 153);`,
      `  view(bracket, 'front').name('View 1');`,
    ]);
    expect(code).toContain(`view(bracket, 'front').name('View 2');`);
  });

  it('never takes a number a name of the file already has, whatever was deleted', async () => {
    const code = drawingOf(`sheet('A3');`, `const front = view(bracket, 'front');`, `projectedView(front, 'right').name('Projected view 7');`, `view(bracket, 'iso').name('View 5');`);
    expect((await edit(code, { op: 'insert-projected-view', parentLine: 6, side: 'below' })).newCode).toContain(`projectedView(front, 'below').name('Projected view 8');`);
    expect((await edit(code, { op: 'insert-view', sheetLine: 5, model })).newCode).toContain(`.name('View 6')`);
  });

  it('binds a bare parent to a variable named after its orientation', async () => {
    expect(await diff(SAMPLE, { op: 'insert-projected-view', parentLine: 9, side: 'left' })).toEqual([
      `- view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `+ const iso = view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `+ projectedView(iso, 'left').name('Projected view 3');`,
    ]);
  });

  it('takes another name when the orientation is taken, is no word, or the parent is a projected view', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front');`,
      `view(bracket, 'front').at(300, 100);`,
      `view(bracket, { direction: [1, 1, 1] });`,
      `projectedView(front, 'right'); // the side`,
      `const view1 = 4;`,
    );
    expect(await diff(code, { op: 'insert-projected-view', parentLine: 7, side: 'below' })).toEqual([
      `- view(bracket, 'front').at(300, 100);`,
      `+ const view2 = view(bracket, 'front').at(300, 100);`,
      `+ projectedView(view2, 'below').name('Projected view 2');`,
    ]);
    expect(await diff(code, { op: 'insert-projected-view', parentLine: 8, side: 'below' })).toContain(`+ const view2 = view(bracket, { direction: [1, 1, 1] });`);
    const chained = await edit(code, { op: 'insert-projected-view', parentLine: 9, side: 'right', aligned: false, at: [300, 60] });
    expect(chained.newCode.split('\n').slice(8, 10)).toEqual([
      `  const view2 = projectedView(front, 'right'); // the side`,
      `  projectedView(view2, 'right').name('Projected view 2').aligned(false).at(300, 60);`,
    ]);
    expect(chained.line).toBe(10);
  });

  it('goes after a parent written over several lines, and imports projectedView when the file has not', async () => {
    const code = [
      `import { drawing, sheet, view } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const d = drawing('D', () => {`,
      `  sheet('A3');`,
      `  view(bracket, 'top')`,
      `    .at(120, 170)`,
      `    .scale(1, 2);`,
      `});`,
      ``,
    ].join('\n');
    const result = await edit(code, { op: 'insert-projected-view', parentLine: 6, side: 'right' });
    expect(result.newCode).toBe(code
      .replace(`{ drawing, sheet, view }`, `{ projectedView, drawing, sheet, view }`)
      .replace(`  view(bracket, 'top')`, `  const top = view(bracket, 'top')`)
      .replace(`    .scale(1, 2);\n`, `    .scale(1, 2);\n  projectedView(top, 'right').name('Projected view 1');\n`));
    expect(result.line).toBe(9);
  });

  it('works under the second sheet of two', async () => {
    const result = await edit(TWO_SHEETS, { op: 'insert-projected-view', parentLine: 10, side: 'below' });
    expect(result.newCode.split('\n').slice(9, 12)).toEqual([
      `  const top = view(bracket, 'top').at(100, 200).scale(2, 1);`,
      `  projectedView(top, 'below').name('Projected view 2');`,
      `});`,
    ]);
  });

  it('refuses a parent that is part of another expression, a line that is no view, a side that is none', async () => {
    const code = drawingOf(`sheet('A3');`, `const views = [view(bracket, 'front')];`, `projectedView(view(bracket, 'top'), 'right');`);
    expect(await refusal(code, { op: 'insert-projected-view', parentLine: 5, side: 'right' })).toContain('line 5 is not a view()');
    expect(await refusal(SAMPLE, { op: 'insert-projected-view', parentLine: 6, side: 'behind' as any })).toContain("'above', 'below', 'left' or 'right'");
    // The inner view of line 7 shares its line with the projected view around it: the row is the outer statement.
    expect(await diff(code, { op: 'insert-projected-view', parentLine: 7, side: 'right' })).toEqual([
      `- projectedView(view(bracket, 'top'), 'right');`,
      `+ const view1 = projectedView(view(bracket, 'top'), 'right');`,
      `+ projectedView(view1, 'right').name('Projected view 2');`,
    ]);
  });
});

describe('delete a view or a sheet', () => {
  it('lists what a view takes along: the views projected from it', async () => {
    expect(await DrawingEdit.analyze(SAMPLE, 6)).toEqual({
      ok: true,
      kind: 'view',
      expectedText: `const front = view(bracket, 'front').at(120, 170).scale(1, 1);`,
      dependents: [
        { name: 'top', line: 7, kind: 'projected-view' },
        { name: 'side', line: 8, kind: 'projected-view' },
      ],
    });
    expect(await DrawingEdit.analyze(SAMPLE, 9)).toMatchObject({ ok: true, kind: 'view', dependents: [] });
    expect(await DrawingEdit.analyze(SAMPLE, 7)).toMatchObject({ ok: true, kind: 'projected-view', dependents: [] });
    expect(await DrawingEdit.analyze(SAMPLE, 4)).toMatchObject({ ok: false });
  });

  it('deletes a view with them, their comments too', async () => {
    const { newCode, line } = await edit(SAMPLE, { op: 'delete', line: 6 });
    expect(line).toBeUndefined();
    expect(newCode).toBe([
      ...SAMPLE.split('\n').slice(0, 5),
      `  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`,
      `});`,
      ``,
    ].join('\n'));
  });

  it('takes the import of a part no view is left of, and leaves one still drawn or used', async () => {
    const code = [
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      `import { bar as rod, plate } from './bar.part.js';`,
      ``,
      `export const d = drawing('D', () => {`,
      `  sheet('A3');`,
      `  view(bracket, 'front').at(120, 170);`,
      `  const top = view(rod, 'top').at(60, 60);`,
      `  projectedView(top, 'below');`,
      `  view(plate, 'top');`,
      `  view(bracket, 'iso');`,
      `});`,
      ``,
    ].join('\n');
    // The last view of the bar, with the view projected from it: its specifier goes, the plate's stays.
    expect(await diff(code, { op: 'delete', line: 8 })).toEqual([
      `- import { bar as rod, plate } from './bar.part.js';`,
      `- const top = view(rod, 'top').at(60, 60);`,
      `- projectedView(top, 'below');`,
      `+ import { plate } from './bar.part.js';`,
    ]);
    // The only thing its module brought in: the whole line.
    const noBar = (await edit(code, { op: 'delete', line: 8 })).newCode;
    expect(await diff(noBar, { op: 'delete', line: 8 })).toEqual([`- import { plate } from './bar.part.js';`, `- view(plate, 'top');`]);
    // Another view still draws the bracket; the drawing's own statements stay imported, used or not.
    expect(await diff(code, { op: 'delete', line: 7 })).toEqual([`- view(bracket, 'front').at(120, 170);`]);
    expect(await diff(code, { op: 'delete', line: 9 })).toEqual([`- projectedView(top, 'below');`]);
    // A sheet's last views of every part: no part import is left.
    expect((await edit(code, { op: 'delete', line: 6 })).newCode).toBe(
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';\n\nexport const d = drawing('D', () => {\n});\n`,
    );
  });

  it('deletes a projected view alone, and a bare view alone', async () => {
    expect(await diff(SAMPLE, { op: 'delete', line: 7 })).toEqual([`- const top = projectedView(front, 'below');   // aligned with its parent, inherits scale`]);
    expect(await diff(SAMPLE, { op: 'delete', line: 9 })).toEqual([`- view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`]);
  });

  it('follows a chain of projected views, and anything else that names a deleted view', async () => {
    const code = drawingOf(
      `sheet('A3');`,
      `const front = view(bracket, 'front');`,
      `const side = projectedView(front, 'right');`,
      `const back = projectedView(side, 'right').name('Back');`,
      `const all = [front, back];`,
      `view(bracket, 'iso');`,
    );
    expect(await DrawingEdit.analyze(code, 7)).toMatchObject({
      dependents: [{ name: 'Back', line: 8, kind: 'projected-view' }, { name: 'all', line: 9, kind: 'statement' }],
    });
    expect(await diff(code, { op: 'delete', line: 6 })).toEqual([
      `- const front = view(bracket, 'front');`,
      `- const side = projectedView(front, 'right');`,
      `- const back = projectedView(side, 'right').name('Back');`,
      `- const all = [front, back];`,
    ]);
  });

  it('deletes a view written over several lines whole', async () => {
    const code = drawingOf(`sheet('A3');`, `view(bracket, 'front')`, `  .at(120, 170)`, `  .scale(1, 2);`, `view(bracket, 'iso');`);
    expect((await edit(code, { op: 'delete', line: 6 })).newCode).toBe(drawingOf(`sheet('A3');`, `view(bracket, 'iso');`));
  });

  it('deletes a sheet with its views, and leaves the other sheet as it was', async () => {
    expect(await DrawingEdit.analyze(TWO_SHEETS, 5)).toMatchObject({
      ok: true,
      kind: 'sheet',
      dependents: [{ name: 'front', line: 6, kind: 'view' }, { name: 'projectedView', line: 7, kind: 'projected-view' }],
    });
    expect((await edit(TWO_SHEETS, { op: 'delete', line: 5 })).newCode).toBe([
      ...TWO_SHEETS.split('\n').slice(0, 4),
      `  sheet('A4', { orientation: 'portrait' }).name('Detail');`,
      `  view(bracket, 'top').at(100, 200).scale(2, 1);`,
      `});`,
      ``,
    ].join('\n'));
    expect((await edit(TWO_SHEETS, { op: 'delete', line: 9 })).newCode).toBe([
      ...TWO_SHEETS.split('\n').slice(0, 7),
      `});`,
      ``,
    ].join('\n'));
  });

  it('a sheet takes along a statement of another sheet that names one of its views', async () => {
    const code = drawingOf(`sheet('A3');`, `const front = view(bracket, 'front');`, `sheet('A4');`, `projectedView(front, 'right');`, `view(bracket, 'iso');`);
    expect(await diff(code, { op: 'delete', line: 5 })).toEqual([
      `- sheet('A3');`,
      `- const front = view(bracket, 'front');`,
      `- projectedView(front, 'right');`,
    ]);
  });

  it('refuses when the statement is not the one the caller saw, and a line that is no row', async () => {
    expect(await refusal(SAMPLE, { op: 'delete', line: 6, expectedText: `const front = view(bracket, 'top');` })).toContain('changed since the drawing rendered');
    expect((await edit(SAMPLE, { op: 'delete', line: 9, expectedText: `view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);` })).newCode).not.toContain(`view(bracket, 'iso')`);
    expect(await refusal(SAMPLE, { op: 'delete', line: 4 })).toContain('is not a view, a sheet or an annotation');
  });
});

describe('delete an annotation', () => {
  const DIMENSIONED = [
    `import { drawing, sheet, view, projectedView, dimension } from 'fluidcad/drawing';`,
    `import { edge } from 'fluidcad/filters';`,
    `import { plate } from './plate.part.js';`,
    ``,
    `export const d = drawing('Plate', () => {`,
    `  sheet('A4');`,
    `  const front = view(plate, 'front').at(70, 130);`,
    `  const top = projectedView(front, 'below');`,
    ``,
    `  // Along the plate.`,
    `  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center()).horizontal().name('Bore position');`,
    `  dimension(front.feature('Base').startEdges()).name('Length'); // overall`,
    `  dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center());`,
    `});`,
    ``,
  ].join('\n');

  it('deletes a dimension alone: nothing hangs off it', async () => {
    expect(await DrawingEdit.analyze(DIMENSIONED, 12)).toEqual({
      ok: true,
      kind: 'annotation',
      expectedText: `dimension(front.feature('Base').startEdges()).name('Length');`,
      dependents: [],
    });
    expect(await diff(DIMENSIONED, { op: 'delete', line: 12 })).toEqual([`- dimension(front.feature('Base').startEdges()).name('Length'); // overall`]);
    expect(await diff(DIMENSIONED, { op: 'delete', line: 13 })).toEqual([
      `- dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center());`,
    ]);
  });

  it('takes what only that dimension named out of the imports, and dimension itself with the last one', async () => {
    // The one dimension written with a filter: the filter's import goes, `dimension` is still used.
    const noFilter = (await edit(DIMENSIONED, { op: 'delete', line: 11 })).newCode;
    expect(await diff(DIMENSIONED, { op: 'delete', line: 11 })).toEqual([
      `- import { edge } from 'fluidcad/filters';`,
      `- dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center()).horizontal().name('Bore position');`,
    ]);
    const one = (await edit(noFilter, { op: 'delete', line: 11 })).newCode;
    expect(one.split('\n')[0]).toBe(`import { drawing, sheet, view, projectedView, dimension } from 'fluidcad/drawing';`);
    // The last dimension: its statement leaves the import, the drawing's own statements stay.
    const none = (await edit(one, { op: 'delete', line: 10 })).newCode;
    expect(none).toBe([
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { plate } from './plate.part.js';`,
      ``,
      `export const d = drawing('Plate', () => {`,
      `  sheet('A4');`,
      `  const front = view(plate, 'front').at(70, 130);`,
      `  const top = projectedView(front, 'below');`,
      ``,
      `  // Along the plate.`,
      `});`,
      ``,
    ].join('\n'));
  });

  it('a view takes the dimensions that measure it along, and a sheet all of them', async () => {
    expect(await DrawingEdit.analyze(DIMENSIONED, 8)).toMatchObject({
      ok: true,
      kind: 'projected-view',
      dependents: [{ name: 'dimension', line: 13, kind: 'annotation' }],
    });
    expect(await DrawingEdit.analyze(DIMENSIONED, 7)).toMatchObject({
      dependents: [
        { name: 'top', line: 8, kind: 'projected-view' },
        { name: 'Bore position', line: 11, kind: 'annotation' },
        { name: 'Length', line: 12, kind: 'annotation' },
        { name: 'dimension', line: 13, kind: 'annotation' },
      ],
    });
    const { newCode } = await edit(DIMENSIONED, { op: 'delete', line: 7 });
    expect(newCode.split('\n').slice(0, 2)).toEqual([`import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`, ``]);
    expect(newCode).not.toContain('dimension');
    expect(newCode).not.toContain('plate.part.js');
  });

  it('is any statement of fluidcad/drawing that is no sheet and no view, under the name the file gives it', async () => {
    const code = [
      `import { drawing, sheet, view, dimension as dim, note } from 'fluidcad/drawing';`,
      `import { plate } from './plate.part.js';`,
      `import { label } from './helpers.js';`,
      ``,
      `export const d = drawing('Plate', () => {`,
      `  sheet('A4');`,
      `  const front = view(plate, 'front');`,
      `  dim(front.feature('Base').startEdges());`,
      `  note(front, 'Break all edges');`,
      `  label(front);`,
      `});`,
      ``,
    ].join('\n');
    expect(await DrawingEdit.analyze(code, 9)).toMatchObject({ ok: true, kind: 'annotation', dependents: [] });
    expect(await diff(code, { op: 'delete', line: 9 })).toEqual([
      `- import { drawing, sheet, view, dimension as dim, note } from 'fluidcad/drawing';`,
      `- note(front, 'Break all edges');`,
      `+ import { drawing, sheet, view, dimension as dim } from 'fluidcad/drawing';`,
    ]);
    expect(await diff(code, { op: 'delete', line: 8 })).toEqual([
      `- import { drawing, sheet, view, dimension as dim, note } from 'fluidcad/drawing';`,
      `- dim(front.feature('Base').startEdges());`,
      `+ import { drawing, sheet, view, note } from 'fluidcad/drawing';`,
    ]);
    // A call of the file's own is no row of the drawing, and the drawing itself is none to delete.
    expect(await refusal(code, { op: 'delete', line: 10 })).toContain('is not a view, a sheet or an annotation');
    expect(await refusal(code, { op: 'delete', line: 5 })).toContain('is not a view, a sheet or an annotation');
  });
});

describe('sheets', () => {
  it('adds a sheet at the end of the drawing, named by its number', async () => {
    const result = await edit(SAMPLE, { op: 'add-sheet', size: 'A3', standard: 'iso' });
    expect(result.newCode).toBe(SAMPLE.replace(`.hiddenLines(false);\n`, `.hiddenLines(false);\n\n  sheet('A3').name('Sheet 2');\n`));
    expect(result.line).toBe(11);
    const third = await edit(TWO_SHEETS, { op: 'add-sheet', size: 'B', orientation: 'portrait', name: 'Notes' });
    expect(third.newCode.split('\n').slice(10, 13)).toEqual([``, `  sheet('B', { orientation: 'portrait' }).name('Notes');`, `});`]);
    expect(third.line).toBe(12);
  });

  it('writes the options that differ from what the size has anyway', async () => {
    const added = async (spec: Omit<Extract<DrawingEditSpec, { op: 'add-sheet' }>, 'op'>) =>
      (await diff(SAMPLE, { op: 'add-sheet', ...spec })).filter((line) => line !== '+ ')[0];
    expect(await added({ size: 'A4', standard: 'asme' })).toBe(`+ sheet('A4', { standard: 'asme' }).name('Sheet 2');`);
    expect(await added({ size: 'B', standard: 'asme', orientation: 'landscape' })).toBe(`+ sheet('B').name('Sheet 2');`);
    expect(await added({ size: 'B', standard: 'iso' })).toBe(`+ sheet('B', { standard: 'iso' }).name('Sheet 2');`);
    expect(await added({ size: { width: 600, height: 300.5 }, standard: 'asme' })).toBe(`+ sheet({ width: 600, height: 300.5 }, { standard: 'asme' }).name('Sheet 2');`);
  });

  it('adds the first sheet to an empty drawing, on one line or two', async () => {
    const empty = `import { drawing, sheet } from 'fluidcad/drawing';\n\nexport const d = drawing('D', () => {\n});\n`;
    const result = await edit(empty, { op: 'add-sheet', size: 'A3' });
    expect(result.newCode).toBe(`import { drawing, sheet } from 'fluidcad/drawing';\n\nexport const d = drawing('D', () => {\n  sheet('A3').name('Sheet 1');\n});\n`);
    expect(result.line).toBe(4);
    const compact = `export const d = drawing('D', () => {});\n`;
    expect((await edit(compact, { op: 'add-sheet', size: 'A3' })).newCode).toBe(`export const d = drawing('D', () => {\n  sheet('A3').name('Sheet 1');\n});\n`);
  });

  it('names a new sheet past the names written, and past the sheets there are', async () => {
    const code = drawingOf(`sheet('A3').name('Sheet 5');`, `sheet('A4');`);
    expect(await diff(code, { op: 'add-sheet', size: 'A3' })).toContain(`+ sheet('A3').name('Sheet 6');`);
    expect(await diff(drawingOf(`sheet('A3');`, `sheet('A4');`), { op: 'add-sheet', size: 'A3' })).toContain(`+ sheet('A3').name('Sheet 3');`);
  });

  it('refuses a size that is none, an orientation for a size in millimetres, a file with no drawing', async () => {
    expect(await refusal(SAMPLE, { op: 'add-sheet', size: 'A9' })).toContain("'A0' to 'A4', 'A' to 'E'");
    expect(await refusal(SAMPLE, { op: 'add-sheet', size: { width: 600, height: 300 }, orientation: 'portrait' })).toContain('already lying or standing');
    expect(await refusal(`const a = 1;\n`, { op: 'add-sheet', size: 'A3' })).toContain("no drawing('Name'");
  });

  it('resizes a sheet, turns it, changes its standard — the chain and the comment stay', async () => {
    const sheet = (spec: Omit<Extract<DrawingEditSpec, { op: 'set-sheet' }>, 'op' | 'line'>, code = SAMPLE, line = 5) =>
      edit(code, { op: 'set-sheet', line, ...spec }).then((result) => result.newCode.split('\n')[line - 1]);
    expect(await sheet({ size: 'A4', orientation: 'portrait' })).toBe(`  sheet('A4', { orientation: 'portrait' });            // landscape, first angle`);
    expect(await sheet({ standard: 'asme' })).toBe(`  sheet('A3', { standard: 'asme' });            // landscape, first angle`);
    expect(await sheet({ size: { width: 600, height: 300 } })).toBe(`  sheet({ width: 600, height: 300 });            // landscape, first angle`);
    expect(await sheet({ size: 'A2', standard: 'iso', orientation: 'landscape' }, TWO_SHEETS, 9)).toBe(`  sheet('A2').name('Detail');`);
    expect(await sheet({ orientation: 'landscape' }, TWO_SHEETS, 9)).toBe(`  sheet('A4').name('Detail');`);
    expect(await sheet({ orientation: 'portrait' }, TWO_SHEETS, 5)).toBe(`  sheet('A3', { orientation: 'portrait' }).name('Overview');`);
  });

  it('keeps the standard a sheet has when only its size changes', async () => {
    // ISO by its size: a resize to an American size keeps it ISO, said out loud.
    expect(await lineAfter(TWO_SHEETS, { op: 'set-sheet', line: 5, size: 'B' }, `'Overview'`)).toBe(`  sheet('B', { standard: 'iso' }).name('Overview');`);
    const american = drawingOf(`sheet('B');`, `sheet('C', { standard: 'ansi' });`);
    expect(await lineAfter(american, { op: 'set-sheet', line: 5, size: 'A3' }, `sheet('A3'`)).toBe(`  sheet('A3', { standard: 'asme' });`);
    expect(await lineAfter(american, { op: 'set-sheet', line: 6, size: 'D' }, `sheet('D'`)).toBe(`  sheet('D');`);
    expect(await lineAfter(american, { op: 'set-sheet', line: 5, standard: 'iso' }, `sheet('B'`)).toBe(`  sheet('B', { standard: 'iso' });`);
  });

  it('keeps an option it does not know, and is the same text when nothing changes', async () => {
    const code = drawingOf(`sheet('A3', { standard: 'asme', frame: false });`);
    expect(await lineAfter(code, { op: 'set-sheet', line: 5, standard: 'iso', orientation: 'portrait' }, `sheet(`)).toBe(`  sheet('A3', { frame: false, orientation: 'portrait' });`);
    expect((await edit(SAMPLE, { op: 'set-sheet', line: 5, size: 'A3', standard: 'iso' })).newCode).toBe(SAMPLE.replace(`sheet('A3', { standard: 'iso' })`, `sheet('A3')`));
    expect((await edit(TWO_SHEETS, { op: 'set-sheet', line: 9, size: 'A4', orientation: 'portrait' })).newCode).toBe(TWO_SHEETS);
  });

  it('refuses a statement it cannot read, and an orientation for a size in millimetres', async () => {
    const code = drawingOf(`sheet(size, options);`, `sheet('A3', { standard });`, `sheet({ width: 600, height: 300 });`);
    expect(await refusal(code, { op: 'set-sheet', line: 5, standard: 'iso' })).toContain('not written as a plain value');
    expect(await refusal(code, { op: 'set-sheet', line: 5, size: 'A3', standard: 'iso' })).toContain('not written as a plain object');
    // A standard written as an expression stays as it is unless another is asked for.
    expect(await lineAfter(code, { op: 'set-sheet', line: 6, size: 'A4' }, `sheet('A4'`)).toBe(`  sheet('A4', { standard });`);
    expect(await lineAfter(code, { op: 'set-sheet', line: 6, size: 'A4', standard: 'asme' }, `sheet('A4'`)).toBe(`  sheet('A4', { standard: 'asme' });`);
    expect(await refusal(code, { op: 'set-sheet', line: 7, orientation: 'portrait' })).toContain('already lying or standing');
    expect(await refusal(SAMPLE, { op: 'set-sheet', line: 6, size: 'A4' })).toContain('line 6 is not a sheet() statement');
  });
});

describe('rename — the feature rename every row uses', () => {
  it('names a sheet, a view and a projected view, replaces a name, and clears one', async () => {
    const named = async (code: string, line: number, name: string | null) => (await setFeatureName(code, line, name)).newCode.split('\n')[line - 1];
    expect(await named(SAMPLE, 5, 'Overview')).toBe(`  sheet('A3', { standard: 'iso' }).name('Overview');            // landscape, first angle`);
    expect(await named(SAMPLE, 6, 'Front')).toBe(`  const front = view(bracket, 'front').at(120, 170).scale(1, 1).name('Front');`);
    expect(await named(SAMPLE, 7, "Top  'view'")).toBe(`  const top = projectedView(front, 'below').name('Top \\'view\\'');   // aligned with its parent, inherits scale`);
    expect(await named(TWO_SHEETS, 9, 'Close-up')).toBe(`  sheet('A4', { orientation: 'portrait' }).name('Close-up');`);
    expect(await named(TWO_SHEETS, 5, null)).toBe(`  sheet('A3');`);
    expect(await named(SAMPLE, 9, 'Iso')).toBe(`  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false).name('Iso');`);
  });
});

describe('a file that imports a drawing statement under another name', () => {
  const ALIASED = [
    `import { drawing, sheet, view as v, projectedView } from 'fluidcad/drawing';`,
    `import { bracket } from './bracket.part.js';`,
    ``,
    `export const d = drawing('D', () => {`,
    `  sheet('A3');`,
    `  const front = v(bracket, 'front').at(120, 170);`,
    `  projectedView(front, 'right');`,
    `});`,
    ``,
  ].join('\n');

  it('is edited by no request, and says why: v(…) would be read as no view', async () => {
    const specs: DrawingEditSpec[] = [
      { op: 'move-view', line: 6, at: [1, 2] },
      { op: 'move-view', line: 7, at: [1, 2] },
      { op: 'align-view', line: 7, aligned: false, at: [1, 2] },
      { op: 'view-properties', line: 6, set: { scale: [1, 2] } },
      { op: 'insert-view', sheetLine: 5, model: { importFrom: null, exportName: 'bracket' } },
      { op: 'insert-projected-view', parentLine: 6, side: 'below' },
      { op: 'delete', line: 6 },
      { op: 'add-sheet', size: 'A4' },
      { op: 'set-sheet', line: 5, size: 'A2' },
    ];
    for (const spec of specs) {
      expect(await refusal(ALIASED, spec)).toBe(
        'this file imports view as v — the sheet edits a drawing whose statements keep their own names: import view without "as", or make the change in the code',
      );
    }
    expect(await DrawingEdit.analyze(ALIASED, 6)).toEqual({ ok: false, reason: expect.stringContaining('imports view as v') });
    for (const name of ['drawing', 'sheet', 'projectedView']) {
      const code = SAMPLE.replace(`{ drawing, sheet, view, projectedView }`, `{ drawing, sheet, view, projectedView }`.replace(new RegExp(`\\b${name}\\b`), `${name} as other`));
      expect(await refusal(code, { op: 'move-view', line: 6, at: [1, 2] })).toContain(`imports ${name} as other`);
    }
  });

  it('a part imported under another name, or a statement of another module, is no reason to refuse', async () => {
    const code = SAMPLE
      .replace(`import { bracket } from './bracket.part.js';`, `import { part as bracket, view as look } from './bracket.part.js';`);
    expect(await lineAfter(code, { op: 'move-view', line: 6, at: [10, 20] }, `const front`)).toBe(`  const front = view(bracket, 'front').at(10, 20).scale(1, 1);`);
  });
});

describe('a drawing edit through the apply-feature-edit transform', () => {
  const spec = (drawingEdit: DrawingEditSpec) => ({ feature: 'sketch' as const, filePath: '/p/bracket.drawing.js', producers: [], parts: [], imports: [], drawingEdit });

  it('is what the editor round trip applies', async () => {
    const result = await applyFeatureEdit(SAMPLE, spec({ op: 'move-view', line: 9, at: [300, 200] }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(SAMPLE.replace('.at(330, 230)', '.at(300, 200)'));
  });

  it('answers a refusal as the edit\'s error, the code unchanged', async () => {
    const result = await applyFeatureEdit(SAMPLE, spec({ op: 'move-view', line: 5, at: [300, 200] }));
    expect(result).toEqual({ newCode: SAMPLE, error: expect.stringContaining('line 5 is not a view()') });
  });

  it('keeps a CRLF file CRLF', async () => {
    const crlf = SAMPLE.replace(/\n/g, '\r\n');
    const inserted = await DrawingEdit.apply(crlf, { op: 'insert-projected-view', parentLine: 9, side: 'left' });
    expect(inserted.error).toBeUndefined();
    expect(inserted.newCode.replace(/\r\n/g, '')).not.toContain('\n');
    const added = await DrawingEdit.apply(crlf, { op: 'add-sheet', size: 'A3' });
    expect(added.newCode.replace(/\r\n/g, '')).not.toContain('\n');
    const removed = await DrawingEdit.apply(crlf, { op: 'delete', line: 7 });
    expect(removed.newCode).toBe(crlf.replace(`  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale\r\n`, ''));
  });
});

describe('NewDrawing — the file a "Create drawing of…" writes', () => {
  const part = { importFrom: './bracket.part.js', exportName: 'bracket', name: 'Bracket' };

  it('writes the part, a sheet and the three views with the isometric one', async () => {
    expect(await NewDrawing.render({
      filePath: '/p/bracket.drawing.js', part, size: 'A3', standard: 'iso', views: 'three-view+iso', scale: [2, 1],
      at: { front: [105, 185], iso: [280.04, 60] }, topSide: 'below',
    })).toBe([
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const bracketDrawing = drawing('Bracket', () => {`,
      `  sheet('A3');`,
      ``,
      `  const front = view(bracket, 'front').name('Front').at(105, 185).scale(2, 1);`,
      `  projectedView(front, 'below').name('Top');`,
      `  projectedView(front, 'right').name('Side');`,
      `  view(bracket, 'iso').name('Isometric').at(280, 60).scale(2, 1);`,
      `});`,
      ``,
    ].join('\n'));
  });

  it('writes the standard and the orientation that the size does not have anyway, the top view above at third angle, no scale at 1:1', async () => {
    const code = await NewDrawing.render({
      filePath: 'bracket-2.drawing.js', part, size: 'A4', standard: 'asme', orientation: 'portrait', views: 'three-view', scale: [1, 1],
      at: { front: [60, 90] }, topSide: 'above',
    });
    expect(code).toContain(`export const bracket2Drawing = drawing('Bracket', () => {`);
    expect(code).toContain(`  sheet('A4', { standard: 'asme', orientation: 'portrait' });`);
    expect(code).toContain(`  const front = view(bracket, 'front').name('Front').at(60, 90);`);
    expect(code).toContain(`  projectedView(front, 'above').name('Top');`);
    expect(code).not.toContain(`'iso'`);
  });

  it('imports only what it uses: one view, and none', async () => {
    const one = await NewDrawing.render({ filePath: 'bracket.drawing.js', part, size: { width: 600, height: 300 }, views: 'front', scale: [1, 5] });
    expect(one.split('\n').slice(0, 2)).toEqual([`import { drawing, sheet, view } from 'fluidcad/drawing';`, `import { bracket } from './bracket.part.js';`]);
    expect(one).toContain(`  sheet({ width: 600, height: 300 });\n\n  view(bracket, 'front').name('Front').scale(1, 5);\n});`);
    const none = await NewDrawing.render({ filePath: 'bracket.drawing.js', part: { ...part, name: null }, size: 'B', views: 'none', scale: [1, 1] });
    expect(none).toBe(`import { drawing, sheet } from 'fluidcad/drawing';\n\nexport const bracketDrawing = drawing('bracket', () => {\n  sheet('B');\n});\n`);
  });

  it('renames what would clash: a part named as a statement, or as the front view\'s variable', async () => {
    const view = await NewDrawing.render({ filePath: 'view.drawing.js', part: { importFrom: './view.part.js', exportName: 'view' }, size: 'A3', views: 'front', scale: [1, 1] });
    expect(view).toContain(`import { view as view2 } from './view.part.js';`);
    expect(view).toContain(`  view(view2, 'front').name('Front');`);
    const front = await NewDrawing.render({ filePath: 'front.drawing.js', part: { importFrom: './front.part.js', exportName: 'front', kind: 'factory' }, size: 'A3', views: 'three-view', scale: [1, 1] });
    expect(front).toContain(`  const frontView = view(front(), 'front').name('Front');`);
    expect(front).toContain(`  projectedView(frontView, 'right').name('Side');`);
    const odd = await NewDrawing.render({ filePath: '/p/2 plates.drawing.js', part, size: 'A3', views: 'none', scale: [1, 1] });
    expect(odd).toContain(`export const mainDrawing = drawing('Bracket', () => {`);
  });
});
