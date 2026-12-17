// The flat patterns as the engine's first provider, `flat-patterns`: there
// as soon as the scene manager loads, reading its arguments the way the
// flat pattern route reads `fixed`, and answering what
// `SceneManager.flatPatterns` answers, which asks it. A face the scene
// cannot find is arguments the query cannot use; `flatPatterns` still
// throws the request's own error for it.

import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import sketch from "../../../core/sketch.js";
import type { SceneObject } from "../../../common/scene-object.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { getSceneManager } from "../../../scene-manager.js";
import { ProviderArgsError } from "../../../sdk/provider.js";
import { Providers } from "../../../sdk/provider-registry.js";
import { FlatFaceRequestError, FlatFaceRequests } from "../../../features/sheet-metal/flat-face-request.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews, type FlatPatternView } from "../../../features/sheet-metal/flat-pattern-view.js";
import { flatPatternsProvider, FlatPatternsQuery } from "../../../features/sheet-metal/flat-patterns-provider.js";
import { testRect } from "../../helpers/profiles.js";
import { viewerFaceIndex } from "../../helpers/sheet-metal-fixtures.js";

const FILE = '/ws/tray.fluid.js';

/** A tray: a tab 100 × 60 (line 3), a flange 20 high round its outline (line 4), rendered. */
function tray() {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
  const flanges = flange(20, base.endEdges());
  (base as unknown as SceneObject).setSourceLocation({ filePath: FILE, line: 3, column: 14 });
  (flanges as unknown as SceneObject).setSourceLocation({ filePath: FILE, line: 4, column: 17 });
  const scene = render();
  const [part] = FlatPatterns.of(scene);
  return { scene, part };
}

/** What `fn` throws. */
function thrown(fn: () => unknown): any {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('it did not throw');
}

