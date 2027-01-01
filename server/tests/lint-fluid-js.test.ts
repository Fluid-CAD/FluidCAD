import { describe, it, expect } from 'vitest';
import { CONFIGURATIONS_AFTER_PARAM_MESSAGE, lintFluidJs, listEngineSymbols } from '../src/lint-fluid-js.ts';
import { CONFIGURATIONS_IN_PARAMS_FILE_MESSAGE } from '../src/global-params/lint.ts';
import { PartRules } from '../../lib/dist/index.js';
import * as core from '../../lib/dist/core/index.js';
import * as sheetMetalModule from '../../lib/dist/core/sheet-metal/index.js';
import * as drawingModule from '../../lib/dist/core/drawing/index.js';
import { DRAWING_UNIT_MESSAGE } from '../src/unit-lint.ts';
import { setDocumentUnit } from '../src/code-editor/index.ts';

describe('lintFluidJs', () => {
  it('reports every FluidCAD symbol used without an import', async () => {
    const code = [
      'sketch("xy", () => circle(50));',
      'extrude(20);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing.map((m) => m.symbol).sort()).toEqual(['circle', 'extrude', 'sketch']);
    expect(result.missing.every((m) => m.module === 'fluidcad/core')).toBe(true);
    expect(result.suggestion).toBe(
      'import { circle, extrude, sketch } from "fluidcad/core";',
    );
  });

  it('neither flags a .name() chain nor requires one — names are optional for MCP writers', async () => {
    const named = [
      'import { sketch, circle, extrude } from "fluidcad/core";',
      '',
      'sketch("xy", () => circle(50)).name("Profile");',
      'extrude(20).name("Base");',
      '',
    ].join('\n');
    const unnamed = named.replace('.name("Profile")', '').replace('.name("Base")', '');
    for (const code of [named, unnamed]) {
      const result = await lintFluidJs(code);
      expect(result.missing).toEqual([]);
      expect(result.diagnostics ?? []).toEqual([]);
    }
  });

  it('accepts the standard fluid.js with all imports present', async () => {
    const code = [
      'import { sketch, circle, extrude } from "fluidcad/core";',
      '',
      'sketch("xy", () => circle(50));',
      'extrude(20);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
    expect(result.suggestion).toBe('');
  });

  it('handles multi-line imports and renamed bindings', async () => {
    const code = [
      'import {',
      '  sketch,',
      '  extrude as ex,',
      '  circle,',
      '} from "fluidcad/core";',
      '',
      'sketch("xy", () => circle(50));',
      'ex(20);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('groups missing symbols by module in the suggestion', async () => {
    const code = [
      'sketch("xy", () => circle(60));',
      'const e = extrude(20);',
      'select(face().planar());',
      'fillet(2);',
      'coincident(c.end(), d.start());',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    const lines = result.suggestion.split('\n');
    expect(lines).toEqual([
      'import { coincident } from "fluidcad/constraints";',
      'import { circle, extrude, fillet, select, sketch } from "fluidcad/core";',
      'import { face } from "fluidcad/filters";',
    ]);
  });

  it('ignores method calls on existing objects (e.cut, etc.)', async () => {
    const code = [
      'import { sketch, circle, extrude } from "fluidcad/core";',
      '',
      'sketch("xy", () => circle(10));',
      'const e = extrude(5);',
      'e.endFaces();',     // `endFaces` is not in our table; safe anyway
      'e.cut(5);',         // `cut` IS in the table — but member access => skip
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('ignores object-key uses of symbol names', async () => {
    const code = [
      'import { sketch, circle, extrude, repeat } from "fluidcad/core";',
      '',
      'sketch("xy", () => circle(10));',
      'const e = extrude(5);',
      'repeat("linear", "x", { count: 4, offset: 20 }, e);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('skips strings and comments', async () => {
    const code = [
      'import { sketch, circle, extrude } from "fluidcad/core";',
      '',
      '// use extrude(30) to make a box',
      'const note = "line, ellipse, arc";',
      'sketch("xy", () => circle(10));',
      'extrude(5);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('treats top-level `const` declarations as bindings (shadowing)', async () => {
    const code = [
      'const sketch = 42;',
      'console.log(sketch);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('treats a name declared in a callback as a binding there, and only there', async () => {
    const code = [
      'import { part, sketch, point } from "fluidcad/core";',
      'part("Wheel", () => {',
      '  const axis = sketch("xy", () => { point([0, 0]); });',
      '  console.log(axis.geometries);',
      '});',
      'part("Other", (plane) => {',
      '  for (const [i, { edge }] of []) { edge(i); }',
      '  try { plane(); } catch (extrude) { extrude(); }',
      '  return axis;',
      '});',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    // `axis` on line 3 is the callback's own; on line 8 it is the FluidCAD one.
    expect(result.missing).toEqual([{ symbol: 'axis', module: 'fluidcad/core', line: 8, column: 9 }]);
  });

  it('treats the parameters of a function declaration as bindings inside it', async () => {
    const code = [
      'function area(sketch, { plane }, ...extrude) { return [sketch.geometries, plane, extrude]; }',
      'function* each(line) { yield line; }',
      'console.log(area, each);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([]);
  });

  it('still reports a symbol used outside the function declaration whose parameter has its name', async () => {
    const code = [
      'function area(sketch) { return sketch.geometries; }',
      'area(sketch("xy", () => {}));',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([{ symbol: 'sketch', module: 'fluidcad/core', line: 1, column: 5 }]);
  });

  it('records the first occurrence line/column for each missing symbol', async () => {
    const code = [
      '// line 0',
      'sketch("xy", () => circle(10));',  // line 1
      '',
      'sketch("xy", () => circle(5));',   // line 3 — same symbol, ignore
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toHaveLength(2);
    const sketch = result.missing.find((m) => m.symbol === 'sketch')!;
    expect(sketch.line).toBe(1);
    expect(sketch.column).toBe(0);
  });
});

describe('lintFluidJs — unit symbols', () => {
  it('reports unit() without its import, from fluidcad/core', async () => {
    const result = await lintFluidJs(`unit('in');\n`);
    expect(result.missing).toEqual([{ symbol: 'unit', module: 'fluidcad/core', line: 0, column: 0 }]);
    expect(result.suggestion).toBe(`import { unit } from "fluidcad/core";`);
  });

  it('reports the conversion helpers only when they are called', async () => {
    const code = [
      `import { extrude, sketch, circle } from 'fluidcad/core';`,
      `sketch('xy', () => { circle(mm(3.2)); });`,
      `extrude(inch(1));`,
      `const scale = (m) => m * 2;`,
      `const cm = 10;`,
      `let ft;`,
      `extrude(cm + scale(ft));`,
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing.map((m) => m.symbol)).toEqual(['inch', 'mm']);
    expect(result.suggestion).toBe(`import { inch, mm } from "fluidcad/units";`);
  });
});

describe('lintFluidJs — unit() placement diagnostics', () => {
  const header = `import { unit, sketch, rect, extrude, part } from 'fluidcad/core';`;

  it('is clean for a well-placed unit()', async () => {
    const result = await lintFluidJs(
      `${header}\nunit('in');\nconst w = 4;\nsketch('xy', () => { rect(w, 2); });\nextrude(1);\n`,
      { filePath: '/ws/bracket.fluid.js' },
    );
    expect(result.diagnostics).toEqual([]);
  });

  it('accepts every alias the project config does', async () => {
    const result = await lintFluidJs(`${header}\nunit("Inches");\n`);
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects unit() in an assembly file, wherever it sits', async () => {
    const result = await lintFluidJs(
      `${header}\nunit('in');\n`,
      { filePath: '/ws/rig.assembly.js' },
    );
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toContain('not allowed in assembly files');
    expect(result.diagnostics[0].line).toBe(1);
  });

  it('rejects unit() inside a part() callback', async () => {
    const result = await lintFluidJs(
      `${header}\nexport const a = part('a', () => {\n  unit('in');\n  sketch('xy', () => { rect(1, 1); });\n});\n`,
    );
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toContain('top level');
    expect(result.diagnostics[0]).toMatchObject({ line: 2, column: 2 });
  });

  it('rejects unit() after geometry', async () => {
    const result = await lintFluidJs(
      `${header}\nsketch('xy', () => { rect(1, 1); });\nunit('in');\n`,
    );
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toContain('before any geometry');
    expect(result.diagnostics[0].line).toBe(2);
  });

  it('does not count value declarations or breakpoint() as geometry', async () => {
    const result = await lintFluidJs(
      `${header}\nimport { param, breakpoint } from 'fluidcad/core';\nconst w = param('w', 4);\nbreakpoint();\nunit('in');\n`,
    );
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects a second top-level unit()', async () => {
    const result = await lintFluidJs(`${header}\nunit('in');\nunit('mm');\n`);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toContain('already called');
    expect(result.diagnostics[0].line).toBe(2);
  });

  it('rejects a non-literal or missing argument', async () => {
    const result = await lintFluidJs(`${header}\nconst u = 'in';\nunit(u);\n`);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toContain('string literal');

    const none = await lintFluidJs(`${header}\nunit();\n`);
    expect(none.diagnostics[0].message).toContain('string literal');
  });

  it('rejects an unknown unit literal with the accepted list', async () => {
    const result = await lintFluidJs(`${header}\nunit('yd');\n`);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].message).toBe("Unknown length unit 'yd'. Use one of: mm, cm, m, in, ft.");
  });

  it("does not count a call of the file's own function as geometry, whatever engine statement shares its name", async () => {
    const declared = await lintFluidJs(
      `import { unit, extrude } from 'fluidcad/core';\nfunction line(a, b) { return [a, b]; }\nconst point = (x) => [x, 0];\nconst ends = line(point(0), point(1));\nunit('mm');\nextrude(ends.length);\n`,
    );
    expect(declared.diagnostics).toEqual([]);
    const imported = await lintFluidJs(
      `import { unit } from 'fluidcad/core';\nimport { line } from './helpers.js';\nconst ends = line(0, 1);\nunit('mm');\n`,
    );
    expect(imported.diagnostics).toEqual([]);
    // The engine's own statement still counts, imported as it is or under another name.
    const engine = await lintFluidJs(
      `import { unit, sketch, line as edge } from 'fluidcad/core';\nsketch('xy', () => { edge([0, 0], [1, 0]); });\nunit('mm');\n`,
    );
    expect(engine.diagnostics.map((d) => d.line)).toEqual([2]);
  });

  it("leaves a user's own unit binding alone", async () => {
    const result = await lintFluidJs(
      `import { extrude } from 'fluidcad/core';\nfunction unit(v) { return v; }\nextrude(5);\nunit('whatever');\nunit(3);\n`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.missing).toEqual([]);
  });
});

describe('lintFluidJs — sketch curve symbols', () => {
  it('knows spline() as a fluidcad/core symbol alongside bezier()', async () => {
    const code = [
      'sketch("xy", () => { spline([0, 0], [10, 10], [20, 0]); bezier([0, 0], [10, 10]); });',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing.map((m) => m.symbol).sort()).toEqual(['bezier', 'sketch', 'spline']);
    expect(result.suggestion).toBe('import { bezier, sketch, spline } from "fluidcad/core";');
  });
});

describe('lintFluidJs — curve, a name models already use', () => {
  it('asks for the import when curve() is called without one', async () => {
    const code = [
      'import { sketch, line } from "fluidcad/core";',
      'const a = sketch("xy", () => { line([0, 0], [10, 0]); });',
      'const path = curve(a);',
      '',
    ].join('\n');
    const result = await lintFluidJs(code);
    expect(result.missing).toEqual([{ symbol: 'curve', module: 'fluidcad/core', line: 2, column: 13 }]);
    expect(result.suggestion).toBe('import { curve } from "fluidcad/core";');
  });

  it('accepts curve() with its import', async () => {
    const code = [
      'import { sketch, line, curve } from "fluidcad/core";',
      'const a = sketch("xy", () => { line([0, 0], [10, 0]); });',
      'const path = curve(a);',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([]);
  });

  it('leaves a variable named curve alone: declared at the top level and read through', async () => {
    const code = [
      'import { sketch, line, extrude, project, sweep } from "fluidcad/core";',
      'const s = sketch("xy", () => { line([0, 0], [10, 0]); });',
      'const body = extrude(5);',
      'const curve = project(s, body.endFaces());',
      'const end = curve.end();',
      'sweep(curve, s);',
      'const list = [curve, { curve }, { path: curve }];',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([]);
  });

  it('leaves a variable named curve alone inside a part body, and let, var and destructured ones', async () => {
    const code = [
      'import { part, sketch, line, helix, sweep } from "fluidcad/core";',
      'export const spring = part("Spring", () => {',
      '  const curve = helix("z");',
      '  const s = sketch("xy", () => { line([0, 0], [10, 0]); });',
      '  sweep(curve, s);',
      '  return { start: curve.start() };',
      '});',
      'export const other = part("Other", () => {',
      '  let curve;',
      '  curve = helix("z");',
      '  var again = curve.end();',
      '  const { curve: renamed, ...rest } = { curve };',
      '  return [again, renamed, rest];',
      '});',
      'export const third = part("Third", () => {',
      '  const { curve } = { curve: helix("z") };',
      '  const [first = curve] = [];',
      '  return first;',
      '});',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([]);
  });

  it('leaves a parameter named curve alone: of a function, an arrow, a method, a callback and a loop', async () => {
    const code = [
      'import { helix } from "fluidcad/core";',
      'function lengthOf(curve) { return curve.edges(); }',
      'const ends = (curve) => [curve.start(), curve.end()];',
      'const first = curve => curve.edges(0);',
      'const tools = { read(curve) { return curve.start(); } };',
      'const withDefault = (curve = helix("z")) => curve;',
      'const spread = (...curve) => curve.length;',
      'const named = ({ curve }) => curve;',
      'for (const curve of [helix("z")]) { lengthOf(curve); }',
      '[helix("z")].forEach((curve, i) => ends(curve)[i]);',
      'try { first(null); } catch (curve) { console.log(curve); }',
      'console.log(tools, withDefault, spread, named);',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([]);
  });

  it('leaves a function of the file named curve alone, and a property or a key of that name', async () => {
    const code = [
      'import { sketch, spline } from "fluidcad/core";',
      'function curve(t) { return [10 * Math.cos(t), 10 * Math.sin(t)]; }',
      'const options = { curve: 3 };',
      'sketch("xy", () => { spline(curve(0), curve(1), curve(2)); });',
      'console.log(options.curve, options["curve"]);',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([]);
  });

  it('still asks for the import outside the scope that declares the name', async () => {
    const code = [
      'import { part, helix } from "fluidcad/core";',
      'export const a = part("A", () => {',
      '  const curve = helix("z");',
      '  return curve;',
      '});',
      'export const b = part("B", () => curve(helix("z")));',
      '',
    ].join('\n');
    expect((await lintFluidJs(code)).missing).toEqual([{ symbol: 'curve', module: 'fluidcad/core', line: 5, column: 33 }]);
  });

  it("does not count a call of the file's own curve function as geometry before unit()", async () => {
    const own = [
      'import { unit, sketch, spline } from "fluidcad/core";',
      'const curve = (t) => [10 * Math.cos(t), 10 * Math.sin(t)];',
      'const points = [0, 1, 2].map((t) => curve(t));',
      'const first = curve(0);',
      "unit('mm');",
      'sketch("xy", () => { spline(...points, first); });',
      '',
    ].join('\n');
    expect((await lintFluidJs(own)).diagnostics).toEqual([]);

    const engine = [
      'import { unit, helix, curve } from "fluidcad/core";',
      'const path = curve(helix("z"));',
      "unit('mm');",
      '',
    ].join('\n');
    expect((await lintFluidJs(engine)).diagnostics.map((d) => d.line)).toEqual([2]);
  });
});

describe('lintFluidJs — configurations() rules', () => {
  const header = `import { assembly, part, param, configurations, sketch, circle } from 'fluidcad/core';`;

  it('is clean for a table declared first in the body', async () => {
    const result = await lintFluidJs(
      `${header}\nexport const f = assembly('f', () => {\n  const c = configurations({ Wide: { Width: 1 } });\n  const w = param('Width', 1);\n});\n`,
      { filePath: '/ws/f.assembly.js' },
    );
    expect(result.diagnostics).toEqual([]);
  });

  it('rejects a table after a param() of the same body, with the fix', async () => {
    const result = await lintFluidJs(
      `${header}\nexport const f = part('f', () => {\n  const w = param('Width', 1);\n  configurations({ Wide: { Width: 2 } });\n});\n`,
      { filePath: '/ws/f.part.js' },
    );
    expect(result.diagnostics).toEqual([{ message: CONFIGURATIONS_AFTER_PARAM_MESSAGE, line: 3, column: 2 }]);
  });

  it('counts a param() nested in an earlier statement, but not one in another body', async () => {
    const nested = await lintFluidJs(
      `${header}\nexport const f = part('f', () => {\n  sketch('xy', () => { circle(param('R', 5)); });\n  configurations({});\n});\n`,
    );
    expect(nested.diagnostics.map((d) => d.message)).toEqual([CONFIGURATIONS_AFTER_PARAM_MESSAGE]);
    // The part() inside the body breaks the export rule, nothing else.
    const other = await lintFluidJs(
      `${header}\nexport const a = assembly('a', () => {\n  const p = part('p', () => { const w = param('W', 1); });\n  configurations({});\n});\n`,
    );
    expect(other.diagnostics.map((d) => d.message)).toEqual([PartRules.nestedMessage('p')]);
  });

  it('checks each part() body of a file on its own', async () => {
    const result = await lintFluidJs(
      `${header}\nexport const a = part('A', () => {\n  configurations({ Wide: { W: 2 } });\n  const w = param('W', 1);\n});\n`
      + `export const b = part('B', () => {\n  configurations({ Wide: { W: 4 } });\n  const w = param('W', 3);\n});\n`
      + `export const c = part('C', () => {\n  const w = param('W', 5);\n  configurations({ Wide: { W: 6 } });\n});\n`,
      { filePath: '/ws/three.part.js' },
    );
    expect(result.diagnostics).toEqual([{ message: CONFIGURATIONS_AFTER_PARAM_MESSAGE, line: 11, column: 2 }]);
  });

  it('rejects configurations() in a params file', async () => {
    const result = await lintFluidJs(
      `import { param, configurations } from 'fluidcad/core';\nexport const w = param('Width', 1);\nconfigurations({ Wide: { Width: 2 } });\n`,
      { filePath: '/ws/project.params.js' },
    );
    expect(result.diagnostics).toEqual([{ message: CONFIGURATIONS_IN_PARAMS_FILE_MESSAGE, line: 2, column: 0 }]);
  });
});

describe('lintFluidJs — part rules', () => {
  const header = `import { assembly, part, param, sketch, extrude } from 'fluidcad/core';`;
  const lint = async (body: string) => (await lintFluidJs(`${header}\n${body}`, { filePath: '/ws/pair.part.js' })).diagnostics;

  it('accepts every exported shape: export const, a chain, an export clause, a factory', async () => {
    expect(await lint([
      "export const plate = part('Plate', () => {});",
      "export const lid = part('Lid', () => {}).name('Lid').material('fluidcad-steel-1020');",
      "const base = part('Base', () => {});",
      "const rib = part('Rib', () => {});",
      "export { base, rib as stiffener };",
      "export const bolt = (length = 10) => part('Bolt', () => {});",
      "export function nut() {\n  return part('Nut', () => {});\n}",
      "export const washer = () => {\n  const w = part('Washer', () => {});\n  return w;\n};",
      '',
    ].join('\n'))).toEqual([]);
  });

  it('refuses a part nothing exports, at its part() call', async () => {
    expect(await lint("part('Plate', () => {});\nconst lid = part('Lid', () => {});\n")).toEqual([
      { message: PartRules.unexportedMessage('Plate'), line: 1, column: 0, rule: 'part-export' },
      { message: PartRules.unexportedMessage('Lid', 'lid'), line: 2, column: 12, rule: 'part-export' },
    ]);
  });

  it('refuses a default export, an export as default, and a part made in a loop', async () => {
    const diagnostics = await lint([
      "export default part('Plate', () => {});",
      "const lid = part('Lid', () => {});",
      "export { lid as default };",
      "for (const n of [1, 2]) {\n  part(`Rib ${n}`, () => {});\n}",
      "function helper() {\n  return part('Helper', () => {});\n}",
      '',
    ].join('\n'));
    expect(diagnostics.map((d) => [d.line, d.message])).toEqual([
      [1, PartRules.unexportedMessage('Plate')],
      [2, PartRules.unexportedMessage('Lid', 'lid')],
      [5, PartRules.unexportedMessage('`Rib ${n}`')],
      [8, PartRules.unexportedMessage('Helper')],
    ]);
  });

  it('refuses a part() inside another part or assembly body, and only with that message', async () => {
    const diagnostics = await lint([
      "export const plate = part('Plate', () => {",
      "  const inner = part('Plate', () => {});",
      '});',
      "export const rig = assembly('Rig', () => {",
      "  part('Loose', () => {});",
      '});',
      '',
    ].join('\n'));
    expect(diagnostics).toEqual([
      { message: PartRules.nestedMessage('Plate'), line: 2, column: 16, rule: 'part-export' },
      { message: PartRules.nestedMessage('Loose'), line: 5, column: 2, rule: 'part-export' },
    ]);
  });

  it('refuses a second part of a name, and keeps the first', async () => {
    const diagnostics = await lint([
      "export const plate = part('Plate', () => {});",
      "export const lid = part('Lid', () => {});",
      "export const cover = part('Plate', () => {});",
      "const spare = part('Plate', () => {});",
      '',
    ].join('\n'));
    expect(diagnostics).toEqual([
      { message: PartRules.duplicateMessage('Plate'), line: 3, column: 21, rule: 'part-name' },
      { message: PartRules.unexportedMessage('Plate', 'spare'), line: 4, column: 14, rule: 'part-export' },
      { message: PartRules.duplicateMessage('Plate'), line: 4, column: 14, rule: 'part-name' },
    ]);
  });

  it('leaves a file without part() alone', async () => {
    expect(await lint("sketch('xy', () => {});\nextrude(5);\n")).toEqual([]);
  });
});

describe('lintFluidJs — generated definitions', () => {
  // A package's parts/gear.part.js and assemblies/cabinet.assembly.js, as
  // generators S4 lints them: definePart and defineAssembly modules (with a
  // generator class declared and exported beside the definition) raise
  // nothing, and the SDK's generated-definition symbols need their import
  // like the core's.
  const PART = [
    `import { definePart } from 'fluidcad/sdk';`,
    `import { Gear } from '../features/gear.feature.js';`,
    ``,
    `export const gearPart = definePart(Gear, { label: 'Gear', icon: '../features/icons/gear.png' });`,
    ``,
  ].join('\n');

  const ASSEMBLY = [
    `import { defineAssembly, Generator } from 'fluidcad/sdk';`,
    `import { ShapeFactory } from 'fluidcad/sdk/kernel';`,
    ``,
    `export class Cabinet extends Generator.with({ width: { type: 'length', default: 600 } }) {`,
    `  static id = 'cabinet';`,
    `  layout(g) {`,
    `    const { width } = this.values;`,
    `    const offset = 3, angle = 110, line = 'A';`,
    `    const carcass = g.part('carcass', { name: 'Carcass', inputs: { width, offset, line } }).grounded();`,
    `    const door = g.part('door', { inputs: { width } });`,
    `    g.mate('revolute', carcass.connectors.hinge, door.connectors.hinge).limits(0, angle);`,
    `    return { carcass, door };`,
    `  }`,
    `  static build(type, inputs, ctx) {`,
    `    return [ctx.occ(({ oc, track }) => ShapeFactory.fromShape(track(new oc.BRepPrimAPI_MakeBox(inputs.width, 10, 10).Shape())))];`,
    `  }`,
    `}`,
    ``,
    `export const cabinet = defineAssembly(Cabinet, { label: 'Cabinet' });`,
    ``,
  ].join('\n');

  it('accepts a definePart module and a defineAssembly module that exports its generator class', async () => {
    for (const [code, filePath] of [[PART, '/ws/parts/gear.part.js'], [ASSEMBLY, '/ws/assemblies/cabinet.assembly.js']]) {
      const result = await lintFluidJs(code, { filePath });
      expect(result.missing).toEqual([]);
      expect(result.diagnostics).toEqual([]);
    }
  });

  it('reports definePart, defineAssembly and Generator used without their fluidcad/sdk import', async () => {
    const result = await lintFluidJs(ASSEMBLY.replace(`import { defineAssembly, Generator } from 'fluidcad/sdk';\n`, '').concat(
      `export const gearPart = definePart(Gear, { label: 'Gear' });\n`,
    ), { filePath: '/ws/assemblies/cabinet.assembly.js' });
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['defineAssembly', 'fluidcad/sdk'],
      ['definePart', 'fluidcad/sdk'],
      ['Generator', 'fluidcad/sdk'],
    ]);
    expect(result.suggestion).toBe('import { defineAssembly, definePart, Generator } from "fluidcad/sdk";');
  });
});

describe('lintFluidJs — the core symbol list', () => {
  /** Exports of fluidcad/core that are engine helpers, not statements a model calls. */
  const ENGINE_HELPERS = new Set(['resolveParam', 'isNumberParam', 'isBooleanParam']);

  it('lists every public export of lib/core/index.ts, and nothing else', () => {
    const exported = Object.keys(core).filter((name) => !ENGINE_HELPERS.has(name)).sort();
    const listed = listEngineSymbols()
      .filter((symbol) => symbol.module === 'fluidcad/core')
      .map((symbol) => symbol.name)
      .sort();
    expect(listed).toEqual(exported);
  });

  it('asks for the import of helix, wrap and text', async () => {
    const result = await lintFluidJs('helix("z", 10, 2);\nwrap(1);\nsketch("xy", () => text("A"));\n');
    expect(result.missing.map((m) => m.symbol).sort()).toEqual(['helix', 'sketch', 'text', 'wrap']);
  });

  it('asks for the import of param, and still lets it precede unit()', async () => {
    const result = await lintFluidJs("const w = param('w', 4);\nunit('in');\n");
    expect(result.missing.map((m) => m.symbol).sort()).toEqual(['param', 'unit']);
    expect(result.diagnostics ?? []).toEqual([]);
  });
});

describe('lintFluidJs — the drawing module', () => {
  const DRAWING = [
    `import { bracket } from './bracket.part.js';`,
    `export const bracketDrawing = drawing('Bracket', () => {`,
    `  sheet('A3');`,
    `  const front = view(bracket, 'front').at(120, 170);`,
    `  projectedView(front, 'right');`,
    `});`,
    ``,
  ].join('\n');

  it('lists every public export of lib/core/drawing/index.ts, and nothing else', () => {
    const listed = listEngineSymbols()
      .filter((symbol) => symbol.module === 'fluidcad/drawing')
      .map((symbol) => symbol.name)
      .sort();
    expect(listed).toEqual(Object.keys(drawingModule).sort());
  });

  it('asks for the imports of a drawing file from fluidcad/drawing, and is content once they are there', async () => {
    const result = await lintFluidJs(DRAWING, { filePath: '/ws/bracket.drawing.js' });
    expect(result.missing.map((m) => [m.symbol, m.module, m.line])).toEqual([
      ['drawing', 'fluidcad/drawing', 1],
      ['projectedView', 'fluidcad/drawing', 4],
      ['sheet', 'fluidcad/drawing', 2],
      ['view', 'fluidcad/drawing', 3],
    ]);
    expect(result.suggestion).toBe('import { drawing, projectedView, sheet, view } from "fluidcad/drawing";');
    expect(result.diagnostics).toEqual([]);

    const imported = await lintFluidJs(`import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';\n${DRAWING}`, { filePath: '/ws/bracket.drawing.js' });
    expect(imported.missing).toEqual([]);
    expect(imported.diagnostics).toEqual([]);
  });

  it('reads diameter, radius and angle as the drawing statements in a drawing file, and as a sketch\'s dimensions anywhere else', async () => {
    const body = [
      `export const d = drawing('D', () => {`,
      `  sheet('A3');`,
      `  const top = view(p, 'top');`,
      `  diameter(top.feature('Bore').internalFaces());`,
      `  radius(top.feature('Round').faces());`,
      `  angle(top.feature('A').faces(), top.feature('B').faces());`,
      `  centerMark(top.feature('Round').faces());`,
      `  centerline(top.feature('Bore').internalFaces());`,
      `  note('A');`,
      `});`,
      ``,
    ].join('\n');
    const inDrawing = await lintFluidJs(`import { p } from './p.part.js';\n${body}`, { filePath: '/ws/d.drawing.js' });
    expect(new Set(inDrawing.missing.map((m) => m.module))).toEqual(new Set(['fluidcad/drawing']));
    expect(inDrawing.missing.map((m) => m.symbol).sort()).toEqual(['angle', 'centerMark', 'centerline', 'diameter', 'drawing', 'note', 'radius', 'sheet', 'view']);
    expect(inDrawing.suggestion).toBe('import { angle, centerline, centerMark, diameter, drawing, note, radius, sheet, view } from "fluidcad/drawing";');

    const inPart = await lintFluidJs(`sketch('top', () => { const c = circle([0, 0], 5); diameter(c, 10); radius(c, 5); });\n`, { filePath: '/ws/p.part.js' });
    expect(inPart.missing.filter((m) => m.symbol === 'diameter' || m.symbol === 'radius').map((m) => m.module)).toEqual(['fluidcad/constraints', 'fluidcad/constraints']);
    // Both modules list the names they share: an editor offers either.
    const listed = listEngineSymbols().filter((symbol) => symbol.name === 'diameter').map((symbol) => symbol.module).sort();
    expect(listed).toEqual(['fluidcad/constraints', 'fluidcad/drawing']);
    // `note` is a word a model uses for its own things: a drawing statement only where it is called.
    expect((await lintFluidJs(`import { part } from 'fluidcad/core';\nexport const q = part('q', () => { const note = 1; return { note, angle: 2 }; });\n`, { filePath: '/ws/q.part.js' })).missing).toEqual([]);
  });

  it('reads sheet and view as the drawing statements only where they are called: they are words a model uses for its own things', async () => {
    const code = [
      `import { part, extrude } from 'fluidcad/core';`,
      `export const p = part('p', () => {`,
      `  const sheet = { thickness: 2 };`,
      `  const sizes = [1, 2].map((view) => view * sheet.thickness);`,
      `  extrude(sizes[0]);`,
      `  return { view: sizes, sheet, drawing: null };`,
      `});`,
      `const options = { view, sheet };`,
      ``,
    ].join('\n');
    expect((await lintFluidJs(code, { filePath: '/ws/p.part.js' })).missing).toEqual([]);
  });

  it('refuses unit() in a drawing file, wherever it sits, and the unit chip\'s edit of one', async () => {
    const code = `import { drawing, sheet } from 'fluidcad/drawing';\nimport { unit } from 'fluidcad/core';\nunit('in');\nexport const d = drawing('D', () => { sheet('A4'); });\n`;
    const result = await lintFluidJs(code, { filePath: '/ws/d.drawing.js' });
    expect(result.diagnostics.map((d) => [d.message, d.line])).toEqual([[DRAWING_UNIT_MESSAGE, 2]]);
    // The same statement in a part file is the part's unit.
    expect((await lintFluidJs(code, { filePath: '/ws/d.part.js' })).diagnostics).toEqual([]);
    expect(await setDocumentUnit(code, 'mm', '/ws/d.drawing.js')).toEqual({ newCode: code, error: DRAWING_UNIT_MESSAGE });
  });
});

describe('lintFluidJs — the sheet metal module', () => {
  it('lists every public export of lib/core/sheet-metal/index.ts, and nothing else', () => {
    const listed = listEngineSymbols()
      .filter((symbol) => symbol.module === 'fluidcad/sheet-metal')
      .map((symbol) => symbol.name)
      .sort();
    expect(listed).toEqual(Object.keys(sheetMetalModule).sort());
  });

  it('asks for the import of tab from fluidcad/sheet-metal, beside the rules', async () => {
    const result = await lintFluidJs('import { sketch } from "fluidcad/core";\nsheetMetal(2);\nsketch("xy", () => {});\ntab();\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['sheetMetal', 'fluidcad/sheet-metal'],
      ['tab', 'fluidcad/sheet-metal'],
    ]);
    expect(result.suggestion).toBe('import { sheetMetal, tab } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of flange from fluidcad/sheet-metal, beside the tab', async () => {
    const result = await lintFluidJs('import { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nflange(40, tb.endEdges(1));\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['flange', 'fluidcad/sheet-metal'],
      ['tab', 'fluidcad/sheet-metal'],
    ]);
    expect(result.suggestion).toBe('import { flange, tab } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of contourFlange from fluidcad/sheet-metal', async () => {
    const result = await lintFluidJs('import { sketch } from "fluidcad/core";\nimport { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst s = sketch("xz", () => {});\ncontourFlange(s).distance(120);\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([['contourFlange', 'fluidcad/sheet-metal']]);
    expect(result.suggestion).toBe('import { contourFlange } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of bend from fluidcad/sheet-metal, beside the sketch', async () => {
    const result = await lintFluidJs('import { sheetMetal, tab } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nlet l;\nsketch(tb.endFaces(), () => { l = line([0, 0], [0, 10]); });\nbend(l).angle(45);\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['bend', 'fluidcad/sheet-metal'],
      ['line', 'fluidcad/core'],
      ['sketch', 'fluidcad/core'],
    ]);
    expect(result.suggestion.split('\n').sort()).toEqual([
      'import { bend } from "fluidcad/sheet-metal";',
      'import { line, sketch } from "fluidcad/core";',
    ]);
  });

  it('asks for the import of hem from fluidcad/sheet-metal, for a hem and for a roll', async () => {
    const result = await lintFluidJs('import { sheetMetal, tab } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nhem(8, tb.endEdges(1)).type("open").gap(1);\nhem(tb.endEdges(0)).type("rolled").radius(2);\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([['hem', 'fluidcad/sheet-metal']]);
    expect(result.suggestion).toBe('import { hem } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of cutout from fluidcad/sheet-metal, for a sketch named and for the last one', async () => {
    const result = await lintFluidJs('import { sketch } from "fluidcad/core";\nimport { sheetMetal, tab } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nconst s = sketch(tb.endFaces(), () => {});\ncutout(s).extent("near").through("first").scope(tb);\ncutout();\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([['cutout', 'fluidcad/sheet-metal']]);
    expect(result.suggestion).toBe('import { cutout } from "fluidcad/sheet-metal";');
  });

  it('asks for the imports of unbend and rebend from fluidcad/sheet-metal, for every bend, picked bends with a fixed face and a named unbend', async () => {
    const result = await lintFluidJs('import { sheetMetal, tab, flange } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nconst fg = flange(40, tb.endEdges(2));\nconst ub = unbend(fg.bendFaces(0)).fixed(tb.endFaces(0));\nrebend(ub);\nunbend();\nrebend();\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['rebend', 'fluidcad/sheet-metal'],
      ['unbend', 'fluidcad/sheet-metal'],
    ]);
    expect(result.suggestion).toBe('import { rebend, unbend } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of jog from fluidcad/sheet-metal, beside the sketch', async () => {
    const result = await lintFluidJs('import { sheetMetal, tab } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst tb = tab();\nlet l;\nsketch(tb.endFaces(), () => { l = line([0, 0], [0, 10]); });\njog(l, 5).measure("outside").fixedLength();\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([
      ['jog', 'fluidcad/sheet-metal'],
      ['line', 'fluidcad/core'],
      ['sketch', 'fluidcad/core'],
    ]);
    expect(result.suggestion.split('\n').sort()).toEqual([
      'import { jog } from "fluidcad/sheet-metal";',
      'import { line, sketch } from "fluidcad/core";',
    ]);
  });

  it('asks for the import of loftedFlange from fluidcad/sheet-metal', async () => {
    const result = await lintFluidJs('import { sketch, plane } from "fluidcad/core";\nimport { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2);\nconst a = sketch("xy", () => {});\nconst b = sketch(plane("xy", { offset: 80 }), () => {});\nloftedFlange(a, b).rolled().rip([50, 0, 0]);\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([['loftedFlange', 'fluidcad/sheet-metal']]);
    expect(result.suggestion).toBe('import { loftedFlange } from "fluidcad/sheet-metal";');
  });

  it('asks for the import of sheetMetal from fluidcad/sheet-metal', async () => {
    const result = await lintFluidJs('sheetMetal(2).radius(2);\n');
    expect(result.missing.map((m) => [m.symbol, m.module])).toEqual([['sheetMetal', 'fluidcad/sheet-metal']]);
    expect(result.suggestion).toBe('import { sheetMetal } from "fluidcad/sheet-metal";');
  });

  it('groups it apart from the core symbols used beside it', async () => {
    const result = await lintFluidJs('sheetMetal(2);\nsketch("xy", () => {});\n');
    expect(result.suggestion.split('\n').sort()).toEqual([
      'import { sheetMetal } from "fluidcad/sheet-metal";',
      'import { sketch } from "fluidcad/core";',
    ]);
  });

  it('accepts the statement with its import', async () => {
    const imported = await lintFluidJs('import { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2);\n');
    expect(imported.missing).toEqual([]);
  });

  it('treats the statement as geometry: unit() cannot follow it', async () => {
    const result = await lintFluidJs(
      'import { unit } from "fluidcad/core";\nimport { sheetMetal } from "fluidcad/sheet-metal";\nsheetMetal(2);\nunit("in");\n',
      { filePath: '/ws/bracket.part.js' },
    );
    expect((result.diagnostics ?? []).length).toBe(1);
  });
});
