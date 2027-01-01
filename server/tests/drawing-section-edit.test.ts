import { describe, it, expect } from 'vitest';
import { DrawingEdit, type DrawingEditSpec } from '../src/drawing-edit/index.ts';

// What the mouse writes of section and detail views, as text in and text
// out: the two inserted, a cutting line and a circle moved, the values a
// panel sets, and the edits every view takes — a move, a delete with what
// hangs off it — on these kinds.

const SECTIONED = [
  `import { drawing, sheet, view, projectedView, sectionView, detailView, dimension, diameter } from 'fluidcad/drawing';`,
  `import { face } from 'fluidcad/filters';`,
  `import { block } from './block.part.js';`,
  ``,
  `export const blockSection = drawing('Block section', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const front = view(block, 'front').at(170, 210);`,
  `  projectedView(front, 'below').at(0, 110);`,
  ``,
  `  const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical();`,
  `  diameter(a.feature('Bore').internalFaces(face().cylinder())).name('Bore');`,
  ``,
  `  const b = detailView(a).circle([0, 8], 12).at(330, 150);`,
  `  diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');`,
  `});`,
  ``,
].join('\n');

const PLAIN = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { block } from './block.part.js';`,
  ``,
  `export const d = drawing('Block', () => {`,
  `  sheet('A3');`,
  `  const front = view(block, 'front').at(120, 170).scale(1, 2);`,
  `  projectedView(front, 'below');`,
  `  view(block, 'top').name('Top').at(300, 200);`,
  `});`,
  ``,
].join('\n');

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

async function refusal(code: string, spec: DrawingEditSpec): Promise<string> {
  const result = await DrawingEdit.apply(code, spec);
  expect(result.newCode).toBe(code);
  return result.error ?? '';
}

/** The statement the edit answers for: the line it names, trimmed. */
async function statement(code: string, spec: DrawingEditSpec): Promise<string> {
  const result = await edit(code, spec);
  return result.newCode.split('\n')[result.line! - 1].trim();
}

/** The lines the edit added or changed. */
async function added(code: string, spec: DrawingEditSpec): Promise<string[]> {
  const before = code.split('\n');
  return (await edit(code, spec)).newCode.split('\n').filter((line) => !before.includes(line)).map((line) => line.trim());
}

describe('a section view inserted', () => {
  it('through one point: bound to a variable, upright, named, after what hangs off its parent', async () => {
    const result = await edit(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [20, 0] }] });
    const lines = result.newCode.split('\n');
    expect(lines[0]).toBe(`import { sectionView, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`);
    expect(result.line).toBe(8);
    expect(lines[7]).toBe(`  const section1 = sectionView(front).through([20, 0]).vertical().name('Section view 1');`);
    // After the view projected from the parent, before the view that is none of its own.
    expect(lines[6]).toBe(`  projectedView(front, 'below');`);
    expect(lines[8]).toBe(`  view(block, 'top').name('Top').at(300, 200);`);
  });

  it('level, flipped, lettered, placed and freed', async () => {
    expect(await statement(PLAIN, {
      op: 'insert-section-view', parentLine: 6, through: [{ at: [0, 12.5] }], direction: 'horizontal', flip: true, label: 'C', at: [120, 80.04], aligned: false, name: 'Cut',
    })).toBe(`const section1 = sectionView(front).through([0, 12.5]).horizontal().flip().label('C').name('Cut').aligned(false).at(120, 80);`);
  });

  it('two points are the line itself: no direction is written', async () => {
    expect(await statement(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [-40, 10] }, { at: [40, 10.00004] }] }))
      .toBe(`const section1 = sectionView(front).through([-40, 10], [40, 10]).name('Section view 1');`);
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [-40, 10] }, { at: [40, 10] }], direction: 'vertical' }))
      .toContain('two points say which way the cutting line runs');
  });

  it('a reference is written off the parent, with the filter it calls imported', async () => {
    const result = await edit(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ reference: "feature('Bore').internalFaces(face().cylinder())" }], direction: 'horizontal' });
    const lines = result.newCode.split('\n');
    expect(lines).toContain(`import { face } from 'fluidcad/filters';`);
    expect(lines[result.line! - 1]).toBe(`  const section1 = sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder())).horizontal().name('Section view 1');`);
  });

  it('a parent written in place is bound first, and the next section takes the next number and goes last', async () => {
    const first = await edit(PLAIN, { op: 'insert-section-view', parentLine: 8, through: [{ at: [0, 0] }] });
    expect(first.newCode.split('\n').slice(7, 9)).toEqual([
      `  const top = view(block, 'top').name('Top').at(300, 200);`,
      `  const section1 = sectionView(top).through([0, 0]).vertical().name('Section view 1');`,
    ]);
    const second = await edit(first.newCode, { op: 'insert-section-view', parentLine: 8, through: [{ at: [5, 0] }] });
    expect(second.line).toBe(10);
    expect(second.newCode.split('\n')[9]).toBe(`  const section2 = sectionView(top).through([5, 0]).vertical().name('Section view 2');`);
  });

  it('goes after the sections, details and dimensions of its parent that are there', async () => {
    const result = await edit(SECTIONED, { op: 'insert-section-view', parentLine: 7, through: [{ at: [0, 0] }], direction: 'horizontal' });
    const lines = result.newCode.split('\n');
    expect(lines[result.line! - 2]).toBe(`  diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');`);
    // The section already there has no name of its own: it is listed as "Section view 1".
    expect(lines[result.line! - 1]).toBe(`  const section1 = sectionView(front).through([0, 0]).horizontal().name('Section view 2');`);
  });

  it('what it refuses', async () => {
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 5, through: [{ at: [0, 0] }] })).toContain('line 5 is not a view()');
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [] })).toContain('a cutting line is one point or more');
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [0, Number.NaN] }] })).toContain('a cutting line is one point or more');
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [0, 0] }], direction: 'sideways' as any })).toContain("'vertical' or 'horizontal'");
  });
});

