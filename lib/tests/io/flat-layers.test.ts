import { describe, it, expect } from "vitest";
import { FlatLayers, FlatLayerError } from "../../io/drawing/flat-layers.js";
import { Aci } from "../../io/drawing/aci.js";

describe("FlatLayers", () => {
  it("the defaults: the plan's table, one row per kind of line", () => {
    expect(FlatLayers.resolve()).toEqual([
      { kind: 'outer', name: 'OUTER', color: 7, lineType: 'continuous', export: true },
      { kind: 'inner', name: 'INNER', color: 7, lineType: 'continuous', export: true },
      { kind: 'bend-up', name: 'BEND_UP', color: 5, lineType: 'dashed', export: true },
      { kind: 'bend-down', name: 'BEND_DOWN', color: 1, lineType: 'dashed', export: true },
      { kind: 'bend-extent', name: 'BEND_EXTENT', color: 8, lineType: 'continuous', export: false },
    ]);
    expect(FlatLayers.KINDS.map(kind => FlatLayers.LABELS[kind])).toEqual([
      'Outer outline', 'Inner cut-outs', 'Bend line, up', 'Bend line, down', 'Bend extents',
    ]);
  });

  it("overrides change only the cells they name; a name is trimmed", () => {
    const rows = FlatLayers.resolve({
      'outer': { color: 6, name: ' CUT ' },
      'bend-up': { lineType: 'chain' },
      'bend-extent': { export: true },
    });
    expect(rows[0]).toEqual({ kind: 'outer', name: 'CUT', color: 6, lineType: 'continuous', export: true });
    expect(rows[1]).toEqual(FlatLayers.defaultOf('inner'));
    expect(rows[2]).toEqual({ kind: 'bend-up', name: 'BEND_UP', color: 5, lineType: 'chain', export: true });
    expect(rows[4].export).toBe(true);
  });

  it("refuses an empty name, a name with a character DXF forbids, colour 0 or 256, an unknown line type, an unknown kind", () => {
    const message = (overrides: unknown) => {
      try {
        FlatLayers.resolve(overrides as never);
      } catch (error) {
        expect(error).toBeInstanceOf(FlatLayerError);
        return (error as Error).message;
      }
      throw new Error('expected a refusal');
    };
    expect(message({ outer: { name: '  ' } })).toBe('Outer outline: the layer name cannot be empty.');
    expect(message({ inner: { name: 'A/B' } })).toMatch(/^Inner cut-outs: the layer name "A\/B" holds a character a DXF layer name cannot/);
    expect(message({ 'bend-up': { color: 0 } })).toBe('Bend line, up: the colour is an AutoCAD colour index, a whole number from 1 to 255; got 0.');
    expect(message({ 'bend-up': { color: 256 } })).toMatch(/got 256\.$/);
    expect(message({ 'bend-up': { color: 2.5 } })).toMatch(/got 2\.5\.$/);
    expect(message({ 'bend-down': { lineType: 'dotted' } })).toBe('Bend line, down: the line type is one of continuous, dashed, chain; got dotted.');
    expect(message({ etch: { color: 3 } })).toBe('Unknown kind of line "etch": the rows are outer, inner, bend-up, bend-down, bend-extent.');
    expect(message({ outer: { export: 'yes' } })).toBe('Outer outline: export is true or false.');
    expect(message({ outer: { width: 2 } })).toMatch(/unknown cell "width"/);
    expect(message([1])).toMatch(/object of rows by kind/);
  });

  it("names the rows that share a layer name after the first, case aside", () => {
    const rows = FlatLayers.resolve({ inner: { name: 'outer' }, 'bend-down': { name: 'BEND_UP' } });
    expect(FlatLayers.sharing(rows).map(row => row.kind)).toEqual(['inner', 'bend-down']);
  });

  it("reads the CLI's --layer option", () => {
    expect(FlatLayers.parseOption('bend-up=color:5,linetype:dashed')).toEqual({ kind: 'bend-up', change: { color: 5, lineType: 'dashed' } });
    expect(FlatLayers.parseOption('outer=name:CUT,color:6')).toEqual({ kind: 'outer', change: { name: 'CUT', color: 6 } });
    expect(FlatLayers.parseOption('bend-extent=export:on')).toEqual({ kind: 'bend-extent', change: { export: true } });
    expect(() => FlatLayers.parseOption('etch=color:3')).toThrow(/unknown kind of line "etch"/);
    expect(() => FlatLayers.parseOption('outer')).toThrow(/say what to change/);
    expect(() => FlatLayers.parseOption('outer=color:red')).toThrow(/whole number from 1 to 255/);
    expect(() => FlatLayers.parseOption('outer=export:maybe')).toThrow(/export is on or off/);
  });

  it("merges a request's changes over the project's, cell by cell", () => {
    expect(FlatLayers.merge({ outer: { color: 6, name: 'CUT' } }, { outer: { color: 3 }, inner: { export: false } })).toEqual({
      outer: { color: 3, name: 'CUT' },
      inner: { export: false },
    });
  });

  it("styles only the kinds that are exported", () => {
    expect(FlatLayers.styles(FlatLayers.resolve())).toEqual({
      'outer': { name: 'OUTER', color: 7, lineType: 'continuous' },
      'inner': { name: 'INNER', color: 7, lineType: 'continuous' },
      'bend-up': { name: 'BEND_UP', color: 5, lineType: 'dashed' },
      'bend-down': { name: 'BEND_DOWN', color: 1, lineType: 'dashed' },
    });
  });
});

describe("Aci", () => {
  it("the named colours, the drawing colour on paper and screen, a generated hue and the greys", () => {
    expect([1, 2, 3, 4, 5, 6, 8, 9].map(index => Aci.screen(index))).toEqual([
      '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#808080', '#c0c0c0',
    ]);
    expect(Aci.screen(7)).toBe('#ffffff');
    expect(Aci.paper(7)).toBe('#000000');
    // 10–19 is red: full and half saturated at five brightnesses.
    expect([10, 11, 12, 13, 18, 19].map(index => Aci.screen(index))).toEqual(['#ff0000', '#ff7f7f', '#cc0000', '#cc6666', '#4c0000', '#4c2626']);
    // 20 is 15° on, 30 is orange, 150 is blue's neighbourhood (210°).
    expect(Aci.screen(20)).toBe('#ff3f00');
    expect(Aci.screen(21)).toBe('#ff9f7f');
    expect(Aci.screen(30)).toBe('#ff7f00');
    expect(Aci.screen(150)).toBe('#007fff');
    expect([250, 255].map(index => Aci.screen(index))).toEqual(['#333333', '#ffffff']);
    expect(() => Aci.rgb(0)).toThrow(/1 to 255/);
    expect(Aci.NAMES[6]).toBe('Magenta');
  });
});
