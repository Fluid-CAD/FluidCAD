// A click on a wall of a sheet metal part after a fold: the statement the
// routes write names the wall through the fold that made it
// (`jg.fixedWall()`, `bd.farWall("back")`), the fold bound to a variable
// when it has none, and the written file builds its sketch on the face
// that was clicked. Through the real engine and the real code transform.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import sheetMetal from '../../lib/core/sheet-metal/sheet-metal.js';
import tab from '../../lib/core/sheet-metal/tab.js';
import jog from '../../lib/core/sheet-metal/jog.js';
import bend from '../../lib/core/sheet-metal/bend.js';
import { line } from '../../lib/core/2d/index.js';
import type { Scene } from '../../lib/rendering/scene.js';
import type { Face } from '../../lib/common/face.js';
import type { Shape } from '../../lib/common/shape.js';
import { Sketch } from '../../lib/features/2d/sketch.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { FaceOps } from '../../lib/oc/face-ops.js';
import { locatedIn, post, ProfileFeatureRoutes, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

const RECT = `line([0, 0], [100, 0]); line([100, 0], [100, 60]); line([100, 60], [0, 60]); line([0, 60], [0, 0])`;

/** A 100 × 60 plate, 2 thick (line 6), a line across its top at x = 50 (line 8) and the fold of it on line 11. */
const staged = (fold: string, imported: string) => src(
  `import { sketch, line } from 'fluidcad/core'`,
  `import { ${imported}, sheetMetal, tab } from 'fluidcad/sheet-metal'`,
  ``,
  `sheetMetal(2)`,
  `sketch('xy', () => { ${RECT} })`,
  `const tb = tab()`,
  `const s = sketch(tb.endFaces(), () => {`,
  `  const l1 = line([50, 0], [50, 60])`,
  `  return { l1 };`,
  `})`,
  fold,
);

const routes = new ProfileFeatureRoutes(FILE);
const fakeServer = routes.fakeHost(() => ({ producers: [], parts: [] }));

beforeEach(() => {
  routes.reset('');
});

afterAll(async () => {
  await routes.close();
});

type Lie = { normal: number[]; at: number };

/** A flat face's outward normal and its height along it. */
function lieOf(face: Face): Lie {
  const normal = face.calculateNormal();
  const origin = FaceOps.getPlane(face).origin;
  return {
    normal: [round(normal.x), round(normal.y), round(normal.z)],
    at: round(origin.x * normal.x + origin.y * normal.y + origin.z * normal.z),
  };
}

/** The pick of the one flat face of the scene's solid lying at `lie`. */
function pickAt(scene: Scene, lie: Lie) {
  const picks: { shapeId: string; sub: { type: 'face'; index: number } }[] = [];
  const solids = scene.getAllSceneObjects().filter(obj => !obj.isContainer()).flatMap(obj => obj.getShapes()).filter(shape => shape.isSolid());
  for (const solid of solids) {
    Explorer.findFacesWrapped(solid).forEach((face: Shape, index: number) => {
      if (FaceOps.tryGetPlane(face as Face) && JSON.stringify(lieOf(face as Face)) === JSON.stringify(lie)) {
        picks.push({ shapeId: solid.id, sub: { type: 'face', index } });
      }
    });
  }
  expect(picks, JSON.stringify(lie)).toHaveLength(1);
  return picks[0];
}

/** Where the last sketch of the scene `code` builds lies, every statement built without an error. */
function lastSketchOf(code: string): Lie {
  const built = runFluid(code);
  expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean), code).toEqual([]);
  const sketches = built.getAllSceneObjects().filter((obj): obj is Sketch => obj instanceof Sketch);
  const plane = sketches[sketches.length - 1].planeObj.getPlane();
  return {
    normal: [round(plane.normal.x), round(plane.normal.y), round(plane.normal.z)],
    at: round(plane.origin.x * plane.normal.x + plane.origin.y * plane.normal.y + plane.origin.z * plane.normal.z),
  };
}