describe('a detail view inserted', () => {
  it('of a section: its circle, its scale and where its centre lands', async () => {
    const result = await edit(SECTIONED, { op: 'insert-detail-view', parentLine: 10, center: { at: [0, -8] }, radius: 6.25, scale: [4, 1], at: [300, 60] });
    const lines = result.newCode.split('\n');
    expect(lines[result.line! - 1]).toBe(`  const detail1 = detailView(a).circle([0, -8], 6.25).scale(4, 1).name('Detail view 2').at(300, 60);`);
    // After the detail of the same section and its dimension.
    expect(lines[result.line! - 2]).toBe(`  diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');`);
  });

  it('about a reference, of a view that had no variable', async () => {
    const result = await edit(PLAIN, { op: 'insert-detail-view', parentLine: 7, center: { reference: "feature('Bore').internalFaces()" }, radius: 10, label: 'Z' });
    const lines = result.newCode.split('\n');
    expect(lines[0]).toBe(`import { detailView, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`);
    expect(lines.slice(6, 8)).toEqual([
      `  const view1 = projectedView(front, 'below');`,
      `  const detail1 = detailView(view1).circle(view1.feature('Bore').internalFaces(), 10).label('Z').name('Detail view 1');`,
    ]);
  });

  it('what it refuses', async () => {
    expect(await refusal(PLAIN, { op: 'insert-detail-view', parentLine: 6, center: { at: [0, 0] }, radius: 0 })).toContain('radius is a positive number');
    expect(await refusal(PLAIN, { op: 'insert-detail-view', parentLine: 6, center: { at: [0, 0] }, radius: 5, scale: [0, 1] })).toContain('a scale is two positive numbers');
    expect(await refusal(PLAIN, { op: 'insert-detail-view', parentLine: 6, center: {} as any, radius: 5 })).toContain("a detail's centre");
  });
});

