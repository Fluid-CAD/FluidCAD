// The reads other files make of one `param()` or `property()` declaration —
// `insert()` overrides by label, `.properties.<name>` off the definition or
// an instance of it, and an imported top-level variable — and the two
// rewrites the parameters panel needs of them: following a rename, and
// standing the declaration's value in for them when it goes.

import { describe, it, expect } from 'vitest';
import { DeclarationUsages, type DeclarationRef } from '../src/declaration-usages.ts';

const PLATE_WIDTH: DeclarationRef = {
  kind: 'param',
  key: 'Width',
  filePath: '/ws/parts/plate.part.js',
  variable: 'width',
  variableExport: null,
  definition: { localName: 'plate', exportName: 'plate' },
};

const POCKET: DeclarationRef = {
  kind: 'property',
  key: 'pocketDiameter',
  filePath: '/ws/parts/housing.part.js',
  variable: null,
  variableExport: null,
  definition: { localName: 'housing', exportName: 'housing' },
};

const SHARED_WIDTH: DeclarationRef = {
  kind: 'param',
  key: 'Width',
  filePath: '/ws/shared.fluid.js',
  variable: 'width',
  variableExport: 'width',
  definition: null,
};

const ASSEMBLY = '/ws/frame.assembly.js';

const OVERRIDES = [
  `import { assembly, insert } from 'fluidcad/core';`,
  `import { plate } from './parts/plate.part.js';`,
  `import { plate as other } from './other/plate.part';`,
  ``,
  `const a = insert(plate, { Width: 120, Depth: 40 }).grounded();`,
  `insert(plate, { 'Width': 60 });`,
  `insert(plate, { Width });`,
  `insert(other, { Width: 1 });`,
  ``,
].join('\n');