describe("the flat-patterns provider", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("is registered once the scene manager has loaded, before any query", () => {
    expect(Providers.get('flat-patterns')).toBe(flatPatternsProvider);
    expect(getSceneManager().providers()).toContain('flat-patterns');
  });

  it("reads its arguments: none, or { fixed } as the flat pattern route takes it", () => {
    const ref = { statement: { filePath: FILE, line: 4, column: 17 }, wall: 1, side: 'b' };
    expect(FlatPatternsQuery.readArgs(undefined)).toEqual({ fixed: [] });
    expect(FlatPatternsQuery.readArgs(null)).toEqual({ fixed: [] });
    expect(FlatPatternsQuery.readArgs({})).toEqual({ fixed: [] });
    expect(FlatPatternsQuery.readArgs({ fixed: [] })).toEqual({ fixed: [] });
    expect(FlatPatternsQuery.readArgs({ fixed: [{ part: 's1', face: 4 }, ref] })).toEqual({ fixed: [{ part: 's1', face: 4 }, ref] });
  });

  it("refuses arguments it cannot read with a ProviderArgsError, a bad fixed in the words the flat pattern route uses", () => {
    const refusal = (raw: unknown) => thrown(() => FlatPatternsQuery.readArgs(raw));
    for (const fixed of [{ face: 4 }, [{ face: 'top' }], [{ wall: 1 }], [{ statement: { filePath: FILE, line: 1, column: 0 }, wall: 0, side: 'up' }]]) {
      const error = refusal({ fixed });
      expect(error).toBeInstanceOf(ProviderArgsError);
      expect(error.name).toBe('ProviderArgsError');
      expect(error.message).toBe(`fixed: ${FlatFaceRequests.check(fixed)}`);
    }
    expect(refusal({ fixed: [{ face: 'top' }] }).message).toBe('fixed: face must be a whole number, 0 or more: the index of a face of the folded part.');
    expect(refusal([{ face: 4 }])).toMatchObject({ name: 'ProviderArgsError', message: expect.stringMatching(/^flat-patterns takes an object, \{ fixed, slabs \}/) });
    expect(refusal('[]')).toMatchObject({ name: 'ProviderArgsError', message: expect.stringMatching(/^flat-patterns takes an object/) });
    expect(refusal({ face: 4 })).toMatchObject({
      name: 'ProviderArgsError', message: 'face is not an argument of flat-patterns: it takes fixed, the faces to lay on the bench, and slabs, true to unfold plain flat plates too.',
    });
    expect(refusal({ face: 4, part: 's1', fixed: [] }).message).toBe('face, part are not arguments of flat-patterns: it takes fixed, the faces to lay on the bench, and slabs, true to unfold plain flat plates too.');
  });

  it("answers what FlatPatternViews gives, the same answer flatPatterns gives, kept for the scene", () => {
    const { scene, part } = tray();
    const manager = getSceneManager();
    const standard = manager.query<FlatPatternView[]>(scene, 'flat-patterns');
    expect(standard).toEqual(FlatPatternViews.of(scene, scene.unit));
    expect(standard[0].fixed).toMatchObject({ wall: 0, explicit: false });
    // None, no fixed and an empty list are one request: the answer is kept, not computed again.
    expect(manager.query(scene, 'flat-patterns', {})).toBe(standard);
    expect(manager.query(scene, 'flat-patterns', { fixed: [] })).toBe(standard);
    expect(manager.flatPatterns(scene)).toBe(standard);

    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const picked = manager.query<FlatPatternView[]>(scene, 'flat-patterns', { fixed: [{ face: top, part: part.solid.id }] });
    expect(picked).toEqual(FlatPatternViews.of(scene, scene.unit, [{ part: part.solid.id, face: top }]));
    expect(picked[0].fixed).toMatchObject({ wall: 0, explicit: true, face: { statement: { filePath: FILE, line: 3, column: 14 }, wall: 0, side: 'b' } });
    expect(picked[0].bends.map(bend => bend.direction)).toEqual(['down', 'down', 'down', 'down']);
    // The keys in another order are the same request.
    expect(manager.flatPatterns(scene, [{ part: part.solid.id, face: top }])).toBe(picked);
    // The face named as the answer named it gives the same flat.
    expect(manager.flatPatterns(scene, [picked[0].fixed.face!])).toEqual(picked);
  });

  it("refuses a face the scene cannot find as arguments it cannot use; flatPatterns throws the request's error, with the parts", () => {
    const { scene } = tray();
    const manager = getSceneManager();
    const lid = [{ part: 'Lid', face: 0 }];
    const asked = thrown(() => manager.query(scene, 'flat-patterns', { fixed: lid }));
    expect(asked).toBeInstanceOf(ProviderArgsError);
    expect(asked.message).toBe('No sheet metal part "Lid". The parts are: Tab 1.');
    expect(asked.cause).toBeInstanceOf(FlatFaceRequestError);
    expect(FlatPatternsQuery.requestErrorOf(asked)).toBe(asked.cause);
    expect(FlatPatternsQuery.requestErrorOf(new ProviderArgsError('fixed: …'))).toBeNull();

    const direct = thrown(() => manager.flatPatterns(scene, lid));
    expect(direct).toBeInstanceOf(FlatFaceRequestError);
    expect(direct).toMatchObject({ name: 'FlatFaceRequestError', message: 'No sheet metal part "Lid". The parts are: Tab 1.', parts: ['Tab 1'] });

    const past = thrown(() => manager.query(scene, 'flat-patterns', { fixed: [{ face: 999 }] }));
    expect(past).toMatchObject({ name: 'ProviderArgsError', message: expect.stringMatching(/^Face 999 is not a face of Tab 1: it has \d+ faces/) });
    // A refusal is no answer: the good request after it is answered.
    expect(manager.flatPatterns(scene)).toHaveLength(1);
  });

  it("answers a scene with no sheet metal part with no parts", () => {
    sketch("xy", () => { testRect(10, 10); });
    const scene = render();
    expect(getSceneManager().query(scene, 'flat-patterns')).toEqual([]);
  });
});