describe('a section view as a view', () => {
  const section = lineOf(SECTIONED, 'sectionView(front)');
  const detail = lineOf(SECTIONED, 'detailView(a)');

  it('is moved, freed and lined up again', async () => {
    expect(await statement(SECTIONED, { op: 'move-view', line: section, at: [250, 210] }))
      .toBe(`const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical().at(250, 210);`);
    const freed = await edit(SECTIONED, { op: 'align-view', line: section, aligned: false, at: [250, 180] });
    expect(freed.newCode.split('\n')[section - 1]).toContain(`.vertical().aligned(false).at(250, 180);`);
    expect(await statement(freed.newCode, { op: 'align-view', line: section, aligned: true, at: [250, 210] }))
      .toBe(`const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical().at(250, 210);`);
    expect(await refusal(SECTIONED, { op: 'align-view', line: detail, aligned: false, at: [1, 2] })).toContain('a detailView() is placed freely already');
  });

  it('a detail is moved as any view', async () => {
    expect(await statement(SECTIONED, { op: 'move-view', line: detail, at: [300.26, 140] })).toBe(`const b = detailView(a).circle([0, 8], 12).at(300.3, 140);`);
  });

  it('is flipped, lettered, turned level and hatched; each is taken off again', async () => {
    let code = SECTIONED;
    const set = async (changes: any) => {
      const result = await edit(code, { op: 'view-properties', line: section, set: changes });
      code = result.newCode;
      return code.split('\n')[result.line! - 1].trim().replace(`const a = sectionView(front).through(front.feature('Bore').internalFaces())`, '…');
    };
    expect(await set({ flip: true })).toBe(`….vertical().flip();`);
    expect(await set({ label: ' K ' })).toBe(`….vertical().flip().label('K');`);
    expect(await set({ direction: 'horizontal' })).toBe(`….flip().label('K').horizontal();`);
    expect(await set({ hatch: { angle: 30, spacing: 2.5 } })).toBe(`….flip().label('K').horizontal().hatch({ angle: 30, spacing: 2.5 });`);
    expect(await set({ hatch: { spacing: 4 } })).toBe(`….flip().label('K').horizontal().hatch({ spacing: 4 });`);
    expect(await set({ hatch: false })).toBe(`….flip().label('K').horizontal().hatch(false);`);
    expect(await set({ hatch: null, flip: false, label: null, direction: 'vertical' })).toBe(`….vertical();`);
    expect(await set({ direction: null })).toBe(`…;`);
  });

  it('flipped, a lined up section loses the place it had on the side it leaves; a freed one keeps it', async () => {
    const placed = SECTIONED.replace(`.vertical();`, `.vertical().at(120, 210);`);
    expect(await statement(placed, { op: 'view-properties', line: section, set: { flip: true } })).toMatch(/\.vertical\(\)\.flip\(\);$/);
    // Said again as it is: nothing moves.
    expect(await statement(placed, { op: 'view-properties', line: section, set: { flip: false } })).toMatch(/\.vertical\(\)\.at\(120, 210\);$/);
    const freed = placed.replace(`.at(120, 210);`, `.aligned(false).at(120, 210);`);
    expect(await statement(freed, { op: 'view-properties', line: section, set: { flip: true } })).toMatch(/\.aligned\(false\)\.at\(120, 210\)\.flip\(\);$/);
  });

  it('draws no hidden lines unless told, and takes the rest from its parent', async () => {
    const set = (changes: any) => statement(SECTIONED, { op: 'view-properties', line: section, set: changes });
    // What it has without the call is not written: false for hidden lines, whatever the parent does.
    expect(await set({ hiddenLines: false })).not.toContain('hiddenLines');
    expect(await set({ hiddenLines: true })).toContain(`.vertical().hiddenLines(true);`);
    expect(await set({ scale: [1, 1] })).not.toContain('.scale(');
    expect(await set({ scale: [2, 1] })).toContain(`.vertical().scale(2, 1);`);
    expect(await set({ centerlines: true })).not.toContain('centerlines');
  });

  it('refuses what only a view() or a projected view has', async () => {
    const no = (changes: any) => refusal(SECTIONED, { op: 'view-properties', line: section, set: changes });
    expect(await no({ rotate: 30 })).toBe('a section view cannot be turned — turn its parent');
    expect(await no({ configuration: 'Long' })).toContain('a section view draws what its parent draws');
    expect(await no({ orientation: 'top' })).toContain('a section view is seen as its parent is');
    expect(await no({ side: 'left' })).toContain('only a projected view has a side');
    expect(await no({ radius: 4 })).toContain('only a detail view has a circle');
    expect(await refusal(SECTIONED, { op: 'view-properties', line: 7, set: { flip: true } })).toContain('only a section view is flipped');
    expect(await refusal(SECTIONED, { op: 'view-properties', line: 7, set: { label: 'A' } })).toContain('only a section view and a detail view have a letter');
    expect(await refusal(SECTIONED, { op: 'view-properties', line: detail, set: { hatch: false } })).toContain('a detail of a section is hatched as the section is');
  });
});

