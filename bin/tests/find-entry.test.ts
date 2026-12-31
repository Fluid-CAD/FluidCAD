import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { findEntry } from '../lib/project.js';
import { isFluidScriptFile, isParamsFile } from '../watcher.js';

// The entry file a command works on when none is named: the project's one
// model, and its drawing when that is all there is or all the command can
// mean. A drawing file sits beside the part it draws, so the two are never
// counted together.

describe('findEntry', () => {
  let project: string;
  const touch = (...names: string[]) => names.forEach((name) => writeFileSync(join(project, name), ''));

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'fluidcad-find-entry-'));
  });

  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('finds the sole model, as before drawings', () => {
    touch('bracket.part.js', 'helper.js', 'project.params.js');
    expect(findEntry(project)).toBe(join(project, 'bracket.part.js'));
  });

  it('still finds the part when a drawing of it sits beside it', () => {
    touch('bracket.part.js', 'bracket.drawing.js');
    expect(findEntry(project)).toBe(join(project, 'bracket.part.js'));
    expect(findEntry(project, undefined, {})).toBe(join(project, 'bracket.part.js'));
  });

  it('finds the drawing when the command can only mean one', () => {
    touch('bracket.part.js', 'bracket.drawing.js');
    expect(findEntry(project, undefined, { prefer: 'drawing' })).toBe(join(project, 'bracket.drawing.js'));
    // Several parts do not stand in the way of the one drawing.
    touch('plate.part.js');
    expect(findEntry(project, undefined, { prefer: 'drawing' })).toBe(join(project, 'bracket.drawing.js'));
    expect(() => findEntry(project)).toThrow(/Multiple model files found: .*Pass --entry to choose one\./);
  });

  it('finds the drawing when it is the only script there is', () => {
    touch('bracket.drawing.js', 'helper.js');
    expect(findEntry(project)).toBe(join(project, 'bracket.drawing.js'));
  });

  it('falls back to the model when the project has no drawing, or several', () => {
    touch('bracket.part.js');
    expect(findEntry(project, undefined, { prefer: 'drawing' })).toBe(join(project, 'bracket.part.js'));
    touch('a.drawing.js', 'b.drawing.js');
    expect(findEntry(project, undefined, { prefer: 'drawing' })).toBe(join(project, 'bracket.part.js'));
  });

  it('asks which of several drawings, and names the kinds it looks for when there is none', () => {
    touch('a.drawing.js', 'b.drawing.js');
    expect(() => findEntry(project)).toThrow('Multiple drawing files found: a.drawing.js, b.drawing.js. Pass --entry to choose one.');
    rmSync(join(project, 'a.drawing.js'));
    rmSync(join(project, 'b.drawing.js'));
    expect(() => findEntry(project)).toThrow('No .part.js, .assembly.js, .drawing.js or .fluid.js files found in the project. Pass --entry to specify one.');
  });

  it('lists the drawings and the models, each by its kind, when the command could mean either and there are several of both', () => {
    touch('bar.part.js', 'bracket.part.js', 'a.drawing.js', 'b.drawing.js');
    expect(() => findEntry(project, undefined, { prefer: 'drawing' }))
      .toThrow('Multiple files found: drawings a.drawing.js, b.drawing.js; models bar.part.js, bracket.part.js. Pass --entry to choose one.');
    // A command that cannot mean a drawing names the models alone, as before.
    expect(() => findEntry(project)).toThrow('Multiple model files found: bar.part.js, bracket.part.js. Pass --entry to choose one.');
    // Several models and no drawing: the models alone.
    rmSync(join(project, 'a.drawing.js'));
    rmSync(join(project, 'b.drawing.js'));
    expect(() => findEntry(project, undefined, { prefer: 'drawing' })).toThrow('Multiple model files found: bar.part.js, bracket.part.js. Pass --entry to choose one.');
  });

  it('takes the entry named, whatever else is there', () => {
    touch('bracket.part.js', 'bracket.drawing.js', 'other.drawing.js');
    expect(findEntry(project, 'other.drawing.js')).toBe(join(project, 'other.drawing.js'));
    expect(() => findEntry(project, 'none.drawing.js')).toThrow(/Entry file not found/);
  });
});

describe('the watcher', () => {
  it('renders a drawing file that changed, as it renders a part or an assembly', () => {
    expect(isFluidScriptFile('/ws/bracket.drawing.js')).toBe(true);
    expect(isFluidScriptFile('/ws/bracket.part.js')).toBe(true);
    expect(isFluidScriptFile('/ws/bracket.assembly.js')).toBe(true);
    expect(isFluidScriptFile('/ws/drawing.js')).toBe(false);
    expect(isParamsFile('/ws/bracket.drawing.js')).toBe(false);
  });
});