describe('a click on a wall after a fold starts a sketch on that wall', () => {
  setupOC();
  const located = locatedIn(FILE);

  function stage(fold: 'jog' | 'bend', statement: string) {
    getSceneManager()!.startScene();
    getSceneManager()!.setCurrentFile('');
    located(sheetMetal(2), 4, 0);
    located(sketch('xy', () => {
      line([0, 0], [100, 0]);
      line([100, 0], [100, 60]);
      line([100, 60], [0, 60]);
      line([0, 60], [0, 0]);
    }), 5, 0);
    const tb = located(tab(), 6, 11) as any;
    let l: any;
    located(sketch(tb.endFaces(), () => {
      l = located(line([50, 0], [50, 60]), 8, 13);
    }), 7, 10);
    const made = located(fold === 'jog' ? jog(l, 5) : bend(l), 11, statement.indexOf(fold)) as any;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, code: staged(statement, fold), made };
  }

  /** The faces an accessor of the staged fold resolves to. */
  function wallOf(selection: any): Lie {
    selection.build();
    const faces = selection.getShapes() as Face[];
    expect(faces).toHaveLength(1);
    return lieOf(faces[0]);
  }

  /** Clicks the face at `lie`: the argument previewed, and where the sketch of the file written lies. */
  async function clicked(scene: Scene, code: string, lie: Lie): Promise<{ args: string; code: string; sketch: Lie }> {
    const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
    const body = { feature: 'sketch', entities: [pickAt(scene, lie)] };
    const preview = await post(`${base}/apply-feature`, { ...body, preview: true });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    routes.relayed = [];
    const applied = await post(`${base}/apply-feature`, body);
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    const newCode = await routes.written(base, code);
    return { args: preview.body.args, code: newCode, sketch: lastSketchOf(newCode) };
  }

  describe('after a jog', () => {
    const JOG = `const jg = jog(s.geometries.l1, 5).name('Jog 1')`;

    it('the wall that stayed, the reported case: the sketch lies on the clicked face at z = 2, not on the far wall', async () => {
      const { scene, code } = stage('jog', JOG);
      const top = { normal: [0, 0, 1], at: 2 };
      const result = await clicked(scene, code, top);
      expect(result.args).toBe('jg.fixedWall()');
      expect(result.code).toContain(`\nsketch(jg.fixedWall(), () => {`);
      expect(result.sketch).toEqual(top);
    });

    it('the far wall, the middle wall and their backs', async () => {
      for (const [call, lie] of [
        ['jg.farWall()', { normal: [0, 0, 1], at: 9 }],
        ['jg.farWall("back")', { normal: [0, 0, -1], at: -7 }],
        ['jg.fixedWall("back")', { normal: [0, 0, -1], at: 0 }],
      ] as const) {
        const { scene, code } = stage('jog', JOG);
        const result = await clicked(scene, code, { normal: [...lie.normal], at: lie.at });
        expect(result.args).toBe(call);
        expect(result.code).toContain(`\nsketch(${call}, () => {`);
        expect(result.sketch).toEqual(lie);
      }
      for (const back of [false, true]) {
        const { scene, code, made } = stage('jog', JOG);
        const lie = wallOf(back ? made.middleWall('back') : made.middleWall());
        expect(lie.normal[2]).toBe(0);
        const result = await clicked(scene, code, lie);
        expect(result.args).toBe(back ? 'jg.middleWall("back")' : 'jg.middleWall()');
        expect(result.sketch).toEqual(lie);
      }
    });

    it('a jog with no variable is bound to one', async () => {
      const { scene, code } = stage('jog', `jog(s.geometries.l1, 5).name('Jog 1')`);
      const far = { normal: [0, 0, 1], at: 9 };
      const result = await clicked(scene, code, far);
      expect(result.args).toBe('jg.farWall()');
      expect(result.code).toContain(`\nconst jg = jog(s.geometries.l1, 5).name('Jog 1')\n`);
      expect(result.code).toContain(`\nsketch(jg.farWall(), () => {`);
      expect(result.sketch).toEqual(far);
    });
  });

  describe('after a bend', () => {
    const BEND = `const bd = bend(s.geometries.l1).name('Bend 1')`;

    it('the wall that stayed: the sketch lies on it, where sketch(tb.endFaces()) found a face that is not planar', async () => {
      const { scene, code } = stage('bend', BEND);
      const top = { normal: [0, 0, 1], at: 2 };
      const result = await clicked(scene, code, top);
      expect(result.args).toBe('bd.fixedWall()');
      expect(result.code).toContain(`\nsketch(bd.fixedWall(), () => {`);
      expect(result.sketch).toEqual(top);
    });

    it('the wall that moved, both skins, and the back of the wall that stayed', async () => {
      for (const [call, back] of [['bd.farWall()', false], ['bd.farWall("back")', true]] as const) {
        const { scene, code, made } = stage('bend', BEND);
        const lie = wallOf(back ? made.farWall('back') : made.farWall());
        expect(Math.abs(lie.normal[0])).toBe(1);
        const result = await clicked(scene, code, lie);
        expect(result.args).toBe(call);
        expect(result.code).toContain(`\nsketch(${call}, () => {`);
        expect(result.sketch).toEqual(lie);
      }
      const { scene, code } = stage('bend', BEND);
      const bottom = { normal: [0, 0, -1], at: 0 };
      const result = await clicked(scene, code, bottom);
      expect(result.args).toBe('bd.fixedWall("back")');
      expect(result.sketch).toEqual(bottom);
    });

    it('a bend with no variable is bound to one', async () => {
      const { scene, code } = stage('bend', `bend(s.geometries.l1).name('Bend 1')`);
      const top = { normal: [0, 0, 1], at: 2 };
      const result = await clicked(scene, code, top);
      expect(result.args).toBe('bd.fixedWall()');
      expect(result.code).toContain(`\nconst bd = bend(s.geometries.l1).name('Bend 1')\n`);
      expect(result.sketch).toEqual(top);
    });
  });

  describe('a plane on a wall', () => {
    it('is written through the fold too', async () => {
      const { scene, code } = stage('jog', `const jg = jog(s.geometries.l1, 5).name('Jog 1')`);
      const base = await routes.serve(routes.engineHost(fakeServer, scene, code));
      const pick = pickAt(scene, { normal: [0, 0, 1], at: 9 });
      const body = { feature: 'plane', type: 'offset', offset: 0, bases: [{ kind: 'pick', entity: pick }] };
      const preview = await post(`${base}/apply-feature`, { ...body, preview: true });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.preview).toBe('plane(jg.farWall())');
    });
  });

  describe('what the written reference refuses', () => {
    it('sketch(tb.endFaces()) after a jog, by hand: refused, naming the jog\'s walls', () => {
      const code = `${staged(`const jg = jog(s.geometries.l1, 5).name('Jog 1')`, 'jog')}sketch(tb.endFaces(), () => { line([70, 10], [70, 30]) })\n`;
      const errors = runFluid(code).getAllSceneObjects().map(obj => obj.getError()).filter((error): error is string => !!error);
      expect(errors[0]).toBe(
        'The selection names 5 faces that are not on one plane, so it gives no plane to build on.\n'
        + 'Hint: A fold left that face as walls on different planes. Name one wall through the fold: '
        + 'jg.fixedWall(), jg.middleWall() or jg.farWall(), with jg the jog "Jog 1".',
      );
    });
  });
});