describe('a cutting line moved', () => {
  const section = lineOf(SECTIONED, 'sectionView(front)');
  const TWO = SECTIONED.replace(`.through(front.feature('Bore').internalFaces()).vertical()`, `.through(front.feature('Bore').internalFaces(), [40, 10]).hatch(false)`);

  it('a reference dragged becomes numbers, and the rest of the chain stays', async () => {
    expect(await statement(SECTIONED, { op: 'view-properties', line: section, set: { through: [{ at: [12.5, 0.00001] }] } }))
      .toBe(`const a = sectionView(front).through([12.5, 0]).vertical();`);
  });

  it('a filter only the reference that went called is no longer imported', async () => {
    const code = SECTIONED.replace(`front.feature('Bore').internalFaces())`, `front.feature('Bore').internalFaces(edge().circle()))`).replace(`import { face }`, `import { edge, face }`);
    const result = await edit(code, { op: 'view-properties', line: section + 0, set: { through: [{ at: [20, 0] }] } });
    const lines = result.newCode.split('\n');
    expect(lines[1]).toBe(`import { face } from 'fluidcad/filters';`);
    expect(lines[result.line! - 1]).toBe(`  const a = sectionView(front).through([20, 0]).vertical();`);
    // The last filter of the file going takes the import's line, and the statement up with it.
    const alone = code.replace(/^ {2}diameter.*\n/gm, '').replace(`import { edge, face }`, `import { edge }`);
    const moved = await edit(alone, { op: 'view-properties', line: lineOf(alone, 'sectionView(front)'), set: { through: [{ at: [20, 0] }] } });
    expect(moved.newCode).not.toContain('fluidcad/filters');
    expect(moved.newCode.split('\n')[moved.line! - 1]).toBe(`  const a = sectionView(front).through([20, 0]).vertical();`);
  });

  it('one end moves, the other stays as it is written', async () => {
    expect(await statement(TWO, { op: 'view-properties', line: section, set: { through: [null, { at: [40, -5] }] } }))
      .toBe(`const a = sectionView(front).through(front.feature('Bore').internalFaces(), [40, -5]).hatch(false);`);
    expect(await statement(TWO, { op: 'view-properties', line: section, set: { through: [{ at: [-40, 10] }, null] } }))
      .toBe(`const a = sectionView(front).through([-40, 10], [40, 10]).hatch(false);`);
  });

  it('a point attached to the model again', async () => {
    expect(await statement(TWO, { op: 'view-properties', line: section, set: { through: [null, { reference: "feature('Body').endEdges().center()" }] } }))
      .toBe(`const a = sectionView(front).through(front.feature('Bore').internalFaces(), front.feature('Body').endEdges().center()).hatch(false);`);
  });

  it('a second point takes the direction off; one point left may be turned', async () => {
    expect(await statement(SECTIONED, { op: 'view-properties', line: section, set: { through: [null, { at: [30, 30] }] } }))
      .toBe(`const a = sectionView(front).through(front.feature('Bore').internalFaces(), [30, 30]);`);
    expect(await statement(TWO, { op: 'view-properties', line: section, set: { through: [{ at: [1, 2] }], direction: 'horizontal' } }))
      .toBe(`const a = sectionView(front).through([1, 2]).hatch(false).horizontal();`);
    expect(await refusal(TWO, { op: 'view-properties', line: section, set: { direction: 'horizontal' } })).toContain('given by two points');
    expect(await refusal(SECTIONED, { op: 'view-properties', line: section, set: { through: [null, null] } })).toContain('no point 2 to keep');
  });

  it('a stepped line keeps the direction it steps along, whatever its points, and may be turned', async () => {
    const stepped = SECTIONED.replace(`.through(front.feature('Bore').internalFaces()).vertical()`, `.through([20, 0], [80, 18]).stepped().horizontal()`);
    expect(await statement(stepped, { op: 'view-properties', line: section, set: { through: [{ at: [22, 0] }, null] } }))
      .toBe(`const a = sectionView(front).through([22, 0], [80, 18]).stepped().horizontal();`);
    expect(await statement(stepped, { op: 'view-properties', line: section, set: { direction: 'vertical' } }))
      .toBe(`const a = sectionView(front).through([20, 0], [80, 18]).stepped().vertical();`);
  });

  it('a filter a new reference calls is imported, and the answer names the line the statement is on then', async () => {
    const code = PLAIN.replace(`  projectedView(front, 'below');`, `  const s = sectionView(front).through([0, 0]);`).replace('projectedView }', 'projectedView, sectionView }');
    const result = await edit(code, { op: 'view-properties', line: 7, set: { through: [{ reference: "feature('Bore').internalFaces(face().cylinder())" }] } });
    const lines = result.newCode.split('\n');
    expect(lines).toContain(`import { face } from 'fluidcad/filters';`);
    expect(lines[result.line! - 1]).toBe(`  const s = sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder()));`);
  });
});

describe('a detail view set', () => {
  const detail = lineOf(SECTIONED, 'detailView(a)');
  const set = (changes: any) => statement(SECTIONED, { op: 'view-properties', line: detail, set: changes });

  it('its radius, its centre, both', async () => {
    expect(await set({ radius: 7.5 })).toBe(`const b = detailView(a).circle([0, 8], 7.5).at(330, 150);`);
    expect(await set({ center: { at: [3, 9.25] } })).toBe(`const b = detailView(a).circle([3, 9.25], 12).at(330, 150);`);
    expect(await set({ center: { reference: "feature('Counterbore').internalFaces(face().planar())" }, radius: 20 }))
      .toBe(`const b = detailView(a).circle(a.feature('Counterbore').internalFaces(face().planar()), 20).at(330, 150);`);
  });

  it('its letter and its scale: twice its parent\'s is what it has without a call', async () => {
    expect(await set({ label: 'D' })).toBe(`const b = detailView(a).circle([0, 8], 12).at(330, 150).label('D');`);
    expect(await set({ scale: [2, 1] })).toBe(`const b = detailView(a).circle([0, 8], 12).at(330, 150);`);
    expect(await set({ scale: [5, 1] })).toBe(`const b = detailView(a).circle([0, 8], 12).at(330, 150).scale(5, 1);`);
    // Of a parent at 1:2, a detail is 1:1 by itself.
    const half = SECTIONED.replace(`.at(170, 210);`, `.at(170, 210).scale(1, 2);`);
    expect(await statement(half, { op: 'view-properties', line: detail, set: { scale: [1, 1] } })).not.toContain('.scale(');
    expect(await statement(half, { op: 'view-properties', line: detail, set: { scale: [2, 1] } })).toContain('.scale(2, 1)');
  });
});

