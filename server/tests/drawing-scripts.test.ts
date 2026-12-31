import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { isScriptPath, readDeclaredUnit, SCRIPT_SUFFIXES } from '../src/file-unit.ts';
import { ProjectScripts } from '../src/project-scripts.ts';
import { DeclarationUsages, type DeclarationRef } from '../src/declaration-usages.ts';
import { normalizePath } from '../src/normalize-path.ts';
import { importRefusal } from '../src/routes/sketch-edits.ts';
import { isDrawingDefinition, isAssemblyDefinition, isPartDefinition } from '../src/host/scene-host.ts';
import { buildEntryExports } from '../src/host/entry-exports.ts';

// A drawing file is a script: the cross-file scans read it as they read a
// part or an assembly. It is not a part: nothing of it is built but its
// drawing, and the part-design tools refuse it.

const DRAWING = [
  `import { drawing, sheet, view } from 'fluidcad/drawing';`,
  `import { bracket, width } from './bracket.part.js';`,
  ``,
  `export const bracketDrawing = drawing('Bracket', () => {`,
  `  sheet('A3');`,
  `  view(bracket, 'front').at(width, 170);`,
  `});`,
  ``,
].join('\n');

describe('a drawing file as a script', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'fluidcad-drawing-scripts-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('is a script path, and declares no unit', async () => {
    expect(SCRIPT_SUFFIXES).toContain('.drawing.js');
    expect(isScriptPath('drawings/bracket.drawing.js')).toBe(true);
    expect(isScriptPath('bracket.drawing.json')).toBe(false);
    expect(await readDeclaredUnit(DRAWING)).toBeNull();
  });

  it('is one of the project\'s scripts a cross-file scan reads', async () => {
    mkdirSync(join(root, 'drawings'));
    writeFileSync(join(root, 'bracket.part.js'), `export const bracket = 1;\n`);
    writeFileSync(join(root, 'drawings', 'bracket.drawing.js'), DRAWING);
    writeFileSync(join(root, 'notes.js'), `export const n = 1;\n`);
    const scripts = new ProjectScripts({ getCurrentFileName: () => '', getCurrentCode: () => null }, root);
    const others = await scripts.others(join(root, 'bracket.part.js'));
    expect(others.map((file) => file.filePath)).toEqual([normalizePath(join(root, 'drawings', 'bracket.drawing.js'))]);
    expect(others[0].code).toBe(DRAWING);
  });

  it('a rename of a part\'s exported parameter follows the drawing\'s read of it', async () => {
    const width: DeclarationRef = {
      kind: 'param',
      key: 'Width',
      filePath: '/ws/bracket.part.js',
      variable: 'width',
      variableExport: 'width',
      definition: null,
    };
    const usages = await DeclarationUsages.of(DRAWING, '/ws/bracket.drawing.js', width);
    expect(usages.sites().length).toBeGreaterThan(0);
    const renamed = await DeclarationUsages.apply(DRAWING, '/ws/bracket.drawing.js', {
      action: 'rename', declaration: width, newKey: 'Span', newVariable: 'span', newVariableExport: 'span',
    });
    expect(renamed.newCode).toContain(`import { bracket, span } from './bracket.part.js';`);
    expect(renamed.newCode).toContain(`view(bracket, 'front').at(span, 170);`);
  });

  it('takes no STEP import: load() is part design', () => {
    expect(importRefusal('/ws/bracket.drawing.js')).toBe(
      'A STEP file is imported into a part, not a drawing. Open a part, import the file there, then draw that part with view().',
    );
    expect(importRefusal('/ws/bracket.part.js')).toBeNull();
  });
});

describe('the exports of a drawing file', () => {
  const definition = (type: string, calls: string[], name: string) => ({
    getType: () => type,
    run: () => { calls.push(`run ${name}`); },
    materialize: () => { calls.push(`materialize ${name}`); },
  });

  it('tells a drawing() definition from a part\'s and an assembly\'s', () => {
    const drawing = definition('drawing', [], 'd');
    expect(isDrawingDefinition(drawing)).toBe(true);
    expect(isAssemblyDefinition(drawing)).toBe(false);
    expect(isPartDefinition(drawing)).toBe(false);
    expect(isDrawingDefinition(definition('assembly', [], 'a'))).toBe(false);
    expect(isDrawingDefinition({ getType: () => 'drawing' })).toBe(false);
    expect(isDrawingDefinition({ getType: () => { throw new Error('no'); }, run: () => {} })).toBe(false);
    expect(isDrawingDefinition(null)).toBe(false);
  });

  it('a drawing render runs the drawings and builds nothing else the module exports', async () => {
    const calls: string[] = [];
    const mod = {
      part: definition('part-definition', calls, 'part'),
      assembly: definition('assembly', calls, 'assembly'),
      drawing: definition('drawing', calls, 'drawing'),
      factory: () => definition('drawing', calls, 'made'),
    };
    const seen: string[] = [];
    await buildEntryExports(mod, { drawing: true, onExports: (exports) => seen.push(...exports.map(([name]) => name)) });
    expect(calls).toEqual(['run drawing', 'run made']);
    expect(seen).toEqual(['part', 'assembly', 'drawing', 'factory']);

    // Any other render builds the parts and runs the assemblies, and leaves a drawing alone.
    calls.length = 0;
    await buildEntryExports(mod, {});
    expect(calls).toEqual(['materialize part', 'run assembly']);
  });
});
