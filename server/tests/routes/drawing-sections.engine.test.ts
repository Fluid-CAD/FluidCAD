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
});