describe('deleting', () => {
  it('a section takes its detail and every dimension of both', async () => {
    const section = lineOf(SECTIONED, 'sectionView(front)');
    expect(await DrawingEdit.analyze(SECTIONED, section)).toMatchObject({
      ok: true,
      kind: 'section-view',
      dependents: [
        { name: 'Bore', kind: 'annotation' },
        { name: 'b', kind: 'detail-view' },
        { name: 'Counterbore', kind: 'annotation' },
      ],
    });
    const result = await edit(SECTIONED, { op: 'delete', line: section });
    expect(result.newCode).not.toContain('sectionView(front)');
    expect(result.newCode).not.toContain('detailView(a)');
    expect(result.newCode).not.toContain('diameter(');
    // The statements a drawing is made of stay imported; what only the deleted ones called goes.
    expect(result.newCode.split('\n')[0]).toBe(`import { drawing, sheet, view, projectedView, sectionView, detailView, dimension } from 'fluidcad/drawing';`);
    expect(result.newCode).not.toContain(`fluidcad/filters`);
    expect(result.newCode).toContain(`projectedView(front, 'below').at(0, 110);`);
  });

  it('a detail goes with its own dimensions only', async () => {
    const detail = lineOf(SECTIONED, 'detailView(a)');
    expect(await DrawingEdit.analyze(SECTIONED, detail)).toMatchObject({ ok: true, kind: 'detail-view', dependents: [{ name: 'Counterbore', kind: 'annotation' }] });
  });

  it('the parent of a section takes all of it', async () => {
    const analysis = await DrawingEdit.analyze(SECTIONED, 7);
    expect(analysis.ok && analysis.dependents.map((dependent) => dependent.kind)).toEqual(['projected-view', 'section-view', 'annotation', 'detail-view', 'annotation']);
  });
});

describe('a view of a kind this file does not know', () => {
  const FUTURE = PLAIN
    .replace('projectedView }', 'projectedView, brokenOutView, dimension }')
    .replace(`  view(block, 'top').name('Top').at(300, 200);`, `  const aux = brokenOutView(front).along([1, 1]);\n  dimension(aux.feature('Body').endEdges());`);

  it('is still moved, named as a view and deleted with what measures it', async () => {
    expect(await statement(FUTURE, { op: 'move-view', line: 8, at: [200, 100] })).toBe(`const aux = brokenOutView(front).along([1, 1]).at(200, 100);`);
    expect(await DrawingEdit.analyze(FUTURE, 8)).toMatchObject({ ok: true, kind: 'view', dependents: [{ kind: 'annotation' }] });
    // Nothing is known of what it has without a call: a value is written as it is given.
    expect(await statement(FUTURE, { op: 'view-properties', line: 8, set: { hiddenLines: true } })).toContain('.hiddenLines(true)');
  });

  it('a section of it is inserted after what is written about it', async () => {
    const result = await edit(FUTURE, { op: 'insert-section-view', parentLine: 8, through: [{ at: [0, 0] }] });
    expect(result.newCode.split('\n')[result.line! - 2]).toBe(`  dimension(aux.feature('Body').endEdges());`);
  });
});

