import { describe, it, expect } from 'vitest';
import { AnnotationEdit, DrawingEdit, type DrawingEditSpec } from '../src/drawing-edit/index.ts';
import { applyFeatureEdit } from '../src/apply-feature-edit/index.ts';

// What the mouse writes about a view, as text in and text out: an
// annotation inserted, its values set and taken off, a reference written
// again — against the ways a drawing can be written: a view bound or bare,
// annotations already there, two sheets, a chain over several lines, a
// statement imported under another name.

const PLAIN = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { plate } from './plate.part.js';`,
  ``,
  `export const d = drawing('Plate', () => {`,
  `  sheet('A3');`,
  `  const front = view(plate, 'front').at(70, 130);`,
  `  projectedView(front, 'below');   // the plan`,
  `  view(plate, 'iso').at(330, 105);`,
  `});`,
  ``,
].join('\n');

const ANNOTATED = [
  `import { drawing, sheet, view, projectedView, dimension, diameter, note, centerMark } from 'fluidcad/drawing';`,
  `import { edge } from 'fluidcad/filters';`,
  `import { plate } from './plate.part.js';`,
  ``,
  `export const d = drawing('Plate', () => {`,
  `  sheet('A3');`,
  `  const front = view(plate, 'front').at(70, 130);`,
  `  const top = projectedView(front, 'below');`,
  ``,
  `  // The front view.`,
  `  dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces()).labelAt(0, -8).name('Thickness');`,
  `  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center())`,
  `    .horizontal()`,
  `    .name('Bore position');   // from the left`,
  `  // The top view.`,
  `  const bore = top.feature('Bore').internalFaces();`,
  `  diameter(bore).suffix(' H7').precision(1);`,
  `  centerMark(bore);`,
  `  note('DRILL').leader(bore).at(12, 40);`,
  `  note('BREAK ALL EDGES');`,
  ``,
  `  sheet('A4').name('Detail');`,
  `  const detail = view(plate, 'top').at(100, 100);`,
  `});`,
  ``,
].join('\n');

/** The 1-based line of the first line of `code` holding `text`. */
function lineOf(code: string, text: string): number {
  const index = code.split('\n').findIndex((line) => line.includes(text));
  if (index < 0) {
    throw new Error(`no line holds ${text}`);
  }
  return index + 1;
}

async function apply(code: string, spec: DrawingEditSpec) {
  const result = await DrawingEdit.apply(code, spec);
  expect(result.error).toBeUndefined();
  return result;
}

async function refusal(code: string, spec: DrawingEditSpec): Promise<string> {
  const result = await DrawingEdit.apply(code, spec);
  expect(result.newCode).toBe(code);
  return result.error!;
}

/** The lines of `after` that `before` does not have, trimmed. */
function added(before: string, after: string): string[] {
  const had = before.split('\n');
  return after.split('\n').filter((line) => !had.includes(line)).map((line) => line.trim());
}

describe('insert-annotation', () => {
  it('writes a dimension at the end of the sheet of a view with no annotation yet, and imports its statement', async () => {
    const result = await apply(PLAIN, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: [`feature('Boss').endEdges()`] });
    expect(result.newCode.split('\n')).toEqual([
      `import { dimension, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { plate } from './plate.part.js';`,
      ``,
      `export const d = drawing('Plate', () => {`,
      `  sheet('A3');`,
      `  const front = view(plate, 'front').at(70, 130);`,
      `  projectedView(front, 'below');   // the plan`,
      `  view(plate, 'iso').at(330, 105);`,
      `  dimension(front.feature('Boss').endEdges());`,
      `});`,
      ``,
    ]);
    expect(result.line).toBe(9);
  });

  it('binds a bare view to a variable in the same edit: its orientation when that is a free word, else view1, view2, …', async () => {
    const iso = await apply(PLAIN, { op: 'insert-annotation', callee: 'diameter', viewLine: 8, references: [`feature('Bore').internalFaces()`] });
    expect(added(PLAIN, iso.newCode)).toEqual([
      `import { diameter, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `const iso = view(plate, 'iso').at(330, 105);`,
      `diameter(iso.feature('Bore').internalFaces());`,
    ]);
    const projected = await apply(PLAIN, { op: 'insert-annotation', callee: 'diameter', viewLine: 7, references: [`feature('Bore').internalFaces()`] });
    expect(added(PLAIN, projected.newCode)).toEqual([
      `import { diameter, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `const view1 = projectedView(front, 'below');   // the plan`,
      `diameter(view1.feature('Bore').internalFaces());`,
    ]);
    expect(projected.line).toBe(9);
    // A word the file already uses is not taken.
    const taken = PLAIN.replace(`view(plate, 'iso')`, `view(plate, 'front')`);
    expect(added(taken, (await apply(taken, { op: 'insert-annotation', callee: 'centerMark', viewLine: 8, references: [`edges(edge().circle())`] })).newCode)).toContain(`const view1 = view(plate, 'front').at(330, 105);`);
  });

  it("goes after the last annotation written about its view, whatever follows", async () => {
    const front = await apply(ANNOTATED, { op: 'insert-annotation', callee: 'dimension', viewLine: lineOf(ANNOTATED, 'const front'), references: [`feature('Boss').sideFaces()`], name: 'Boss' });
    const lines = front.newCode.split('\n');
    expect(lines[front.line - 1]).toBe(`  dimension(front.feature('Boss').sideFaces()).name('Boss');`);
    // After the two-line statement and its comment, before the top view's.
    expect(lines[front.line - 2]).toBe(`    .name('Bore position');   // from the left`);
    expect(lines[front.line]).toBe(`  // The top view.`);

    const top = await apply(ANNOTATED, { op: 'insert-annotation', callee: 'diameter', viewLine: lineOf(ANNOTATED, 'const top'), references: [`feature('Boss').sideFaces()`] });
    expect(top.newCode.split('\n')[top.line - 2]).toBe(`  note('DRILL').leader(bore).at(12, 40);`);
    expect(top.newCode.split('\n')[top.line - 1]).toBe(`  diameter(top.feature('Boss').sideFaces());`);
  });

  it("stays on its view's sheet", async () => {
    const detail = await apply(ANNOTATED, { op: 'insert-annotation', callee: 'centerMark', viewLine: lineOf(ANNOTATED, 'const detail'), references: [`feature('Bore').internalFaces()`] });
    expect(detail.newCode.split('\n').slice(detail.line - 2, detail.line + 1)).toEqual([
      `  const detail = view(plate, 'top').at(100, 100);`,
      `  centerMark(detail.feature('Bore').internalFaces());`,
      `});`,
    ]);
    // A view of the first sheet with nothing written about it: the end of that sheet, not of the file.
    const bare = ANNOTATED.replace(`  const top = projectedView(front, 'below');`, `  const top = projectedView(front, 'below');\n  const side = projectedView(front, 'right');`);
    const side = await apply(bare, { op: 'insert-annotation', callee: 'dimension', viewLine: lineOf(bare, 'const side'), references: [`feature('Base').startFaces()`] });
    expect(side.newCode.split('\n').slice(side.line - 2, side.line + 2)).toEqual([
      `  note('BREAK ALL EDGES');`,
      `  dimension(side.feature('Base').startFaces());`,
      ``,
      `  sheet('A4').name('Detail');`,
    ]);
  });

  it('writes what is given and nothing else: two references, an orientation, a place, a format, a name', async () => {
    const written = async (spec: Partial<Extract<DrawingEditSpec, { op: 'insert-annotation' }>>) => {
      const result = await apply(PLAIN, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: [`feature('A').endEdges()`], ...spec } as DrawingEditSpec);
      return result.newCode.split('\n')[result.line! - 1].trim();
    };
    expect(await written({ references: [`feature('A').endEdges().center()`, `edges(edge().line())`], orientation: 'horizontal' }))
      .toBe(`dimension(front.feature('A').endEdges().center(), front.edges(edge().line())).horizontal();`);
    expect(await written({ orientation: 'aligned' })).toBe(`dimension(front.feature('A').endEdges());`);
    expect(await written({ orientation: 'vertical', labelAt: [4, -12.346], precision: 2, prefix: '2× ', suffix: " H7's", name: '  Hole   spacing ' }))
      .toBe(`dimension(front.feature('A').endEdges()).vertical().labelAt(4, -12.35).precision(2).prefix('2× ').suffix(' H7\\'s').name('Hole spacing');`);
    expect(await written({ precision: 0, prefix: '' })).toBe(`dimension(front.feature('A').endEdges()).precision(0);`);
    expect(await written({ callee: 'angle', references: [`feature('A').endEdges()`, `feature('B').sideFaces(0)`] })).toBe(`angle(front.feature('A').endEdges(), front.feature('B').sideFaces(0));`);
    expect(await written({ callee: 'radius' })).toBe(`radius(front.feature('A').endEdges());`);
    expect(await written({ callee: 'centerline', references: [`feature('A').startFaces()`, `feature('A').endFaces()`] })).toBe(`centerline(front.feature('A').startFaces(), front.feature('A').endFaces());`);
  });

  it('writes an angle of the sector beside the one that holds both lines, before its place', async () => {
    const result = await apply(PLAIN, {
      op: 'insert-annotation', callee: 'angle', viewLine: 6, references: [`feature('Base').sideFaces(0)`, `feature('Rib').sideFaces()`], supplement: true, labelAt: [18, 1],
    });
    expect(added(PLAIN, result.newCode)).toContain(`angle(front.feature('Base').sideFaces(0), front.feature('Rib').sideFaces()).supplement().labelAt(18, 1);`);
    const plain = await apply(PLAIN, { op: 'insert-annotation', callee: 'angle', viewLine: 6, references: [`feature('Base').sideFaces(0)`, `feature('Rib').sideFaces()`], supplement: false });
    expect(plain.newCode).not.toContain('supplement');
    expect(await refusal(PLAIN, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: [`feature('Base').startFaces()`], supplement: true })).toBe('only an angle() has a supplement');
  });

  it('imports the filters a reference calls, once', async () => {
    const first = await apply(PLAIN, { op: 'insert-annotation', callee: 'radius', viewLine: 6, references: [`faces(face().cylinderCurve().nearest('y'))`] });
    expect(first.newCode.split('\n').slice(0, 3)).toEqual([
      `import { radius, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { plate } from './plate.part.js';`,
      `import { face } from 'fluidcad/filters';`,
    ]);
    expect(first.line).toBe(10);
    expect(first.newCode.split('\n')[first.line! - 1]).toBe(`  radius(front.faces(face().cylinderCurve().nearest('y')));`);
    const second = await apply(first.newCode, { op: 'insert-annotation', callee: 'dimension', viewLine: 7, references: [`edges(edge().line())`, `faces(face().planar())`] });
    expect(second.newCode.split('\n')[2]).toBe(`import { edge, face } from 'fluidcad/filters';`);
    expect(second.newCode.match(/fluidcad\/filters/g)).toHaveLength(1);
  });

  it('spells a statement and a filter as the file binds them', async () => {
    const aliased = PLAIN
      .replace(`import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`, `import { drawing, sheet, view, projectedView, dimension as dim } from 'fluidcad/drawing';\nimport { edge as e } from 'fluidcad/filters';`);
    const result = await apply(aliased, { op: 'insert-annotation', callee: 'dimension', viewLine: 7, references: [`edges(edge().line())`] });
    expect(result.newCode.split('\n')[result.line! - 1]).toBe(`  dim(front.edges(e().line()));`);
    expect(result.newCode.split('\n').slice(0, 2)).toEqual(aliased.split('\n').slice(0, 2));
    // A name of the file's own is left alone: the import takes another.
    const shadowed = PLAIN.replace(`export const d`, `const edge = 4;\nexport const d`);
    const other = await apply(shadowed, { op: 'insert-annotation', callee: 'dimension', viewLine: 7, references: [`edges(edge().line())`] });
    expect(other.newCode).toContain(`import { edge as edge2 } from 'fluidcad/filters';`);
    expect(other.newCode).toContain(`  dimension(front.edges(edge2().line()));`);
  });

  it('writes a note: on its sheet, or with a leader after what is written about the view', async () => {
    const alone = await apply(PLAIN, { op: 'insert-annotation', callee: 'note', sheetLine: 5, references: [], text: 'BREAK ALL EDGES\n0.5 MAX', labelAt: [30, 30] });
    expect(alone.newCode.split('\n').slice(alone.line! - 2, alone.line)).toEqual([
      `  view(plate, 'iso').at(330, 105);`,
      `  note('BREAK ALL EDGES\\n0.5 MAX').at(30, 30);`,
    ]);
    const led = await apply(ANNOTATED, { op: 'insert-annotation', callee: 'note', viewLine: lineOf(ANNOTATED, 'const front'), references: [`feature('Boss').sideFaces()`], text: "IT'S TURNED", name: 'Finish' });
    expect(led.newCode.split('\n')[led.line! - 1]).toBe(`  note('IT\\'S TURNED').leader(front.feature('Boss').sideFaces()).name('Finish');`);
    expect(led.newCode.split('\n')[led.line! - 2]).toBe(`    .name('Bore position');   // from the left`);
    // The second sheet's note goes under the second sheet.
    const detail = await apply(ANNOTATED, { op: 'insert-annotation', callee: 'note', sheetLine: lineOf(ANNOTATED, `sheet('A4')`), references: [], text: 'DETAIL' });
    expect(detail.newCode.split('\n').slice(detail.line! - 2, detail.line! + 1)).toEqual([`  const detail = view(plate, 'top').at(100, 100);`, `  note('DETAIL');`, `});`]);
  });

  it('keeps the file\'s line breaks', async () => {
    const crlf = PLAIN.replace(/\n/g, '\r\n');
    const result = await apply(crlf, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: [`feature('Boss').endEdges()`] });
    expect(result.newCode.split('\r\n')[result.line! - 1]).toBe(`  dimension(front.feature('Boss').endEdges());`);
    expect(result.newCode.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('refuses what it cannot write, in words', async () => {
    const insert = (spec: Record<string, unknown>) => refusal(PLAIN, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: [`feature('A').endEdges()`], ...spec } as DrawingEditSpec);
    expect(await insert({ viewLine: 5 })).toBe('line 5 is not a view() or projectedView() statement, nor a section, a detail or an auxiliary view — the code changed since the drawing was rendered');
    expect(await insert({ callee: 'balloon' })).toBe('"balloon" is no annotation of a drawing');
    expect(await insert({ references: [] })).toBe('dimension() takes 1 or 2 references');
    expect(await insert({ callee: 'angle' })).toBe('angle() takes 2 references');
    expect(await insert({ callee: 'diameter', references: ['a()', 'b()'] })).toBe('diameter() takes 1 reference');
    expect(await insert({ callee: 'diameter', orientation: 'horizontal' })).toBe("only a dimension() measures 'horizontal', 'vertical' or 'aligned'");
    expect(await insert({ callee: 'centerline', labelAt: [1, 2] })).toBe('centerline() has no value to place');
    expect(await insert({ callee: 'centerMark', precision: 2 })).toBe('centerMark() states no value: it takes no precision, prefix or suffix');
    expect(await insert({ precision: 9 })).toBe('precision is the number of decimals to state, 0 to 8');
    expect(await insert({ prefix: 'two\nlines' })).toBe('a prefix and a suffix are texts of one line');
    expect(await insert({ callee: 'note', references: [], sheetLine: 5 })).toBe('a note needs its text');
    expect(await insert({ callee: 'note', references: [], text: 'X', viewLine: undefined })).toBe('a note without a leader needs the sheet it is written on');
    expect(await insert({ viewLine: undefined })).toBe('a reference needs the view it is picked in');
    // A view nested in another expression has no statement to bind.
    const nested = PLAIN.replace(`  view(plate, 'iso').at(330, 105);`, `  keep(view(plate, 'iso').at(330, 105));`);
    expect(await refusal(nested, { op: 'insert-annotation', callee: 'dimension', viewLine: 8, references: ['a()'] })).toBe('line 8 is not a view() or projectedView() statement, nor a section, a detail or an auxiliary view — the code changed since the drawing was rendered');
    // A drawing statement imported under another name is not found by the sheet's edits at all.
    const renamed = PLAIN.replace('view, projectedView', 'view as v, projectedView').replace(/view\(plate/g, 'v(plate');
    expect(await refusal(renamed, { op: 'insert-annotation', callee: 'dimension', viewLine: 6, references: ['a()'] })).toContain('this file imports view as v');
  });
});

describe('annotation-properties', () => {
  const thickness = lineOf(ANNOTATED, `.name('Thickness')`);
  const position = lineOf(ANNOTATED, `dimension(front.edges(`);
  const bore = lineOf(ANNOTATED, `diameter(bore)`);
  const drill = lineOf(ANNOTATED, `note('DRILL')`);

  it('moves a value: the call in place when it is there, appended when it is not', async () => {
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: thickness, set: { labelAt: [3.14159, 12] } })).newCode))
      .toEqual([`dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces()).labelAt(3.14, 12).name('Thickness');`]);
    const appended = await apply(ANNOTATED, { op: 'annotation-properties', line: bore, set: { labelAt: [-20, 20] } });
    expect(added(ANNOTATED, appended.newCode)).toEqual([`diameter(bore).suffix(' H7').precision(1).labelAt(-20, 20);`]);
    expect(appended.line).toBe(bore);
    // A chain written one link a line takes the new link on a line of its own.
    expect((await apply(ANNOTATED, { op: 'annotation-properties', line: position, set: { labelAt: [0, 14] } })).newCode.split('\n').slice(position - 1, position + 3)).toEqual([
      `  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center())`,
      `    .horizontal()`,
      `    .name('Bore position')`,
      `    .labelAt(0, 14);   // from the left`,
    ]);
  });

  it('takes a value\'s place off again', async () => {
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: thickness, set: { labelAt: null } })).newCode))
      .toEqual([`dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces()).name('Thickness');`]);
    expect((await apply(ANNOTATED, { op: 'annotation-properties', line: bore, set: { labelAt: null } })).newCode).toBe(ANNOTATED);
  });

  it('sets an orientation: one of the three is written, and along is written as none', async () => {
    const set = async (line: number, orientation: 'horizontal' | 'vertical' | 'aligned' | null) =>
      (await apply(ANNOTATED, { op: 'annotation-properties', line, set: { orientation } })).newCode;
    expect(added(ANNOTATED, await set(thickness, 'vertical'))).toEqual([`dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces()).labelAt(0, -8).name('Thickness').vertical();`]);
    expect((await set(position, 'vertical')).split('\n').slice(position - 1, position + 3)).toEqual([
      `  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center())`,
      `    .name('Bore position')`,
      `    .vertical();   // from the left`,
      `  // The top view.`,
    ]);
    expect(await set(position, 'horizontal')).toBe(ANNOTATED);
    for (const none of ['aligned', null] as const) {
      expect((await set(position, none)).split('\n').slice(position - 1, position + 2)).toEqual([
        `  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center())`,
        `    .name('Bore position');   // from the left`,
        `  // The top view.`,
      ]);
    }
    expect(await set(thickness, 'aligned')).toBe(ANNOTATED);
  });

  it('sets an angle to the sector beside the one that holds both lines, and back', async () => {
    const code = ANNOTATED.replace(`  centerMark(bore);`, `  angle(top.feature('Base').sideFaces(0), top.feature('Rib').sideFaces()).labelAt(20, 0);\n  centerMark(bore);`)
      .replace('dimension, diameter, note, centerMark }', 'dimension, diameter, angle, note, centerMark }');
    const line = lineOf(code, 'angle(top');
    const beside = (await apply(code, { op: 'annotation-properties', line, set: { supplement: true } })).newCode;
    expect(added(code, beside)).toEqual([`angle(top.feature('Base').sideFaces(0), top.feature('Rib').sideFaces()).labelAt(20, 0).supplement();`]);
    // Written once, however often it is set; false and null both take it off.
    expect((await apply(beside, { op: 'annotation-properties', line, set: { supplement: true } })).newCode).toBe(beside);
    for (const off of [false, null]) {
      expect((await apply(beside, { op: 'annotation-properties', line, set: { supplement: off } })).newCode).toBe(code);
    }
    expect(await refusal(ANNOTATED, { op: 'annotation-properties', line: thickness, set: { supplement: true } })).toBe('only an angle() has a supplement — dimension() measures no sector');
    expect(await refusal(code, { op: 'annotation-properties', line, set: { supplement: 'yes' as never } })).toBe('supplement is true or false');
  });

  it('sets and clears how a value is stated', async () => {
    const set = async (changes: Record<string, unknown>) => added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: bore, set: changes })).newCode);
    expect(await set({ precision: 3, prefix: '4× ', suffix: ' H8' })).toEqual([`diameter(bore).suffix(' H8').precision(3).prefix('4× ');`]);
    expect(await set({ precision: null })).toEqual([`diameter(bore).suffix(' H7');`]);
    expect(await set({ suffix: null })).toEqual([`diameter(bore).precision(1);`]);
    expect(await set({ suffix: '', precision: null })).toEqual([`diameter(bore);`]);
    expect(await set({ precision: 0 })).toEqual([`diameter(bore).suffix(' H7').precision(0);`]);
    expect(await set({ prefix: null })).toEqual([]);
  });

  it('rewrites a note: its text, and its place as at', async () => {
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: drill, set: { text: 'DRILL\nTHRU', labelAt: [15.5, 42] } })).newCode))
      .toEqual([`note('DRILL\\nTHRU').leader(bore).at(15.5, 42);`]);
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: drill, set: { labelAt: null } })).newCode)).toEqual([`note('DRILL').leader(bore);`]);
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'annotation-properties', line: lineOf(ANNOTATED, 'BREAK ALL'), set: { labelAt: [30, 30] } })).newCode)).toEqual([`note('BREAK ALL EDGES').at(30, 30);`]);
  });

  it('finds a statement imported under another name', async () => {
    const aliased = ANNOTATED.replace('diameter, note', 'diameter as dia, note').replace('diameter(bore)', 'dia(bore)');
    expect(added(aliased, (await apply(aliased, { op: 'annotation-properties', line: lineOf(aliased, 'dia(bore)'), set: { precision: 2 } })).newCode)).toEqual([`dia(bore).suffix(' H7').precision(2);`]);
  });

  it('refuses what a statement does not have, in words', async () => {
    const set = (line: number, changes: Record<string, unknown>) => refusal(ANNOTATED, { op: 'annotation-properties', line, set: changes });
    expect(await set(lineOf(ANNOTATED, 'const front'), { labelAt: [1, 2] })).toBe(`line ${lineOf(ANNOTATED, 'const front')} is not a dimension, a centerline, a center mark or a note — the code changed since the drawing was rendered`);
    expect(await set(bore, { orientation: 'horizontal' })).toBe('only a dimension() measures across, up or along — diameter() has no orientation');
    expect(await set(thickness, { orientation: 'diagonal' })).toBe("orientation is 'horizontal', 'vertical' or 'aligned'");
    expect(await set(lineOf(ANNOTATED, 'centerMark('), { labelAt: [1, 2] })).toBe('centerMark() has no value to place');
    expect(await set(lineOf(ANNOTATED, 'centerMark('), { precision: 1 })).toBe('centerMark() states no value: it has no precision');
    expect(await set(drill, { suffix: 'x' })).toBe('note() states no value: it has no suffix');
    expect(await set(bore, { text: 'x' })).toBe('only a note has a text — diameter() states what it measures');
    expect(await set(drill, { text: '  ' })).toBe('a note needs its text');
    expect(await set(bore, { precision: 2.5 })).toBe('precision is the number of decimals to state, 0 to 8');
    expect(await set(bore, { prefix: 'a\nb' })).toBe('a prefix is a text of one line');
    expect(await set(bore, { labelAt: [1, Number.NaN] })).toBe('a value is placed by two finite numbers of millimetres');
  });
});