describe('DeclarationUsages — insert() overrides of a parameter', () => {
  it('finds the entries keyed by the label on inserts of the definition, however the key is spelled', async () => {
    const usages = await DeclarationUsages.of(OVERRIDES, ASSEMBLY, PLATE_WIDTH);
    const sites = usages.sites();
    expect(sites.map((s) => s.kind)).toEqual(['override', 'override', 'override']);
    expect(sites.map((s) => s.kind === 'override' && s.entry.startPosition.row + 1)).toEqual([5, 6, 7]);
  });

  it('renames the key, quoting a label that is no identifier, and expands a shorthand', async () => {
    const result = await DeclarationUsages.apply(OVERRIDES, ASSEMBLY, {
      action: 'rename', declaration: PLATE_WIDTH, newKey: 'Overall width', newVariable: 'overallWidth', newVariableExport: null,
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`insert(plate, { 'Overall width': 120, Depth: 40 }).grounded();`);
    expect(result.newCode).toContain(`insert(plate, { 'Overall width': 60 });`);
    expect(result.newCode).toContain(`insert(plate, { 'Overall width': Width });`);
    expect(result.newCode).toContain(`insert(other, { Width: 1 });`);
  });

  it('drops the entries on a delete, the whole argument when it empties', async () => {
    const result = await DeclarationUsages.apply(OVERRIDES, ASSEMBLY, {
      action: 'inline', declaration: PLATE_WIDTH, expression: '100', portable: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`const a = insert(plate, { Depth: 40 }).grounded();`);
    expect(result.newCode).toContain(`insert(plate);\ninsert(plate);\ninsert(other, { Width: 1 });`);
  });

  it('drops overrides even when the default cannot travel — nothing is inlined for them', async () => {
    const result = await DeclarationUsages.apply(OVERRIDES, ASSEMBLY, {
      action: 'inline', declaration: PLATE_WIDTH, expression: 'base * 2', portable: false,
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).not.toContain('Width: 120');
  });

  it('leaves a file that imports the definition from somewhere else alone', async () => {
    const elsewhere = OVERRIDES.replace(`./parts/plate.part.js`, `./plate.part.js`);
    const usages = await DeclarationUsages.of(elsewhere, ASSEMBLY, PLATE_WIDTH);
    expect(usages.sites()).toEqual([]);
  });
});

const READS = [
  `import { assembly, insert, extrude } from 'fluidcad/core';`,
  `import { housing } from './parts/housing.part.js';`,
  `import { plate } from './parts/plate.part.js';`,
  ``,
  `const wide = insert(housing, { Width: 100 }).grounded();`,
  `insert(plate, { Width: wide.properties.pocketDiameter - 0.4 });`,
  `const gap = housing.properties.pocketDiameter;`,
  `extrude(wide.instance(2).properties.pocketDiameter * 2);`,
  `const p = insert(plate); p.properties.pocketDiameter;`,
  ``,
].join('\n');

describe('DeclarationUsages — .properties reads of a property', () => {
  it('finds reads off the definition and off instances of it, not off another part', async () => {
    const usages = await DeclarationUsages.of(READS, ASSEMBLY, POCKET);
    expect(usages.sites().map((s) => s.kind === 'read' && s.member.startPosition.row + 1)).toEqual([6, 7, 8]);
  });

  it('renames the property in every read', async () => {
    const result = await DeclarationUsages.apply(READS, ASSEMBLY, {
      action: 'rename', declaration: POCKET, newKey: 'pocketDia', newVariable: null, newVariableExport: null,
    });
    expect(result.newCode).toContain(`insert(plate, { Width: wide.properties.pocketDia - 0.4 });`);
    expect(result.newCode).toContain(`const gap = housing.properties.pocketDia;`);
    expect(result.newCode).toContain(`extrude(wide.instance(2).properties.pocketDia * 2);`);
    expect(result.newCode).toContain(`p.properties.pocketDiameter;`);
  });

  it('stands a portable value in for every read, parenthesized where an operator would bind into it', async () => {
    const result = await DeclarationUsages.apply(READS, ASSEMBLY, {
      action: 'inline', declaration: POCKET, expression: '92 - 8', portable: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`insert(plate, { Width: (92 - 8) - 0.4 });`);
    expect(result.newCode).toContain(`const gap = 92 - 8;`);
    expect(result.newCode).toContain(`extrude((92 - 8) * 2);`);
  });

  it('refuses to inline a value that only means something in its own file, naming the reads', async () => {
    const result = await DeclarationUsages.apply(READS, ASSEMBLY, {
      action: 'inline', declaration: POCKET, expression: 'width - 2 * wall', portable: false,
    });
    expect(result.error).toContain('only means something in its own file');
    expect(result.error).toContain('lines 6, 7, 8');
    expect(result.newCode).toBe(READS);
  });
});

const IMPORTED = [
  `import { part, extrude } from 'fluidcad/core';`,
  `import { width, depth } from './shared.fluid.js';`,
  ``,
  `export const p = part('P', () => {`,
  `  extrude(width + depth);`,
  `  const dims = { width };`,
  `});`,
  ``,
].join('\n');

describe('DeclarationUsages — an imported top-level variable', () => {
  it('renames the specifier and every read of its local name', async () => {
    const result = await DeclarationUsages.apply(IMPORTED, ASSEMBLY, {
      action: 'rename', declaration: SHARED_WIDTH, newKey: 'Span', newVariable: 'span', newVariableExport: 'span',
    });
    expect(result.newCode).toContain(`import { span, depth } from './shared.fluid.js';`);
    expect(result.newCode).toContain(`extrude(span + depth);`);
    expect(result.newCode).toContain(`const dims = { width: span };`);
  });

  it('keeps an aliased import, and a local name the file already uses, by aliasing the new export', async () => {
    const aliased = IMPORTED.replace(`import { width, depth }`, `import { width as w, depth }`)
      .replace(`extrude(width + depth)`, `extrude(w + depth)`).replace(`{ width }`, `{ w }`);
    const kept = await DeclarationUsages.apply(aliased, ASSEMBLY, {
      action: 'rename', declaration: SHARED_WIDTH, newKey: 'Span', newVariable: 'span', newVariableExport: 'span',
    });
    expect(kept.newCode).toContain(`import { span as w, depth } from './shared.fluid.js';`);
    expect(kept.newCode).toContain(`extrude(w + depth);`);

    const taken = IMPORTED.replace(`  extrude(width + depth);`, `  const span = 1;\n  extrude(width + depth + span);`);
    const result = await DeclarationUsages.apply(taken, ASSEMBLY, {
      action: 'rename', declaration: SHARED_WIDTH, newKey: 'Span', newVariable: 'span', newVariableExport: 'span',
    });
    expect(result.newCode).toContain(`import { span as width, depth } from './shared.fluid.js';`);
    expect(result.newCode).toContain(`extrude(width + depth + span);`);
  });

  it('inlines the value and drops the specifier — the whole import when it was alone', async () => {
    const result = await DeclarationUsages.apply(IMPORTED, ASSEMBLY, {
      action: 'inline', declaration: SHARED_WIDTH, expression: '100', portable: true,
    });
    expect(result.newCode).toContain(`import { depth } from './shared.fluid.js';`);
    expect(result.newCode).toContain(`extrude(100 + depth);`);
    expect(result.newCode).toContain(`const dims = { width: 100 };`);

    const alone = IMPORTED.replace(`import { width, depth }`, `import { width }`).replace(`width + depth`, `width`);
    const gone = await DeclarationUsages.apply(alone, ASSEMBLY, {
      action: 'inline', declaration: SHARED_WIDTH, expression: '100', portable: true,
    });
    expect(gone.newCode).toBe([
      `import { part, extrude } from 'fluidcad/core';`,
      ``,
      `export const p = part('P', () => {`,
      `  extrude(100);`,
      `  const dims = { width: 100 };`,
      `});`,
      ``,
    ].join('\n'));
  });

  it('drops the braces of a sole named specifier beside a default import', async () => {
    const withDefault = IMPORTED.replace(`import { width, depth }`, `import shared, { width }`).replace(`width + depth`, `width + shared.depth`);
    const result = await DeclarationUsages.apply(withDefault, ASSEMBLY, {
      action: 'inline', declaration: SHARED_WIDTH, expression: '100', portable: true,
    });
    expect(result.newCode).toContain(`import shared from './shared.fluid.js';`);
    expect(result.newCode).toContain(`extrude(100 + shared.depth);`);
  });

  it('parenthesizes a compound value used as an object or a callee, never as an index', async () => {
    const shapes = IMPORTED.replace(`  extrude(width + depth);`, `  extrude(width[0] + arr[width] + width.toFixed(1));`);
    const result = await DeclarationUsages.apply(shapes, ASSEMBLY, {
      action: 'inline', declaration: SHARED_WIDTH, expression: 'a + b', portable: true,
    });
    expect(result.newCode).toContain(`extrude((a + b)[0] + arr[a + b] + (a + b).toFixed(1));`);
  });

  it('does not touch a same-named import from another module, or a shadowing local', async () => {
    const shadowed = IMPORTED.replace(`  const dims = { width };`, `  const inner = (width) => width * 2;`);
    const result = await DeclarationUsages.apply(shadowed, ASSEMBLY, {
      action: 'inline', declaration: SHARED_WIDTH, expression: '100', portable: true,
    });
    expect(result.newCode).toContain(`extrude(100 + depth);`);
    expect(result.newCode).toContain(`const inner = (width) => width * 2;`);
  });
});

// A drawing's references to a part's geometry: `<view>.feature('<name>')`
// and `<view>.exposed('<name>')`, followed from the view to the model it
// shows and through the model's import to the declaring file.

const BOSS: DeclarationRef = {
  kind: 'feature',
  key: 'Boss',
  filePath: '/ws/parts/plate.part.js',
  variable: null,
  variableExport: null,
  definition: { localName: 'plate', exportName: 'plate' },
};

const BORE: DeclarationRef = { ...BOSS, kind: 'exposure', key: 'bore' };

const DRAWING = '/ws/plate.drawing.js';

const SHEET = [
  `import { drawing, sheet, view, projectedView, dimension, diameter } from 'fluidcad/drawing';`,
  `import { plate } from './parts/plate.part.js';`,
  `import { cover } from './parts/cover.part.js';`,
  ``,
  `export const plateDrawing = drawing('Plate', () => {`,
  `  sheet('A4');`,
  `  const front = view(plate, 'front').name('View 1').at(45, 146).scale(2, 1);`,
  `  const side = projectedView(front, 'right').name('Projected view 2').at(250, 146);`,
  `  const below = projectedView(side, 'below');`,
  `  const lid = view(cover, 'front').at(45, 40);`,
  `  dimension(front.feature('Base').startEdges(), front.feature('Boss').endEdges()).labelAt(12, 0);`,
  `  diameter(side.feature("Boss").sideFaces());`,
  `  diameter(below.feature('Boss').sideFaces());`,
  `  diameter(lid.feature('Boss').sideFaces());`,
  `  diameter(view(plate, 'top').at(120, 40).feature('Boss').sideFaces());`,
  `  diameter(front.exposed('bore'));`,
  `});`,
  ``,
].join('\n');

const referenceLines = (sites: { kind: string; name?: { startPosition: { row: number } } }[]) =>
  sites.map((site) => site.kind === 'reference' && site.name!.startPosition.row + 1);

describe('DeclarationUsages — a drawing\'s references to a feature', () => {
  it('finds feature() on a view variable, down a chain of projected views and on the view call itself', async () => {
    const sites = (await DeclarationUsages.of(SHEET, DRAWING, BOSS)).sites();
    expect(sites.map((s) => s.kind)).toEqual(['reference', 'reference', 'reference', 'reference']);
    expect(referenceLines(sites)).toEqual([11, 12, 13, 15]);
  });

  it('renames them in the quotes they are written in, leaving the view of another part and other names alone', async () => {
    const result = await DeclarationUsages.apply(SHEET, DRAWING, {
      action: 'rename', declaration: BOSS, newKey: `Lug's boss`, newVariable: null, newVariableExport: null,
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`dimension(front.feature('Base').startEdges(), front.feature('Lug\\'s boss').endEdges()).labelAt(12, 0);`);
    expect(result.newCode).toContain(`diameter(side.feature("Lug's boss").sideFaces());`);
    expect(result.newCode).toContain(`diameter(below.feature('Lug\\'s boss').sideFaces());`);
    expect(result.newCode).toContain(`diameter(view(plate, 'top').at(120, 40).feature('Lug\\'s boss').sideFaces());`);
    // The cover has a Boss of its own, in its own file.
    expect(result.newCode).toContain(`diameter(lid.feature('Boss').sideFaces());`);
    expect(result.newCode).toContain(`diameter(front.exposed('bore'));`);
  });

  it('follows an auxiliary view to the model of the view it is folded from', async () => {
    const folded = SHEET
      .replace(`view, projectedView,`, `view, projectedView, auxiliaryView,`)
      .replace(`  diameter(front.exposed('bore'));`, [
        `  const aux = auxiliaryView(front, front.feature('Boss').sideFaces());`,
        `  diameter(aux.feature('Boss').sideFaces());`,
        `  diameter(auxiliaryView(lid, [0, 0], [1, 1]).feature('Boss').sideFaces());`,
      ].join('\n'));
    const lines = referenceLines((await DeclarationUsages.of(folded, DRAWING, BOSS)).sites());
    const written = folded.split('\n');
    // The reference the view is folded about, and the one written about it; the cover's view shows another model.
    expect(lines.filter((line) => written[line - 1].includes('aux'))).toHaveLength(2);
    expect(lines.some((line) => written[line - 1].includes('auxiliaryView(lid'))).toBe(false);
  });

  it('follows a section and a detail view to the model of the view they are made from', async () => {
    const cut = SHEET
      .replace(`view, projectedView,`, `view, projectedView, sectionView, detailView,`)
      .replace(`  diameter(front.exposed('bore'));`, [
        `  const a = sectionView(front).through(front.feature('Boss').sideFaces()).vertical();`,
        `  const b = detailView(a).circle([0, 4], 6);`,
        `  diameter(b.feature('Boss').sideFaces());`,
        `  diameter(detailView(lid).circle([0, 0], 5).feature('Boss').sideFaces());`,
      ].join('\n'));
    // The reference in the section's own .through(), and the one on the detail of it; the cover's detail shows another model.
    expect(referenceLines((await DeclarationUsages.of(cut, DRAWING, BOSS)).sites())).toEqual([11, 12, 13, 15, 16, 18]);
  });

  it('matches the part by the name it is exported under, whatever the drawing calls it', async () => {
    const aliased = SHEET
      .replace(`import { plate } from`, `import { plate as base } from`)
      .replaceAll(`view(plate,`, `view(base,`);
    expect(referenceLines((await DeclarationUsages.of(aliased, DRAWING, BOSS)).sites())).toEqual([11, 12, 13, 15]);
    // Another part exported by the same file is another model.
    const sibling = SHEET.replace(`import { plate } from`, `import { bracket as plate } from`);
    expect((await DeclarationUsages.of(sibling, DRAWING, BOSS)).sites()).toEqual([]);
    expect((await DeclarationUsages.of(sibling, DRAWING, BOSS)).unresolved()).toEqual([]);
  });

  it('follows a const that only renames the part, and an engine function imported under another name', async () => {
    const code = [
      `import { view as show, projectedView as project } from 'fluidcad/drawing';`,
      `import { plate } from './parts/plate.part.js';`,
      `const model = plate;`,
      `const front = show(model, 'front');`,
      `project(front, 'right').feature('Boss');`,
      ``,
    ].join('\n');
    expect(referenceLines((await DeclarationUsages.of(code, DRAWING, BOSS)).sites())).toEqual([5]);
  });

  it('resolves the import from a drawing in a subfolder', async () => {
    const nested = SHEET
      .replace(`'./parts/plate.part.js'`, `'../parts/plate.part.js'`)
      .replace(`'./parts/cover.part.js'`, `'../parts/cover.part.js'`);
    expect(referenceLines((await DeclarationUsages.of(nested, '/ws/drawings/plate.drawing.js', BOSS)).sites()))
      .toEqual([11, 12, 13, 15]);
    // The same text beside the part reaches another file.
    expect((await DeclarationUsages.of(nested, '/ws/parts/sub/plate.drawing.js', BOSS)).sites()).toEqual([]);
  });

  it('follows a numbered label as it follows a written name', async () => {
    const code = SHEET.replaceAll(`feature('Boss')`, `feature('Extrude 2')`);
    const result = await DeclarationUsages.apply(code, DRAWING, {
      action: 'rename', declaration: { ...BOSS, key: 'Extrude 2' }, newKey: 'Boss', newVariable: null, newVariableExport: null,
    });
    expect(result.newCode).toContain(`front.feature('Boss').endEdges()`);
    expect(result.newCode).toContain(`diameter(below.feature('Boss').sideFaces());`);
    expect(result.newCode).toContain(`diameter(lid.feature('Extrude 2').sideFaces());`);
  });

  it('matches any import of the file for a feature outside every named definition', async () => {
    const loose: DeclarationRef = { ...BOSS, definition: null };
    expect(referenceLines((await DeclarationUsages.of(SHEET, DRAWING, loose)).sites())).toEqual([11, 12, 13, 15]);
  });

  it('follows exposed() for an exposure, and feature() for a feature, each alone', async () => {
    const sites = (await DeclarationUsages.of(SHEET, DRAWING, BORE)).sites();
    expect(referenceLines(sites)).toEqual([16]);
    const result = await DeclarationUsages.apply(SHEET, DRAWING, {
      action: 'rename', declaration: BORE, newKey: 'mainBore', newVariable: null, newVariableExport: null,
    });
    expect(result.newCode).toContain(`diameter(front.exposed('mainBore'));`);
    // A feature that happens to be called `bore` is not the exposure.
    const feature = SHEET.replace(`front.exposed('bore')`, `front.feature('bore')`);
    expect((await DeclarationUsages.of(feature, DRAWING, BORE)).sites()).toEqual([]);
  });

  it('reports what it cannot follow, and leaves it as written', async () => {
    const code = [
      `import { drawing, sheet, view, diameter } from 'fluidcad/drawing';`,
      `import { plate } from './parts/plate.part.js';`,
      `import { cover } from './parts/cover.part.js';`,
      `import { shared } from './views.js';`,
      ``,
      `const placed = (model) => view(model, 'front').at(10, 10);`,
      `function dimensioned(v, name) {`,
      `  diameter(v.feature('Boss'));`,
      `  diameter(v.feature(name));`,
      `}`,
      `export const d = drawing('Plate', () => {`,
      `  sheet('A4');`,
      `  const front = view(plate, 'front');`,
      `  let moving = view(plate, 'top');`,
      `  const which = 'Boss';`,
      `  diameter(front.feature(which));`,
      '  diameter(front.feature(`Boss`));',
      `  diameter(placed(plate).feature('Boss'));`,
      `  diameter(moving.feature('Boss'));`,
      `  diameter(shared.feature('Boss'));`,
      `  diameter(placed(plate).feature('Base'));`,
      `  diameter(view(cover, 'front').feature(which));`,
      `  diameter(front.feature('Boss'));`,
      `});`,
      ``,
    ].join('\n');
    const usages = await DeclarationUsages.of(code, DRAWING, BOSS);
    expect(referenceLines(usages.sites())).toEqual([23]);
    expect(usages.unresolved().map(({ line, reason }) => ({ line, reason }))).toEqual([
      { line: 8, reason: 'view' },
      { line: 9, reason: 'view' },
      { line: 16, reason: 'name' },
      { line: 17, reason: 'name' },
      { line: 18, reason: 'view' },
      { line: 19, reason: 'view' },
      { line: 20, reason: 'view' },
    ]);
    expect(usages.unresolved()[0].text).toBe(`v.feature('Boss')`);
    const result = await DeclarationUsages.apply(code, DRAWING, {
      action: 'rename', declaration: BOSS, newKey: 'Lug', newVariable: null, newVariableExport: null,
    });
    expect(result.newCode).toBe(code.replace(`diameter(front.feature('Boss'));\n});`, `diameter(front.feature('Lug'));\n});`));
  });

  it('reports nothing in a file that never imports the part\'s file', async () => {
    const code = [
      `import { view, diameter } from 'fluidcad/drawing';`,
      `import { cover } from './parts/cover.part.js';`,
      `const show = (v) => diameter(v.feature('Boss'));`,
      `show(view(cover, 'front'));`,
      ``,
    ].join('\n');
    const usages = await DeclarationUsages.of(code, DRAWING, BOSS);
    expect(usages.sites()).toEqual([]);
    expect(usages.unresolved()).toEqual([]);
  });

  it('takes feature() off something that is no view for nobody\'s reference', async () => {
    const code = [
      `import { insert } from 'fluidcad/core';`,
      `import { plate } from './parts/plate.part.js';`,
      `const a = insert(plate);`,
      `a.feature('Boss');`,
      ``,
    ].join('\n');
    const usages = await DeclarationUsages.of(code, '/ws/frame.assembly.js', BOSS);
    expect(usages.sites()).toEqual([]);
    expect(usages.unresolved()).toEqual([]);
  });
});