describe('the kinds of section', () => {
  const section = lineOf(SECTIONED, 'sectionView(front)');
  const two = SECTIONED.replace(`.through(front.feature('Bore').internalFaces()).vertical()`, `.through([0, -10], [0, 40])`);
  const three = SECTIONED.replace(`.through(front.feature('Bore').internalFaces()).vertical()`, `.through([0, 40], [0, 0], [28, -28])`);

  it('inserts an offset section: the points it passes through, stepped, and the way its line runs', async () => {
    expect(await statement(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ reference: "feature('Bore').internalFaces()" }, { at: [80, 18] }, { at: [90, -18] }], stepped: true, direction: 'horizontal', label: 'A' }))
      .toBe(`const section1 = sectionView(front).through(front.feature('Bore').internalFaces(), [80, 18], [90, -18]).stepped().horizontal().label('A').name('Section view 1');`);
    // Upright unless told, and said.
    expect(await statement(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [0, 0] }, { at: [10, 20] }], stepped: true }))
      .toBe(`const section1 = sectionView(front).through([0, 0], [10, 20]).stepped().vertical().name('Section view 1');`);
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [0, 0] }, { at: [1, 1] }, { at: [2, 5] }] })).toContain('say stepped');
    expect(await refusal(PLAIN, { op: 'insert-section-view', parentLine: 6, through: [{ at: [0, 0] }], stepped: true })).toContain('two points or more');
  });

  it('a full section becomes a half one and back; the half that cuts is chosen', async () => {
    const half = await edit(SECTIONED, { op: 'view-properties', line: section, set: { kind: 'half' } });
    expect(half.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical().half();`);
    const start = await edit(half.newCode, { op: 'view-properties', line: section, set: { half: 'start' } });
    expect(start.newCode.split('\n')[section - 1]).toContain(`.vertical().half('start');`);
    const end = await edit(start.newCode, { op: 'view-properties', line: section, set: { half: 'end' } });
    expect(end.newCode).toBe(half.newCode);
    const full = await edit(start.newCode, { op: 'view-properties', line: section, set: { kind: 'full' } });
    expect(full.newCode).toBe(SECTIONED);
    expect(await refusal(SECTIONED, { op: 'view-properties', line: section, set: { half: 'start' } })).toContain('only a half section has a half');
    expect(await refusal(three, { op: 'view-properties', line: section, set: { kind: 'half' } })).toContain('one point or two, and this line has 3');
  });

  it('two points are stepped through, or the line itself: the direction comes and goes with the kind', async () => {
    const offset = await edit(two, { op: 'view-properties', line: section, set: { kind: 'offset', direction: 'horizontal' } });
    expect(offset.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, -10], [0, 40]).stepped().horizontal();`);
    const back = await edit(offset.newCode, { op: 'view-properties', line: section, set: { kind: 'full' } });
    expect(back.newCode).toBe(two);
    expect(await refusal(SECTIONED, { op: 'view-properties', line: section, set: { kind: 'offset' } })).toContain('two points or more');
    expect(await refusal(two, { op: 'view-properties', line: section, set: { kind: 'unfolded' } })).toContain('three points or more');
    expect(await refusal(two, { op: 'view-properties', line: section, set: { kind: 'jogged' as never } })).toContain("'full', 'half', 'offset' or 'unfolded'");
    expect(await refusal(PLAIN, { op: 'view-properties', line: 6, set: { kind: 'half' } })).toContain('only a section view');
  });

  it('three points are unfolded or stepped through', async () => {
    const unfolded = await edit(three, { op: 'view-properties', line: section, set: { kind: 'unfolded' } });
    expect(unfolded.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, 40], [0, 0], [28, -28]).unfolded();`);
    const stepped = await edit(unfolded.newCode, { op: 'view-properties', line: section, set: { kind: 'offset' } });
    expect(stepped.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, 40], [0, 0], [28, -28]).stepped();`);
    const level = await edit(stepped.newCode, { op: 'view-properties', line: section, set: { direction: 'horizontal' } });
    expect(level.newCode.split('\n')[section - 1]).toContain(`.stepped().horizontal();`);
    // A point of a stepped line is moved without losing the direction it steps along.
    const moved = await edit(level.newCode, { op: 'view-properties', line: section, set: { through: [null, { at: [5, 5] }, null] } });
    expect(moved.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, 40], [5, 5], [28, -28]).stepped().horizontal();`);
  });

  it('a point is added to the line and taken off it; the kind follows the points', async () => {
    const added = await edit(two, { op: 'view-properties', line: section, set: { addThrough: { point: { at: [30, 50] } } } });
    expect(added.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, -10], [0, 40], [30, 50]).stepped();`);
    const between = await edit(added.newCode, { op: 'view-properties', line: section, set: { addThrough: { index: 1, point: { reference: "feature('Bore').internalFaces(face().cylinder())" } } } });
    expect(between.newCode.split('\n')[section - 1]).toContain(`.through([0, -10], front.feature('Bore').internalFaces(face().cylinder()), [0, 40], [30, 50]).stepped();`);
    const fewer = await edit(added.newCode, { op: 'view-properties', line: section, set: { removeThrough: 2 } });
    expect(fewer.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, -10], [0, 40]).stepped();`);
    const one = await edit(fewer.newCode, { op: 'view-properties', line: section, set: { removeThrough: 0 } });
    expect(one.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, 40]);`);
    // An unfolded line left with two points is the line between them.
    const unfolded = three.replace(`[28, -28])`, `[28, -28]).unfolded()`);
    const straight = await edit(unfolded, { op: 'view-properties', line: section, set: { removeThrough: 1 } });
    expect(straight.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, 40], [28, -28]);`);
    // One point with its direction, a second given: the two say the way.
    const second = await edit(SECTIONED, { op: 'view-properties', line: section, set: { addThrough: { point: { at: [20, 40] } } } });
    expect(second.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through(front.feature('Bore').internalFaces(), [20, 40]);`);
    expect(await refusal(SECTIONED, { op: 'view-properties', line: section, set: { removeThrough: 0 } })).toContain('one point at the least');
    expect(await refusal(two, { op: 'view-properties', line: section, set: { removeThrough: 2 } })).toContain('no point 3');
    expect(await refusal(two, { op: 'view-properties', line: section, set: { addThrough: { point: { at: [1, 1] } }, removeThrough: 0 } })).toContain('one of the three at a time');
  });

  it("cuts where the part's section() does, and leaves it for a line of its own", async () => {
    const named = await edit(SECTIONED, { op: 'view-properties', line: section, set: { section: 'Middle' } });
    expect(named.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).section('Middle');`);
    expect(await refusal(named.newCode, { op: 'view-properties', line: section, set: { kind: 'half' } })).toContain("cuts where the part's section() is");
    expect(await refusal(named.newCode, { op: 'view-properties', line: section, set: { section: null } })).toContain('needs a line of its own');
    const own = await edit(named.newCode, { op: 'view-properties', line: section, set: { section: null, through: [{ at: [0, -10] }, { at: [0, 40] }] } });
    expect(own.newCode.split('\n')[section - 1]).toBe(`  const a = sectionView(front).through([0, -10], [0, 40]);`);
    expect(await refusal(SECTIONED, { op: 'view-properties', line: section, set: { section: 'Middle', kind: 'half' } })).toContain('one or the other');
  });
});

describe('an auxiliary view', () => {
  const AUX = PLAIN
    .replace('projectedView }', 'projectedView, auxiliaryView }')
    .replace(`  view(block, 'top').name('Top').at(300, 200);`, `  const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3));`);

  it('is inserted folded about a referenced edge, or about two points', async () => {
    const result = await edit(PLAIN, { op: 'insert-auxiliary-view', parentLine: 6, edge: [{ reference: "feature('Body').sideFaces(3)" }], flip: true, at: [60, 200] });
    expect(result.newCode.split('\n')[result.line! - 1]).toBe(`  const auxiliary1 = auxiliaryView(front, front.feature('Body').sideFaces(3)).flip().name('Auxiliary view 1').at(60, 200);`);
    expect(result.newCode).toMatch(/import \{[^}]*\bauxiliaryView\b[^}]*\} from 'fluidcad\/drawing';/);
    expect(await statement(PLAIN, { op: 'insert-auxiliary-view', parentLine: 6, edge: [{ at: [58, 12] }, { at: [40, 30] }], aligned: false, at: [60, 200] }))
      .toBe(`const auxiliary1 = auxiliaryView(front, [58, 12], [40, 30]).name('Auxiliary view 1').aligned(false).at(60, 200);`);
    expect(await refusal(PLAIN, { op: 'insert-auxiliary-view', parentLine: 6, edge: [{ at: [58, 12] }] })).toContain('one point is no edge');
  });

  it('is a row of its own kind, flipped, freed and lined up again as a section is', async () => {
    expect(await DrawingEdit.analyze(AUX, 8)).toMatchObject({ ok: true, kind: 'auxiliary-view' });
    expect(await statement(AUX, { op: 'view-properties', line: 8, set: { flip: true } })).toBe(`const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3)).flip();`);
    expect(await statement(AUX, { op: 'align-view', line: 8, aligned: false, at: [10, 20] })).toBe(`const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3)).aligned(false).at(10, 20);`);
    // What it has without a call is its parent's: the scale it is told is dropped when it is the parent's own.
    expect(await statement(AUX, { op: 'view-properties', line: 8, set: { scale: [1, 2] } })).toBe(`const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3));`);
  });
});

describe('a crop and breaks, on any view', () => {
  it('a view is cropped to a rectangle or a circle, its boundary drawn or not, and the crop taken off', async () => {
    expect(await statement(PLAIN, { op: 'view-properties', line: 8, set: { crop: { from: [66, 14], to: [-12, -64] } } }))
      .toBe(`view(block, 'top').name('Top').at(300, 200).crop({ from: [66, 14], to: [-12, -64] });`);
    const circle = await edit(PLAIN, { op: 'view-properties', line: 8, set: { crop: { center: [20, 0], radius: 24, boundary: true } } });
    expect(circle.newCode.split('\n')[7]).toBe(`  view(block, 'top').name('Top').at(300, 200).crop({ center: [20, 0], radius: 24 }, { boundary: true });`);
    // Resized: what the statement says of the boundary stays.
    const resized = await edit(circle.newCode, { op: 'view-properties', line: 8, set: { crop: { center: [20, 0], radius: 30.5 } } });
    expect(resized.newCode.split('\n')[7]).toContain(`.crop({ center: [20, 0], radius: 30.5 }, { boundary: true });`);
    const plain = await edit(resized.newCode, { op: 'view-properties', line: 8, set: { cropBoundary: false } });
    expect(plain.newCode.split('\n')[7]).toContain(`.crop({ center: [20, 0], radius: 30.5 });`);
    const drawn = await edit(plain.newCode, { op: 'view-properties', line: 8, set: { cropBoundary: true } });
    expect(drawn.newCode).toBe(resized.newCode);
    const off = await edit(drawn.newCode, { op: 'view-properties', line: 8, set: { crop: null } });
    expect(off.newCode).toBe(PLAIN);
    expect(await refusal(PLAIN, { op: 'view-properties', line: 8, set: { cropBoundary: true } })).toContain('not cropped');
    expect(await refusal(PLAIN, { op: 'view-properties', line: 8, set: { crop: { from: [0, 0], to: [0, 10] } } })).toContain('a crop is a circle');
  });

  it('breaks are added, each changed and taken off by its place', async () => {
    const one = await edit(PLAIN, { op: 'view-properties', line: 6, set: { addBreak: { from: 240, to: 60 } } });
    expect(one.newCode.split('\n')[5]).toBe(`  const front = view(block, 'front').at(120, 170).scale(1, 2).break({ from: 60, to: 240 });`);
    const two = await edit(one.newCode, { op: 'view-properties', line: 6, set: { addBreak: { from: 5, to: 25, direction: 'vertical', gap: 4 } } });
    expect(two.newCode.split('\n')[5]).toContain(`.break({ from: 60, to: 240 }).break({ from: 5, to: 25, direction: 'vertical', gap: 4 });`);
    const first = await edit(two.newCode, { op: 'view-properties', line: 6, set: { setBreak: { index: 0, value: { from: 70, to: 240, direction: 'horizontal', gap: 10 } } } });
    expect(first.newCode.split('\n')[5]).toContain(`.break({ from: 70, to: 240, gap: 10 }).break({ from: 5, to: 25, direction: 'vertical', gap: 4 });`);
    const second = await edit(first.newCode, { op: 'view-properties', line: 6, set: { removeBreak: 1 } });
    expect(second.newCode.split('\n')[5]).toBe(`  const front = view(block, 'front').at(120, 170).scale(1, 2).break({ from: 70, to: 240, gap: 10 });`);
    const none = await edit(second.newCode, { op: 'view-properties', line: 6, set: { removeBreak: 0 } });
    expect(none.newCode).toBe(PLAIN);
    expect(await refusal(one.newCode, { op: 'view-properties', line: 6, set: { removeBreak: 1 } })).toContain('no break 2');
    expect(await refusal(one.newCode, { op: 'view-properties', line: 6, set: { setBreak: { index: 3, value: { from: 1, to: 2 } } } })).toContain('no break 4');
    expect(await refusal(PLAIN, { op: 'view-properties', line: 6, set: { addBreak: { from: 1, to: 1 } } })).toContain('a break is { from, to, direction, gap }');
  });
});

describe('a rectangular detail', () => {
  const detail = lineOf(SECTIONED, 'detailView(a)');

  it('is inserted by its two corners', async () => {
    expect(await statement(PLAIN, { op: 'insert-detail-view', parentLine: 6, rectangle: [{ at: [34, 8] }, { at: [64, 34] }], at: [325, 130], label: 'B' }))
      .toBe(`const detail1 = detailView(front).rectangle([34, 8], [64, 34]).label('B').name('Detail view 1').at(325, 130);`);
    expect(await refusal(PLAIN, { op: 'insert-detail-view', parentLine: 6, rectangle: [{ at: [34, 8] }, { at: [64, 34] }], radius: 3 })).toContain('not both');
  });

  it('a circle becomes a rectangle and back; a corner is moved by itself', async () => {
    const square = await edit(SECTIONED, { op: 'view-properties', line: detail, set: { rectangle: [{ at: [-10, 0] }, { at: [10, 14] }] } });
    expect(square.newCode.split('\n')[detail - 1]).toBe(`  const b = detailView(a).at(330, 150).rectangle([-10, 0], [10, 14]);`);
    const moved = await edit(square.newCode, { op: 'view-properties', line: detail, set: { rectangle: [null, { at: [12, 16] }] } });
    expect(moved.newCode.split('\n')[detail - 1]).toBe(`  const b = detailView(a).at(330, 150).rectangle([-10, 0], [12, 16]);`);
    const round = await edit(moved.newCode, { op: 'view-properties', line: detail, set: { center: { at: [0, 8] }, radius: 12 } });
    expect(round.newCode.split('\n')[detail - 1]).toBe(`  const b = detailView(a).at(330, 150).circle([0, 8], 12);`);
    expect(await refusal(SECTIONED, { op: 'view-properties', line: detail, set: { rectangle: [null, { at: [12, 16] }] } })).toContain('no rectangle yet');
    expect(await refusal(PLAIN, { op: 'view-properties', line: 6, set: { rectangle: [{ at: [0, 0] }, { at: [1, 1] }] } })).toContain('only a detail view');
  });
});

describe('an annotation of a section', () => {
  it('goes after the section\'s own annotations, not after its detail\'s', async () => {
    const section = lineOf(SECTIONED, 'sectionView(front)');
    const result = await edit(SECTIONED, { op: 'insert-annotation', callee: 'dimension', viewLine: section, references: ["feature('Body').startFaces()", "feature('Body').endFaces()"] });
    const lines = result.newCode.split('\n');
    expect(lines[result.line! - 1]).toBe(`  dimension(a.feature('Body').startFaces(), a.feature('Body').endFaces());`);
    expect(lines[result.line! - 2]).toBe(`  diameter(a.feature('Bore').internalFaces(face().cylinder())).name('Bore');`);
  });

  it('a dimension of the parent does not count the section as one of its annotations', async () => {
    const result = await edit(SECTIONED, { op: 'insert-annotation', callee: 'dimension', viewLine: 7, references: ["feature('Body').endEdges()"] });
    const lines = result.newCode.split('\n');
    // No annotation of the front view yet: it goes at the end of the sheet.
    expect(lines[result.line! - 1]).toBe(`  dimension(front.feature('Body').endEdges());`);
    expect(lines[result.line! - 2]).toBe(`  diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');`);
  });
});