describe('reattach-annotation', () => {
  const thickness = lineOf(ANNOTATED, `.name('Thickness')`);
  const position = lineOf(ANNOTATED, `dimension(front.edges(`);
  const front = lineOf(ANNOTATED, 'const front');
  const top = lineOf(ANNOTATED, 'const top');

  it('replaces one reference and keeps the rest of the statement', async () => {
    const result = await apply(ANNOTATED, { op: 'reattach-annotation', line: thickness, index: 1, viewLine: front, reference: `feature('Boss').endEdges()` });
    expect(added(ANNOTATED, result.newCode)).toEqual([`dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges()).labelAt(0, -8).name('Thickness');`]);
    expect(result.line).toBe(thickness);
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'reattach-annotation', line: thickness, index: 0, viewLine: front, reference: `feature('Boss').endEdges().center()` })).newCode))
      .toEqual([`dimension(front.feature('Boss').endEdges().center(), front.feature('Base').endFaces()).labelAt(0, -8).name('Thickness');`]);
  });

  it('writes a reference held in a variable in place, and leaves the variable to the statements that share it', async () => {
    const result = await apply(ANNOTATED, { op: 'reattach-annotation', line: lineOf(ANNOTATED, 'diameter(bore)'), index: 0, viewLine: top, reference: `feature('Boss').sideFaces()` });
    expect(added(ANNOTATED, result.newCode)).toEqual([`diameter(top.feature('Boss').sideFaces()).suffix(' H7').precision(1);`]);
    expect(result.newCode).toContain(`  const bore = top.feature('Bore').internalFaces();`);
    expect(result.newCode).toContain(`  centerMark(bore);`);
  });

  it('drops the import of a filter only the reference that went called, and adds the one the new reference calls', async () => {
    const result = await apply(ANNOTATED, { op: 'reattach-annotation', line: position, index: 0, viewLine: front, reference: `faces(face().planar().nearest('x'))` });
    expect(result.newCode.split('\n').slice(0, 3)).toEqual([
      `import { drawing, sheet, view, projectedView, dimension, diameter, note, centerMark } from 'fluidcad/drawing';`,
      `import { face } from 'fluidcad/filters';`,
      `import { plate } from './plate.part.js';`,
    ]);
    expect(result.line).toBe(position);
    expect(result.newCode.split('\n')[position - 1]).toBe(`  dimension(front.faces(face().planar().nearest('x')), front.feature('Bore').internalFaces().center())`);
    // The last use gone and nothing in its place: the import's line goes, and the statement is one line higher.
    const gone = await apply(ANNOTATED, { op: 'reattach-annotation', line: position, index: 0, viewLine: front, reference: `feature('Base').sideFaces(3)` });
    expect(gone.newCode).not.toContain('fluidcad/filters');
    expect(gone.line).toBe(position - 1);
    expect(gone.newCode.split('\n')[gone.line! - 1]).toBe(`  dimension(front.feature('Base').sideFaces(3), front.feature('Bore').internalFaces().center())`);
  });

  it("writes a note's leader: in place, or as a new call", async () => {
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'reattach-annotation', line: lineOf(ANNOTATED, `note('DRILL')`), index: 0, viewLine: top, reference: `feature('Boss').sideFaces()` })).newCode))
      .toEqual([`note('DRILL').leader(top.feature('Boss').sideFaces()).at(12, 40);`]);
    expect(added(ANNOTATED, (await apply(ANNOTATED, { op: 'reattach-annotation', line: lineOf(ANNOTATED, 'BREAK ALL'), index: 0, viewLine: front, reference: `feature('Boss').sideFaces()` })).newCode))
      .toEqual([`note('BREAK ALL EDGES').leader(front.feature('Boss').sideFaces());`]);
  });

  it('binds a bare view it is told to pick in', async () => {
    const bare = ANNOTATED.replace(`  const detail = view(plate, 'top').at(100, 100);`, `  view(plate, 'top').at(100, 100);\n  centerMark(front.feature('Gone').sideFaces());`);
    const result = await apply(bare, { op: 'reattach-annotation', line: lineOf(bare, `feature('Gone')`), index: 0, viewLine: lineOf(bare, `view(plate, 'top')`), reference: `feature('Bore').internalFaces()` });
    expect(added(bare, result.newCode)).toEqual([`const view1 = view(plate, 'top').at(100, 100);`, `centerMark(view1.feature('Bore').internalFaces());`]);
  });

  it('refuses what it cannot write, in words', async () => {
    const attach = (spec: Record<string, unknown>) => refusal(ANNOTATED, { op: 'reattach-annotation', line: thickness, index: 0, viewLine: front, reference: `feature('A').endEdges()`, ...spec } as DrawingEditSpec);
    expect(await attach({ line: front })).toContain('is not a dimension, a centerline, a center mark or a note');
    expect(await attach({ viewLine: thickness })).toContain('is not a view() or projectedView() statement');
    expect(await attach({ index: 2 })).toBe(`dimension() at line ${thickness} has 2 references: there is no reference 3 to attach`);
    expect(await attach({ line: lineOf(ANNOTATED, 'diameter(bore)'), index: 1 })).toBe(`diameter() at line ${lineOf(ANNOTATED, 'diameter(bore)')} has 1 reference: there is no reference 2 to attach`);
    expect(await attach({ line: lineOf(ANNOTATED, `note('DRILL')`), index: 1 })).toBe('a note has one leader');
    expect(await attach({ reference: ' ' })).toBe('no reference to attach');
    expect(await attach({ viewLine: lineOf(ANNOTATED, 'const detail') })).toBe('the view is written after the annotation — move the annotation below its view in the code');
  });
});

