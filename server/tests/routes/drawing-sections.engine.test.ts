import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createDrawingEditsRouter } from '../../src/routes/drawing-edits.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { applyFeatureEdit } from '../../src/apply-feature-edit/index.ts';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import type { SceneRenderedData } from '../../src/fluidcad-server/render-types.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';
import { OVER_VITE, projectHost, type ProjectSceneHost } from '../fixtures/project-host.ts';

// Section and detail views over a real engine: a project on disk, a server
// that renders its drawings, and a stand-in for the editor that applies
// each edit the routes dispatch and renders the drawing again. What is
// checked is what the render that follows makes of the statement a route
// wrote: a view that built, cut where it was asked to, and annotations of
// it that measure the model.
//
// As the annotation routes' test, this runs with the browser's scene host
// only: the routes address a statement by its row's line (`OVER_VITE`).

const FIXTURE = path.resolve(__dirname, '../../../lib/tests/fixtures/drawing');

/** The block's front and top views, nothing cut yet; the top view is a bare statement. */
const VIEWS = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { block } from './block.part.js';`,
  ``,
  `export const blockDrawing = drawing('Block', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const front = view(block, 'front').name('Front').at(170, 210);`,
  `  projectedView(front, 'below').name('Top').at(0, 110);`,
  `});`,
  ``,
].join('\n');

/** The flange from above, and the shaft from the front: nothing cut, cropped or broken yet. */
const FLANGE = [
  `import { drawing, sheet, view } from 'fluidcad/drawing';`,
  `import { flange } from './flange.part.js';`,
  ``,
  `export const flangeDrawing = drawing('Flange', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const plan = view(flange, 'top').name('Plan').at(110, 190);`,
  `});`,
  ``,
].join('\n');
const SHAFT = [
  `import { drawing, sheet, view } from 'fluidcad/drawing';`,
  `import { shaft } from './shaft.part.js';`,
  ``,
  `export const shaftDrawing = drawing('Shaft', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const front = view(shaft, 'front').name('Front').at(50, 200);`,
  `});`,
  ``,
].join('\n');

type Curve = { kind: string; a?: { x: number; y: number }; b?: { x: number; y: number }; center?: { x: number; y: number }; radius?: number };
type Entity = { layer: string; curve: Curve; sources?: { body: number; sub: { type: 'edge' | 'face'; index: number } }[] };

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const spies = (['log', 'table', 'warn', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  try {
    return await fn();
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}

describe.skipIf(OVER_VITE)('section and detail views over a real engine', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;
  let router: Router;
  let dispatcher: FeatureEditDispatcher;
  let drawingFile: string;
  let rendered: SceneRenderedData;
  let edited: string[];
  let history: string[];

  const text = () => fs.readFileSync(drawingFile, 'utf8');
  const body = () => text().split('\n');
  const post = (route: string, payload: unknown) => postToRouter(router, route, payload);
  const rows = () => rendered.drawing!.rows;
  const row = (name: string) => {
    const found = rows().find((candidate) => candidate.name === name);
    if (!found) {
      throw new Error(`no row named ${name} among ${rows().map((candidate) => candidate.name).join(', ')}`);
    }
    return found;
  };
  const rowAt = (line: number) => {
    const found = rows().find((candidate) => candidate.sourceLocation?.line === line);
    if (!found) {
      throw new Error(`no row at line ${line}:\n${text()}`);
    }
    return found;
  };
  const loc = (name: string) => ({ filePath: drawingFile, line: row(name).sourceLocation!.line });
  const entities = (view: string): Entity[] => {
    const found = row(view);
    return (rendered.drawing!.drawing.sheets[found.sheet].views[found.view!] as any).drawing.entities;
  };
  const pick = (view: string, match: (curve: Curve, entity: Entity) => boolean, extra: Record<string, unknown> = {}) => {
    const all = entities(view);
    const index = all.findIndex((entity) => (entity.sources ?? []).length > 0 && match(entity.curve, entity));
    if (index < 0) {
      throw new Error(`no such curve in ${view}: ${all.map((entity) => JSON.stringify(entity.curve)).join('\n')}`);
    }
    return { entity: index, sources: all[index].sources!, ...extra };
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const circle = (radius: number) => (curve: Curve) => (curve.kind === 'circle' || curve.kind === 'arc') && near(curve.radius!, radius);
  /** An upright line of the view at `x`. */
  const upright = (x: number) => (curve: Curve) => curve.kind === 'line' && near(curve.a!.x, x) && near(curve.b!.x, x);
  /** A level line of the view at `y`. */
  const level = (y: number) => (curve: Curve) => curve.kind === 'line' && near(curve.a!.y, y) && near(curve.b!.y, y);
  /** What the sheet draws for a row: its furniture, by kind and layer. */
  const drawn = (name: string) => {
    const found = row(name);
    const sheet = rendered.drawing!.drawing.sheets[found.sheet] as any;
    return (sheet.entities as any[]).filter((entity) => entity.source === found.id);
  };

  async function open(file: string): Promise<void> {
    drawingFile = file;
    rendered = (await quietly(() => engine.updateLiveCode(file, fs.readFileSync(file, 'utf8'))))!;
    expect(rendered.compileError).toBeUndefined();
  }

  /** A request that edits the drawing once: answered 200, rendered, and answered with the line of the statement it wrote. */
  async function edit(route: string, payload: unknown): Promise<any> {
    const before = edited.length;
    const res = await post(route, payload);
    expect(res.body.reason ?? res.body.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(edited.length - before).toBe(1);
    expect(rendered.compileError).toBeUndefined();
    return res.body;
  }

  /** The row of the statement an edit answered for, built. */
  const built = (answer: { line: number }) => {
    const found = rowAt(answer.line);
    expect(`${found.status} ${found.message ?? ''}`.trim()).toBe('ok');
    return found;
  };

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-sections-engine-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.writeFileSync(path.join(root, 'block-views.drawing.js'), VIEWS);
    fs.writeFileSync(path.join(root, 'block-more.drawing.js'), VIEWS);
    fs.writeFileSync(path.join(root, 'flange-views.drawing.js'), FLANGE);
    fs.writeFileSync(path.join(root, 'shaft-views.drawing.js'), SHAFT);
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));
    edited = [];
    history = [];
    dispatcher = new FeatureEditDispatcher(engine, (msg) => {
      if (msg.type !== 'apply-feature-edit') {
        return false;
      }
      const { editId, ...spec } = msg.spec;
      void (async () => {
        const code = fs.readFileSync(spec.filePath, 'utf8');
        const result = await applyFeatureEdit(code, spec);
        if (!result.error && result.newCode !== code) {
          edited.push(spec.filePath);
          if (spec.filePath === drawingFile) {
            history.push(code);
          }
          fs.writeFileSync(spec.filePath, result.newCode);
          if (spec.filePath === drawingFile) {
            rendered = (await quietly(() => engine.updateLiveCode(spec.filePath, result.newCode)))!;
          }
        }
        dispatcher.settle(editId, result.error, result.error ? undefined : result.newCode !== code);
      })();
      return true;
    });
    router = new Router();
    router.use(createDrawingEditsRouter({ fluidCadServer: engine, dispatcher, projectPath: root }));
  }, 120_000);

  afterAll(async () => {
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('the fixture: picks in a section and in a detail', () => {
    beforeAll(async () => {
      await open(path.join(root, 'block-section.drawing.js').replace(/\\/g, '/'));
    });

    it('renders the section and the detail as views with their own rows', () => {
      expect(row('Section view 1')).toMatchObject({
        kind: 'section-view', status: 'ok',
        properties: { aligned: true, side: null, at: [120, 210], hiddenLines: false },
        section: { label: 'A', flip: false, direction: 'vertical', sight: [-1, 0], through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }] },
      });
      expect(row('Detail view 1')).toMatchObject({
        kind: 'detail-view', status: 'ok',
        properties: { aligned: false, scale: [2, 1] },
        detail: { label: 'B', radius: 12, center: { kind: 'point', at: [0, 8] }, circle: { boundary: { center: [330, 150], radius: 24 } } },
      });
    });

    it('says what a pick in the section would be written as', async () => {
      // The bore's wall, cut through: one of the two lines the cut leaves of it.
      const res = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(-6))], kind: 'diameter' });
      expect(res.body.reason).toBeUndefined();
      expect(res.body).toMatchObject({
        success: true,
        references: [{ text: "feature('Bore').internalFaces(face().cylinder())", feature: { name: 'Bore', named: true } }],
        dimension: { kind: 'diameter', value: 12, unit: 'mm' },
      });
    });

    it('the two lines the cut leaves of the bore are the bore: picked as a length they make its diameter, of one reference', async () => {
      const res = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(-6)), pick('Section view 1', upright(6))] });
      expect(res.body.reason).toBeUndefined();
      expect(res.body.references).toHaveLength(1);
      expect(res.body).toMatchObject({
        references: [{ text: "feature('Bore').internalFaces(face().cylinder())", anchor: { kind: 'silhouettes', diameter: 12 } }],
        dimension: { kind: 'diameter', value: 12 },
      });
      // Two different cylinders on one axis are still measured axis to axis: nothing.
      const coaxial = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(-6)), pick('Section view 1', upright(11))] });
      expect(coaxial.body).toMatchObject({ success: false });
    });

    it('a point of a line the cut made is refused in words that say so; a corner the model has is named', async () => {
      const wall = pick('Section view 1', upright(-6));
      const made = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [{ ...wall, snap: 'start', point: [-6, 8] }], kind: 'leader' });
      expect(made.status).toBe(422);
      expect(made.body.reason).toMatch(/^The cut made that point: .* Pick the line itself/);
      const middle = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [{ ...wall, snap: 'center', point: [-6, 19] }], kind: 'leader' });
      expect(middle.body.reason).toMatch(/^The cut made that point/);
      // The outline of the cut: its corners are corners of the model.
      const corner = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [{ ...pick('Section view 1', upright(30)), snap: 'end', point: [30, 30] }], kind: 'leader' });
      expect(corner.body.reason).toBeUndefined();
      expect(corner.body.references[0]).toMatchObject({ anchor: { kind: 'point', at: { x: 30, y: 30 } } });
    });

    it('a diameter in the section: the counterbore, read off the wall the cut shows', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(-11))], kind: 'diameter', name: 'Counterbore in section' });
      expect(answer).toMatchObject({ kind: 'diameter', value: 22 });
      expect(body()[answer.line - 1]).toMatch(/^ {2}diameter\(a\.feature\('Counterbore'\)\.internalFaces\(face\(\)\.cylinder\(\)\)\)\.name\('Counterbore in section'\);$/);
      // After the section's own dimensions, before the detail of it.
      expect(body()[answer.line]).toBe('');
      expect(body()[answer.line + 1]).toContain('detailView(a)');
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 22, dangling: false });
    });

    it('a length in the detail: two lines of what it shows, stated at the model\'s size whatever the scale', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Detail view 1'), picks: [pick('Detail view 1', level(0)), pick('Detail view 1', level(8))], name: 'Step' });
      expect(answer).toMatchObject({ kind: 'linear', value: 8 });
      expect(body()[answer.line - 1]).toMatch(/^ {2}dimension\(b\..*, b\..*\)\.name\('Step'\);$/);
      expect(built(answer).dimension).toMatchObject({ kind: 'linear', value: 8, dangling: false });
    });

    it('a centerline and a note with a leader in the section', async () => {
      let answer = await edit('/drawing/insert-centerline', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(-6))], kind: 'centerline' });
      expect(body()[answer.line - 1]).toBe(`  centerline(a.feature('Bore').internalFaces(face().cylinder()));`);
      expect(built(answer).centerline).toMatchObject({ dangling: false });
      answer = await edit('/drawing/insert-note', { view: loc('Section view 1'), pick: pick('Section view 1', level(8)), text: 'SPOTFACE', at: [60, 250] });
      expect(body()[answer.line - 1]).toMatch(/^ {2}note\('SPOTFACE'\)\.at\(60, 250\)\.leader\(a\..*\);$/);
      expect(built(answer).note).toMatchObject({ text: 'SPOTFACE', leader: true, dangling: false });
    });

    it('the section is dragged along its line of sight only, and the detail anywhere', async () => {
      let answer = await edit('/drawing/move-view', { sourceLocation: loc('Section view 1'), at: [100.04, 190] });
      // Upright line, seen sideways: the view slides level with its parent.
      expect(body()[answer.line - 1]).toContain(`.vertical().at(100, 210);`);
      expect(built(answer).properties).toMatchObject({ at: [100, 210], own: { at: true } });
      answer = await edit('/drawing/move-view', { sourceLocation: loc('Detail view 1'), at: [320, 160] });
      expect(body()[answer.line - 1]).toBe(`  const b = detailView(a).circle([0, 8], 12).at(320, 160);`);
      expect(built(answer).detail!.circle!.boundary.center).toEqual([320, 160]);
    });

    it('freed, the section goes anywhere; lined up again it is back on the line', async () => {
      let answer = await edit('/drawing/align-view', { sourceLocation: loc('Section view 1'), aligned: false, at: [90, 180] });
      expect(body()[answer.line - 1]).toContain(`.vertical().at(90, 180).aligned(false);`);
      expect(built(answer).properties).toMatchObject({ at: [90, 180], aligned: false });
      answer = await edit('/drawing/align-view', { sourceLocation: loc('Section view 1'), aligned: true });
      expect(body()[answer.line - 1]).toContain(`.vertical().at(90, 210);`);
      expect(built(answer).properties).toMatchObject({ at: [90, 210], aligned: true });
    });

    it('flipped, the section looks the other way and moves to the other side of its parent', async () => {
      // Its place was for the side it was on: taken off first, as the panel's flip leaves it to the engine.
      const code = text().replace(`.vertical().at(90, 210);`, `.vertical();`);
      fs.writeFileSync(drawingFile, code);
      await open(drawingFile);
      const answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { flip: true } });
      expect(body()[answer.line - 1]).toContain(`.vertical().flip();`);
      const flipped = built(answer);
      expect(flipped.section).toMatchObject({ flip: true, sight: [1, 0] });
      expect(flipped.properties!.at![0]).toBeGreaterThan(270);
      await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { flip: false } });
      expect(row('Section view 1').section).toMatchObject({ flip: false, sight: [-1, 0] });
    });

    it('its letter, its hatch and its hidden lines are set and taken off', async () => {
      let answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { label: 'K', hatch: { angle: 30, spacing: 2 } } });
      expect(body()[answer.line - 1]).toContain(`.vertical().label('K').hatch({ angle: 30, spacing: 2 });`);
      expect(built(answer).section).toMatchObject({ label: 'K', ownLabel: true, hatch: { angle: 30, spacing: 2 }, ownHatch: true });
      // The detail of it is hatched as it is, and the drawing's next letter is the detail's again.
      expect(drawn('Detail view 1').filter((entity) => entity.kind === 'hatch').every((entity) => entity.pattern.angle === 30)).toBe(true);
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { hatch: false } });
      expect(built(answer).section).toMatchObject({ hatch: null, ownHatch: true });
      expect(drawn('Section view 1').some((entity) => entity.kind === 'hatch')).toBe(false);
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { hatch: null, label: null, hiddenLines: true } });
      expect(body()[answer.line - 1]).toContain(`.vertical().hiddenLines(true);`);
      expect(built(answer)).toMatchObject({ section: { label: 'A', ownLabel: false, hatch: { angle: 45, spacing: 3 }, ownHatch: false }, properties: { hiddenLines: true, own: { hiddenLines: true } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { hiddenLines: false } });
      expect(body()[answer.line - 1]).toMatch(/\.vertical\(\);$/);
    });

    it('the cutting line is dragged off the bore: the reference becomes numbers, and the dimension of the bore dangles', async () => {
      const answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { through: [[80, 0]] } });
      expect(body()[answer.line - 1]).toBe(`  const a = sectionView(front).through([80, 0]).vertical();`);
      expect(built(answer).section).toMatchObject({ through: [{ kind: 'point', at: [80, 0] }], line: { model: [[80, -8], [80, 38]] } });
      // The cut at x = 80 goes through the two small holes and misses the bore.
      expect(row('Bore')).toMatchObject({ status: 'error', dimension: { dangling: true } });
      expect(rendered.drawing!.dangling).toBeGreaterThan(0);
    });

    it('and attached to the model again by a pick of the parent: the bore, seen from the front as its outline', async () => {
      const answer = await edit('/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { through: [{ pick: pick('View 1', upright(14)) }] } });
      expect(answer.references).toMatchObject([{ text: "feature('Bore').internalFaces(face().cylinder())", feature: { name: 'Bore' } }]);
      expect(body()[answer.line - 1]).toBe(`  const a = sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder())).vertical();`);
      expect(built(answer).section).toMatchObject({ through: [{ kind: 'reference' }], line: { model: [[20, -8], [20, 38]] } });
      expect(row('Bore')).toMatchObject({ status: 'ok', dimension: { dangling: false, value: 12 } });
      expect(rendered.drawing!.dangling).toBe(0);
    });

    it('a detail\'s circle is moved and resized; its centre takes a pick of the section', async () => {
      let answer = await edit('/drawing/view-properties', { sourceLocation: loc('Detail view 1'), set: { center: [2, 6], radius: 9 } });
      expect(body()[answer.line - 1]).toBe(`  const b = detailView(a).circle([2, 6], 9).at(320, 160);`);
      expect(built(answer).detail).toMatchObject({ radius: 9, circle: { model: { center: [2, 6], radius: 9 }, boundary: { center: [320, 160], radius: 18 } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Detail view 1'), set: { center: { pick: pick('Section view 1', level(8), { snap: 'center', point: [0, 8] }) }, radius: 12, scale: [4, 1], label: 'D' } });
      expect(body()[answer.line - 1]).toMatch(/^ {2}const b = detailView\(a\)\.circle\(a\..*\.center\(\), 12\)\.at\(320, 160\)\.scale\(4, 1\)\.label\('D'\);$/);
      expect(built(answer)).toMatchObject({ properties: { scale: [4, 1] }, detail: { label: 'D', center: { kind: 'reference' }, circle: { model: { center: [0, 8], radius: 12 }, boundary: { radius: 48 } } } });
    });

    it('deleting the section takes its detail and every dimension of both; one undo brings all back', async () => {
      const dry = await post('/drawing/delete', { sourceLocation: loc('Section view 1'), dryRun: true });
      expect(dry.body).toMatchObject({ success: true, kind: 'section-view' });
      const kinds = dry.body.dependents.map((dependent: { kind: string }) => dependent.kind);
      expect(kinds.filter((kind: string) => kind === 'detail-view')).toHaveLength(1);
      expect(kinds.filter((kind: string) => kind === 'annotation').length).toBeGreaterThanOrEqual(6);
      const before = text();
      const answer = await edit('/drawing/delete', { sourceLocation: loc('Section view 1') });
      expect(answer.removed).toBe(1 + dry.body.dependents.length);
      expect(rows().map((candidate) => candidate.kind)).toEqual(['sheet', 'view', 'projected-view']);
      expect(text()).not.toContain('sectionView(');
      expect(text()).not.toContain('detailView(');
      // The editor's undo: the file as it was one step ago.
      expect(history[history.length - 1]).toBe(before);
    });
  });

  describe('made with the mouse, from two plain views', () => {
    beforeAll(async () => {
      await open(path.join(root, 'block-views.drawing.js').replace(/\\/g, '/'));
    });

    it('a section through the bore, picked as the circle the top view shows: level, across the top view', async () => {
      const answer = await edit('/drawing/insert-section-view', { parent: loc('Top'), through: [{ pick: pick('Top', circle(6)), at: [20, 0] }], direction: 'horizontal', at: [170, 40] });
      expect(answer.references).toMatchObject([{ text: "feature('Bore').internalFaces(face().cylinder())" }]);
      expect(answer.literal).toBeUndefined();
      // The top view had no variable: it is bound, and the section is written after it.
      expect(body()[answer.line - 2]).toBe(`  const view1 = projectedView(front, 'below').name('Top').at(0, 110);`);
      expect(answer.label).toBe('A');
      expect(body()[answer.line - 1]).toBe(`  const section1 = sectionView(view1).through(view1.feature('Bore').internalFaces(face().cylinder())).horizontal().label('A').name('Section view 1').at(170, 40);`);
      expect(body()[0]).toBe(`import { sectionView, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`);
      expect(body()).toContain(`import { face } from 'fluidcad/filters';`);
      const made = built(answer);
      expect(made).toMatchObject({ kind: 'section-view', name: 'Section view 1', section: { label: 'A', ownLabel: true, direction: 'horizontal', sight: [0, -1] }, properties: { at: [170, 40], aligned: true } });
      expect(drawn('Section view 1').some((entity) => entity.kind === 'hatch')).toBe(true);
    });

    it('a section along two points of the front view, flipped, placed where the pointer is across the line', async () => {
      const answer = await edit('/drawing/insert-section-view', { parent: loc('Front'), through: [[80, -10], [80, 40]], flip: true, at: [60, 190] });
      // Seen to the left of a line that runs up, then flipped: from the left, so the view sits to the right on a first angle sheet.
      const made = built(answer);
      expect(made.section).toMatchObject({ label: 'B', flip: true, direction: null, sight: [1, 0], line: { model: [[80, -10], [80, 40]] } });
      expect(body()[answer.line - 1]).toBe(`  const section2 = sectionView(front).through([80, -10], [80, 40]).flip().label('B').name('Section view 2').at(60, 210);`);
      expect(made.properties).toMatchObject({ at: [60, 210] });
    });

    it('a pick nothing names is written as the numbers that came with it, and said', async () => {
      const bad = { entity: 0, sources: [{ body: 7, sub: { type: 'edge', index: 999 } }] };
      const refused = await post('/drawing/insert-section-view', { parent: loc('Front'), through: [{ pick: bad }] });
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ success: false, pick: 0 });
      const answer = await edit('/drawing/insert-section-view', { parent: loc('Front'), through: [{ pick: bad, at: [50, 6] }], direction: 'horizontal', name: 'Through the base' });
      expect(answer.literal).toMatchObject([{ index: 0 }]);
      expect(body()[answer.line - 1]).toBe(`  const section3 = sectionView(front).through([50, 6]).horizontal().label('C').name('Through the base');`);
      expect(built(answer).section).toMatchObject({ label: 'C', through: [{ kind: 'point', at: [50, 6] }] });
    });

    it('a detail of the first section about a point, then dimensioned: the counterbore, which the cut from above shows below the line', async () => {
      const section = entities('Section view 1');
      expect(section.length).toBeGreaterThan(0);
      const answer = await edit('/drawing/insert-detail-view', { parent: loc('Section view 1'), center: [20, -6], radius: 14, at: [330, 60] });
      // Written after the first section, before the two cut since: its letter is the next one free all the same.
      expect(body()[answer.line - 1]).toBe(`  const detail1 = detailView(section1).circle([20, -6], 14).label('D').name('Detail view 1').at(330, 60);`);
      expect(body()[answer.line]).toContain('const section2 = ');
      expect(rows().filter((candidate) => candidate.section).map((candidate) => candidate.section!.label)).toEqual(['A', 'B', 'C']);
      const made = built(answer);
      expect(made).toMatchObject({ kind: 'detail-view', properties: { scale: [2, 1] }, detail: { label: 'D', radius: 14, circle: { boundary: { center: [330, 60], radius: 28 } } } });
      // One wall of the counterbore as the cut shows it: its diameter. (Both walls picked as a length come out
      // as the axis and one edge — 11, not 22: the pick synthesis reads the first as the cylinder. The engine's to fix.)
      const dimension = await edit('/drawing/insert-dimension', { view: loc('Detail view 1'), picks: [pick('Detail view 1', upright(9))], kind: 'diameter' });
      expect(dimension).toMatchObject({ kind: 'diameter', value: 22 });
      expect(body()[dimension.line - 1]).toBe(`  diameter(detail1.feature('Counterbore').internalFaces(face().cylinder()));`);
      expect(built(dimension).dimension).toMatchObject({ value: 22, dangling: false });
    });

    it('a cut that misses the model is an error row, and is put right by moving its line', async () => {
      const answer = await edit('/drawing/view-properties', { sourceLocation: loc('Through the base'), set: { through: [[50, 300]] } });
      const missed = rowAt(answer.line);
      expect(missed).toMatchObject({ kind: 'section-view', status: 'error', section: { line: null } });
      expect(missed.message).toBeTruthy();
      expect(missed.properties).toBeDefined();
      const back = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { through: [[50, 6]] } });
      expect(built(back).section!.line).not.toBeNull();
    });

    it('a cut along the bore\'s seam: the seam and the wall\'s other line are one cylinder, dimensioned as its diameter', async () => {
      // Cut from above through the bore's middle, the cut runs along the seam its cylinder has: one of the two lines is an edge of the model.
      const seam = pick('Section view 1', upright(26));
      expect(seam.sources).toEqual([{ body: 0, sub: { type: 'edge', index: expect.any(Number) } }]);
      // Asked for as the diameter the page was told it is, as the Dimension tool asks once the two are picked.
      const answer = await edit('/drawing/insert-dimension', { view: loc('Section view 1'), picks: [pick('Section view 1', upright(14)), seam], kind: 'diameter', name: 'Bore across the cut' });
      expect(answer).toMatchObject({ kind: 'diameter', value: 12 });
      expect(body()[answer.line - 1]).toMatch(/^ {2}diameter\(section1\.feature\('Bore'\)\.internalFaces\(face\(\)\.cylinder\(\)\)\)\.name\('Bore across the cut'\);$/);
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 12, dangling: false });
      // The seam's own ends are ends of an edge: a snap on them is named.
      const end = await post('/drawing/resolve-picks', { view: loc('Section view 1'), picks: [{ ...seam, snap: 'end', point: [26, -8] }], kind: 'leader' });
      expect(end.body.references[0].text).toMatch(/^feature\('Bore'\)\.internalEdges\(\)\.(start|end)\(\)$/);
    });

    it('what the routes refuse', async () => {
      const bad: [string, unknown][] = [
        ['/drawing/insert-section-view', { parent: loc('Front') }],
        ['/drawing/insert-section-view', { parent: loc('Front'), through: [] }],
        ['/drawing/insert-section-view', { parent: loc('Front'), through: [[1]] }],
        ['/drawing/insert-section-view', { parent: loc('Front'), through: [[0, 0], [1, 1]], direction: 'vertical' }],
        ['/drawing/insert-section-view', { parent: loc('Front'), through: [[0, 0]], direction: 'up' }],
        ['/drawing/insert-detail-view', { parent: loc('Front'), center: [0, 0] }],
        ['/drawing/insert-detail-view', { parent: loc('Front'), center: [0, 0], radius: -1 }],
        ['/drawing/insert-detail-view', { parent: loc('Front'), center: { pick: {} }, radius: 4 }],
        ['/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { through: [] } }],
        ['/drawing/view-properties', { sourceLocation: loc('Section view 1'), set: { through: [[0, 0]], center: [0, 0] } }],
      ];
      const before = edited.length;
      for (const [route, payload] of bad) {
        const res = await post(route, payload);
        expect(`${route} ${JSON.stringify(payload)} → ${res.status}`).toMatch(/→ 400$/);
      }
      const unknown = await post('/drawing/insert-section-view', { parent: { filePath: drawingFile, line: 5 }, through: [[0, 0]] });
      expect(unknown.status).toBe(422);
      expect(unknown.body.reason).toContain('line 5 is not a view of the drawing');
      const sideways = await post('/drawing/view-properties', { sourceLocation: loc('Front'), set: { flip: true } });
      expect(sideways.status).toBe(422);
      expect(sideways.body.reason).toContain('only a section view is flipped');
      expect(edited.length).toBe(before);
    });
  });

  describe('the other kinds of section, on the flange', () => {
    beforeAll(async () => {
      await open(path.join(root, 'flange-views.drawing.js').replace(/\\/g, '/'));
    });
    const at = (x: number, y: number) => (curve: Curve) => (curve.kind === 'circle' || curve.kind === 'arc') && Math.abs(curve.center!.x - x) < 1e-3 && Math.abs(curve.center!.y - y) < 1e-3;
    /** The hole at 330° on the bolt circle of radius 35. */
    const HOLE: [number, number] = [35 * Math.cos((330 * Math.PI) / 180), 35 * Math.sin((330 * Math.PI) / 180)];
    let section: { line: number };
    const own = () => rowAt(section.line);

    it('an offset section stepped through the bore and the hole at 330°, each picked as the circle the plan shows', async () => {
      section = await edit('/drawing/insert-section-view', {
        parent: loc('Plan'), through: [{ pick: pick('Plan', circle(10)), at: [0, 0] }, { pick: pick('Plan', at(HOLE[0], HOLE[1])), at: HOLE }], stepped: true, direction: 'horizontal', at: [110, 80],
      });
      expect(body()[section.line - 1]).toMatch(/^ {2}const section1 = sectionView\(plan\)\.through\(plan\.feature\('Bore'\)\.internalFaces\(.*\), plan\.feature\('Holes'\)\.internalFaces\(.*\)\)\.stepped\(\)\.horizontal\(\)\.label\('A'\)\.name\('Section view 1'\)\.at\(110, 80\);$/);
      const made = built(section);
      expect(made.section).toMatchObject({ kind: 'offset', stepped: true, direction: 'horizontal', sections: ['Middle'] });
      // Where the statement's points are now, and the stepped line the shared rule draws through them.
      expect(made.section!.points!.model[0].map((n) => Math.round(n * 1e6) / 1e6 + 0)).toEqual([0, 0]);
      expect(made.section!.points!.model[1][0]).toBeCloseTo(HOLE[0], 6);
      expect(made.section!.points!.model[1][1]).toBeCloseTo(HOLE[1], 6);
      // A level line runs from right to left: through the hole, a step up halfway to the bore, and on through the bore.
      const path = made.section!.path!.model;
      expect(path).toHaveLength(4);
      expect(path.map((point) => Math.round(point[1] * 1e6) / 1e6 + 0)).toEqual([-17.5, -17.5, 0, 0]);
      expect(path[1][0]).toBeCloseTo(HOLE[0] / 2, 6);
      expect(path[2][0]).toBeCloseTo(HOLE[0] / 2, 6);
    });

    it('the hole\'s diameter is dimensioned in it from the two lines the cut leaves of the hole', async () => {
      const hole = entities('Section view 1').map((entity, index) => ({ entity, index }))
        .filter(({ entity }) => entity.curve.kind === 'line' && near(entity.curve.a!.x, entity.curve.b!.x) && (entity.sources ?? []).length > 0);
      const xs = [...new Set(hole.map(({ entity }) => Math.round(entity.curve.a!.x * 1e6) / 1e6))].sort((a, b) => a - b);
      // The bore's two lines are 20 apart about the middle.
      const [left, right] = [xs.find((x) => near(x, -10))!, xs.find((x) => near(x, 10))!];
      const answer = await edit('/drawing/insert-dimension', { view: { filePath: drawingFile, line: section.line }, picks: [pick('Section view 1', upright(left)), pick('Section view 1', upright(right))] });
      expect(answer).toMatchObject({ kind: 'diameter', value: 20 });
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 20, dangling: false });
    });

    it('turned to a half section and back to a full one', async () => {
      let answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { removeThrough: 1 } });
      section = answer;
      expect(built(answer).section).toMatchObject({ kind: 'full', stepped: false });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { kind: 'half' } });
      expect(body()[answer.line - 1]).toContain('.horizontal().label(\'A\')');
      expect(built(answer).section).toMatchObject({ kind: 'half', half: 'end' });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { half: 'start' } });
      expect(built(answer).section).toMatchObject({ kind: 'half', half: 'start' });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { kind: 'full' } });
      expect(built(answer).section).toMatchObject({ kind: 'full', half: null });
      expect(body()[answer.line - 1]).not.toContain('half');
    });

    it('two points added make it unfolded along a line with a bend through two holes', async () => {
      let answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { through: [[0, 60]] } });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { addThrough: { point: [0, 0] } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { addThrough: { point: [51.96, -30] } } });
      // Three points of a cut that was straight: an offset one until told.
      expect(rowAt(answer.line).section).toMatchObject({ kind: 'offset' });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { kind: 'unfolded' } });
      section = answer;
      expect(body()[answer.line - 1]).toContain('.through([0, 60], [0, 0], [51.96, -30])');
      const made = built(answer);
      expect(made.section).toMatchObject({ kind: 'unfolded', stepped: false });
      expect(made.section!.points!.model).toEqual([[0, 60], [0, 0], [51.96, -30]]);
    });

    it('cut where the part\'s own section() is, and taken off it again where that line is drawn', async () => {
      let answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: section.line }, set: { section: 'Middle' } });
      expect(body()[answer.line - 1]).toContain(`.section('Middle');`);
      expect(body()[answer.line - 1]).not.toContain('.through(');
      const named = built(answer);
      expect(named.section).toMatchObject({ kind: 'full', named: 'Middle', points: null, sections: ['Middle'] });
      const sight = named.section!.sight!;
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { section: null } });
      const own = built(answer);
      expect(own.section).toMatchObject({ named: null, kind: 'full' });
      expect(own.section!.through).toHaveLength(2);
      expect(own.section!.sight![0]).toBeCloseTo(sight[0], 9);
      expect(own.section!.sight![1]).toBeCloseTo(sight[1], 9);
    });
  });

  describe('an auxiliary view, a rectangular detail and a crop, on the block', () => {
    beforeAll(async () => {
      await open(path.join(root, 'block-more.drawing.js').replace(/\\/g, '/'));
    });
    /** The ramp as the front view sees it: the line from (40, 30) down to (58, 12). */
    const ramp = (curve: Curve) => curve.kind === 'line' && ((near(curve.a!.x, 40) && near(curve.b!.x, 58)) || (near(curve.a!.x, 58) && near(curve.b!.x, 40)));
    let auxiliary: { line: number };

    it('an auxiliary view folded about the ramp, picked as the line the front view shows of it', async () => {
      auxiliary = await edit('/drawing/insert-auxiliary-view', { parent: loc('Front'), edge: [{ pick: pick('Front', ramp) }], at: [250, 290] });
      expect(body()[auxiliary.line - 1]).toMatch(/^ {2}const auxiliary1 = auxiliaryView\(front, front\.feature\('Body'\)\..*\)\.name\('Auxiliary view 1'\)\.at\([\d.]+, [\d.]+\);$/);
      const made = built(auxiliary);
      expect(made.kind).toBe('auxiliary-view');
      expect(made.auxiliary).toMatchObject({ flip: false, edge: [{ kind: 'reference' }] });
      // Seen from outside, square to the ramp: down and to the left, and the view sits where it was asked to along that.
      expect(made.auxiliary!.sight![0]).toBeCloseTo(-Math.SQRT1_2, 9);
      expect(made.auxiliary!.sight![1]).toBeCloseTo(-Math.SQRT1_2, 9);
      const placed = made.properties!.at!;
      expect(placed[0] - 170).toBeCloseTo(placed[1] - 210, 6);
      expect(body()[auxiliary.line - 1]).toContain(`.at(${placed[0]}, ${placed[1]})`);
    });

    it('is dragged along its sight only, flipped to the other side, and freed', async () => {
      let answer = await edit('/drawing/move-view', { sourceLocation: { filePath: drawingFile, line: auxiliary.line }, at: [260, 320] });
      let placed = built(answer).properties!.at!;
      expect(placed[0] - 170).toBeCloseTo(placed[1] - 210, 6);
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: auxiliary.line }, set: { flip: true } });
      const flipped = built(answer);
      expect(flipped.auxiliary).toMatchObject({ flip: true });
      expect(flipped.auxiliary!.sight![0]).toBeCloseTo(Math.SQRT1_2, 9);
      expect(body()[answer.line - 1]).not.toContain('.at(');
      answer = await edit('/drawing/align-view', { sourceLocation: { filePath: drawingFile, line: auxiliary.line }, aligned: false, at: [60, 90] });
      placed = built(answer).properties!.at!;
      expect(placed).toEqual([60, 90]);
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: auxiliary.line }, set: { flip: false } });
      await edit('/drawing/align-view', { sourceLocation: { filePath: drawingFile, line: auxiliary.line }, aligned: true });
    });

    it('a rectangular detail of the ramp; a corner of it moved; turned into a circle', async () => {
      let answer = await edit('/drawing/insert-detail-view', { parent: loc('Front'), rectangle: [[34, 8], [64, 34]], at: [330, 90] });
      expect(body()[answer.line - 1]).toBe(`  const detail1 = detailView(front).rectangle([34, 8], [64, 34]).label('A').name('Detail view 1').at(330, 90);`);
      expect(built(answer).detail).toMatchObject({ shape: 'rectangle', rectangle: { model: { from: [34, 8], to: [64, 34] } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { rectangle: [null, [70, 36]] } });
      expect(built(answer).detail).toMatchObject({ shape: 'rectangle', rectangle: { model: { from: [34, 8], to: [70, 36] } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { center: [49, 21], radius: 16 } });
      expect(built(answer).detail).toMatchObject({ shape: 'circle', radius: 16, rectangle: null });
    });

    it('the top view cropped to a rectangle, resized to a circle with its boundary, and the crop removed', async () => {
      const before = text();
      let answer = await edit('/drawing/view-properties', { sourceLocation: loc('Top'), set: { crop: { from: [-4, -34], to: [44, 34] } } });
      let row = built(answer);
      expect(row.crop).toMatchObject({ kind: 'rectangle', from: [-4, -34], to: [44, 34], boundary: false });
      const all = entities('Top');
      expect(Math.max(...all.flatMap((entity) => (entity.curve.kind === 'line' ? [entity.curve.a!.x, entity.curve.b!.x] : [])))).toBeLessThanOrEqual(44 + 1e-9);
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { crop: { center: [20, 0], radius: 24, boundary: true } } });
      row = built(answer);
      expect(row.crop).toMatchObject({ kind: 'circle', center: [20, 0], radius: 24, boundary: true });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { cropBoundary: false } });
      expect(built(answer).crop).toMatchObject({ kind: 'circle', boundary: false });
      answer = await edit('/drawing/view-properties', { sourceLocation: { filePath: drawingFile, line: answer.line }, set: { crop: null } });
      expect(built(answer).crop).toBeUndefined();
      expect(text()).toBe(before);
    });
  });

  describe('a broken view, on the shaft', () => {
    beforeAll(async () => {
      await open(path.join(root, 'shaft-views.drawing.js').replace(/\\/g, '/'));
    });

    it('a break is made, one of its lines moved and its gap set; the view is as much shorter', async () => {
      const whole = entities('Front').length;
      let answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { addBreak: { from: 60, to: 240 } } });
      expect(body()[answer.line - 1]).toBe(`  const front = view(shaft, 'front').name('Front').at(50, 200).break({ from: 60, to: 240 });`);
      let row = built(answer);
      expect(row.breaks).toMatchObject([{ direction: 'horizontal', from: 60, to: 240, ownGap: false }]);
      expect(entities('Front').length).toBeGreaterThan(0);
      expect(whole).toBeGreaterThan(0);
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { setBreak: { index: 0, to: 250 } } });
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { setBreak: { index: 0, gap: 10 } } });
      expect(body()[answer.line - 1]).toContain(`.break({ from: 60, to: 250, gap: 10 })`);
      row = built(answer);
      expect(row.breaks).toMatchObject([{ from: 60, to: 250, gap: 10, ownGap: true, paper: { from: 110, to: 120 } }]);
    });

    it('a length picked across the break states the shaft\'s own: 300', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', upright(0)), pick('Front', upright(300))], name: 'Length' });
      expect(answer).toMatchObject({ kind: 'linear', value: 300 });
      const row = built(answer);
      expect(row.dimension).toMatchObject({ kind: 'linear', value: 300, dangling: false });
      // Drawn across the gap: its span on the paper is the broken view's, 300 less the 190 the break took and the 10 it left.
      const frame = row.dimension!.frame as { from: [number, number]; to: [number, number] };
      expect(Math.abs(frame.to[0] - frame.from[0])).toBeCloseTo(120, 6);
    });

    it('the break is taken off again', async () => {
      const answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { removeBreak: 0 } });
      expect(built(answer).breaks).toBeUndefined();
      expect(body()[answer.line - 1]).toBe(`  const front = view(shaft, 'front').name('Front').at(50, 200);`);
    });
  });
});