describe('AnnotationEdit.at', () => {
  it('says what a line is and how many references it has', async () => {
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, `.name('Thickness')`))).toEqual({ callee: 'dimension', references: 2 });
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, 'diameter(bore)'))).toEqual({ callee: 'diameter', references: 1 });
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, 'centerMark('))).toEqual({ callee: 'centerMark', references: 1 });
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, `note('DRILL')`))).toEqual({ callee: 'note', references: 1 });
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, 'BREAK ALL'))).toEqual({ callee: 'note', references: 0 });
    expect(await AnnotationEdit.at(ANNOTATED, lineOf(ANNOTATED, 'const front'))).toBeNull();
    expect(await AnnotationEdit.at(ANNOTATED, 999)).toBeNull();
  });
});

describe('view-properties — centerlines', () => {
  it("writes the call when it differs from what the view has without it, and takes it off when it does not", async () => {
    const off = await apply(PLAIN, { op: 'view-properties', line: 6, set: { centerlines: false } });
    expect(added(PLAIN, off.newCode)).toEqual([`const front = view(plate, 'front').at(70, 130).centerlines(false);`]);
    expect((await apply(off.newCode, { op: 'view-properties', line: 6, set: { centerlines: true } })).newCode).toBe(PLAIN);
    expect((await apply(off.newCode, { op: 'view-properties', line: 6, set: { centerlines: null } })).newCode).toBe(PLAIN);
    // A projected view has its parent's: on again under a parent that turned them off is a call of its own.
    const child = await apply(off.newCode, { op: 'view-properties', line: 7, set: { centerlines: true } });
    expect(added(off.newCode, child.newCode)).toEqual([`projectedView(front, 'below').centerlines(true);   // the plan`]);
    expect((await apply(off.newCode, { op: 'view-properties', line: 7, set: { centerlines: false } })).newCode).toBe(off.newCode);
    expect(await refusal(PLAIN, { op: 'view-properties', line: 6, set: { centerlines: 'no' as unknown as boolean } })).toBe('centerlines is true or false');
  });
});

describe('an annotation edit through the dispatcher\'s transform', () => {
  it('is applied as one edit of the drawing file', async () => {
    const result = await applyFeatureEdit(PLAIN, {
      feature: 'sketch', filePath: '/p/plate.drawing.js', producers: [], parts: [], imports: [],
      drawingEdit: { op: 'insert-annotation', callee: 'diameter', viewLine: 6, references: [`feature('Bore').internalFaces()`] },
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  diameter(front.feature('Bore').internalFaces());`);
  });
});
