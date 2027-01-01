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
import { DimensionFrames } from '../../../lib/drafting/dimension-frame.ts';
import { OVER_VITE, projectHost, type ProjectSceneHost } from '../fixtures/project-host.ts';

// The annotation routes over a real engine: a project on disk, a server
// that renders its drawings, and a stand-in for the editor that applies
// each edit the routes dispatch to the file it names and renders the
// drawing again. Every pick is taken from the display list of the last
// render — the sources of one curve of a view, as the page has them under
// the cursor — and what is checked is what the render that follows makes of
// the statement the route wrote: a row that is not dangling, with the value
// the model has.
//
// The routes address a statement by its row's line, so the lines must be
// the file's: under Vitest, Vite's runner puts its own lines above a
// module's (`OVER_VITE`), and the sequence runs with the browser's scene
// host only (the `browser-host` project of vitest.config.ts).

const FIXTURE = path.resolve(__dirname, '../../../lib/tests/fixtures/drawing');

/** The views of a part and nothing written about them; the last two are bare statements. */
const views = (part: string, name: string) => [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { ${part} } from './${part}.part.js';`,
  ``,
  `export const ${part}Drawing = drawing('${name}', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const front = view(${part}, 'front').name('Front').at(95, 205);`,
  `  projectedView(front, 'below').name('Top').at(0, 95);`,
  `  view(${part}, 'iso').name('Iso').at(330, 105).scale(1, 2).hiddenLines(false);`,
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

describe.skipIf(OVER_VITE)('the annotation routes over a real engine', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;
  let router: Router;
  let dispatcher: FeatureEditDispatcher;
  let drawingFile: string;
  let rendered: SceneRenderedData;
  /** The files the routes' edits went to, in order. */
  let edited: string[];
  /** The editor's undo stacks: a file's text before each edit. */
  let history: Record<string, string[]>;

  const at = (rel: string) => path.join(root, rel).replace(/\\/g, '/');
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

  /** The curves a view draws, as the page has them. */
  const entities = (view: string): Entity[] => {
    const found = row(view);
    return (rendered.drawing!.drawing.sheets[found.sheet].views[found.view!] as any).drawing.entities;
  };
  /** A pick of the first curve of `view` that `match` takes: its place and its sources, as the page sends them. */
  const pick = (view: string, match: (curve: Curve, entity: Entity) => boolean, extra: Record<string, unknown> = {}) => {
    const all = entities(view);
    const index = all.findIndex((entity) => (entity.sources ?? []).length > 0 && match(entity.curve, entity));
    if (index < 0) {
      throw new Error(`no such curve in ${view}: ${all.map((entity) => JSON.stringify(entity.curve)).join('\n')}`);
    }
    return { entity: index, sources: all[index].sources!, ...extra };
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const circle = (radius: number, layer?: string) => (curve: Curve, entity: Entity) =>
    (curve.kind === 'circle' || curve.kind === 'arc') && near(curve.radius!, radius) && (!layer || entity.layer === layer);
  /** A line from `(x1, y1)` to `(x2, y2)` of the view, either way round. */
  const line = (x1: number, y1: number, x2: number, y2: number, layer?: string) => (curve: Curve, entity: Entity) => {
    if (curve.kind !== 'line' || (layer && entity.layer !== layer)) {
      return false;
    }
    const same = (p: { x: number; y: number }, x: number, y: number) => near(p.x, x) && near(p.y, y);
    return (same(curve.a!, x1, y1) && same(curve.b!, x2, y2)) || (same(curve.a!, x2, y2) && same(curve.b!, x1, y1));
  };

  async function open(file: string): Promise<void> {
    drawingFile = file;
    rendered = (await quietly(() => engine.updateLiveCode(file, fs.readFileSync(file, 'utf8'))))!;
    expect(rendered.compileError).toBeUndefined();
  }

  /** A request that edits the drawing once: answered 200, and the statement it wrote is a row of the render that follows, at the line answered. */
  async function edit(route: string, payload: unknown): Promise<any> {
    const before = edited.filter((file) => file === drawingFile).length;
    const res = await post(route, payload);
    expect(res.body.reason ?? res.body.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(edited.filter((file) => file === drawingFile).length - before).toBe(1);
    expect(rendered.compileError).toBeUndefined();
    return res.body;
  }

  /** The row of the statement an edit answered for, built and not dangling. */
  const built = (answer: { line: number }) => {
    const found = rowAt(answer.line);
    expect(`${found.status} ${found.message ?? ''}`.trim()).toBe('ok');
    expect((found.dimension ?? found.centerline ?? found.note)!.dangling).toBe(false);
    return found;
  };

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-annotations-engine-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.writeFileSync(path.join(root, 'plate-views.drawing.js'), views('plate', 'Plate'));
    fs.writeFileSync(path.join(root, 'block-views.drawing.js'), views('block', 'Block'));
    fs.writeFileSync(path.join(root, 'bracket-views.drawing.js'), views('bracket', 'Bracket'));
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));

    edited = [];
    history = {};
    // The editor: an edit is applied to the file it names and saved; the drawing on screen is rendered again.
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
          (history[spec.filePath] ??= []).push(code);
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

  describe('the plate', () => {
    beforeAll(async () => {
      await open(at('plate-views.drawing.js'));
    });

    it('says what a pick would be written as, and writes nothing', async () => {
      const res = await post('/drawing/resolve-picks', { view: loc('Front'), picks: [pick('Front', line(10, 30, 40, 30))] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        success: true,
        references: [{ text: "feature('Boss').endEdges()", tier: 'bucket', snap: null, feature: { name: 'Boss', named: true }, anchor: { kind: 'line' } }],
        dimension: { kind: 'linear', orientation: 'aligned', value: 30, unit: 'mm' },
        wouldName: [],
      });
      expect(edited).toEqual([]);
    });

    it("a named feature's edge: the boss's rim seen from the side is its width", async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(10, 30, 40, 30))] });
      expect(answer).toMatchObject({ success: true, filePath: drawingFile, kind: 'linear', orientation: 'aligned', value: 30 });
      expect(body()[answer.line - 1]).toBe(`  dimension(front.feature('Boss').endEdges());`);
      expect(body()[0]).toBe(`import { dimension, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`);
      expect(built(answer).dimension).toMatchObject({ kind: 'linear', value: 30, text: '30' });
    });

    it("a cylinder's silhouette: the boss seen from the side has a diameter", async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(10, 10, 10, 30, 'outline'))] });
      expect(answer).toMatchObject({ kind: 'diameter', value: 30 });
      // After the view's other dimension.
      expect(body()[answer.line - 2]).toBe(`  dimension(front.feature('Boss').endEdges());`);
      // Something round is written with its class: the bucket alone would name more the day the boss gets another side.
      expect(body()[answer.line - 1]).toBe(`  diameter(front.feature('Boss').sideFaces(face().cylinder()));`);
      expect(body()).toContain(`import { face } from 'fluidcad/filters';`);
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 30, text: 'Ø30' });
    });

    it("a hole's rim: its wall is what is written, and the view it is in is bound to a variable", async () => {
      expect(body()[7]).toBe(`  projectedView(front, 'below').name('Top').at(0, 95);`);
      const answer = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [pick('Top', circle(6))] });
      expect(answer).toMatchObject({ kind: 'diameter', value: 12, references: [{ text: "feature('Bore').internalFaces(face().cylinder())", tier: 'bucket-filter' }] });
      expect(body()[7]).toBe(`  const view1 = projectedView(front, 'below').name('Top').at(0, 95);`);
      expect(body()[answer.line - 1]).toBe(`  diameter(view1.feature('Bore').internalFaces(face().cylinder()));`);
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 12 });
    });

    it('two circles: the distance between their centres', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [pick('Top', circle(15)), pick('Top', circle(6))], name: 'Centres' });
      expect(answer).toMatchObject({ kind: 'linear', orientation: 'aligned', value: 35 });
      expect(body()[answer.line - 1]).toBe(`  dimension(view1.feature('Boss').sideFaces(face().cylinder()).center(), view1.feature('Bore').internalFaces(face().cylinder()).center()).name('Centres');`);
      expect(built(answer).dimension).toMatchObject({ kind: 'linear', value: 35 });
      expect(row('Centres').sourceLocation!.line).toBe(answer.line);
    });

    it('two parallel lines: the distance between them, each by the face it is the edge of', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(0, 0, 80, 0)), pick('Front', line(0, 10, 80, 10))] });
      expect(answer).toMatchObject({ kind: 'linear', orientation: 'aligned', value: 10 });
      expect(body()[answer.line - 1]).toBe(`  dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces());`);
      expect(built(answer).dimension).toMatchObject({ value: 10 });
    });

    it('a point and a line: the end of an edge to the far side', async () => {
      const top = pick('Front', line(10, 30, 40, 30), { snap: 'start', point: [40, 30] });
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [top, pick('Front', line(80, 0, 80, 10))] });
      expect(answer).toMatchObject({ kind: 'linear', value: 40 });
      // The page cannot tell an edge's start from its end: the one at the point is written.
      expect(answer.references[0]).toMatchObject({ anchor: { kind: 'point', at: { x: 40, y: 30 } } });
      expect(answer.references[0].text).toMatch(/^feature\('Boss'\)\.endEdges\(\)\.(start|end)\(\)$/);
      expect(built(answer).dimension).toMatchObject({ value: 40 });
    });

    it('a label drag, an orientation and a format are written, read back, and taken off again', async () => {
      const centres = loc('Centres');
      let answer = await edit('/drawing/annotation-properties', { sourceLocation: centres, set: { labelAt: [4, 18.25], precision: 2, prefix: '2× ', suffix: ' REF' } });
      expect(body()[answer.line - 1]).toContain(`.name('Centres').labelAt(4, 18.25).precision(2).prefix('2× ').suffix(' REF');`);
      expect(row('Centres').dimension).toMatchObject({
        labelAt: [4, 18.25], precision: 2, prefix: '2× ', suffix: ' REF', text: '2× 35,00 REF',
        own: { labelAt: true, precision: true, prefix: true, suffix: true, orientation: false },
      });

      answer = await edit('/drawing/annotation-properties', { sourceLocation: loc('Centres'), set: { orientation: 'horizontal' } });
      expect(body()[answer.line - 1]).toContain(`.suffix(' REF').horizontal();`);
      expect(row('Centres').dimension).toMatchObject({ orientation: 'horizontal', own: { orientation: true } });

      answer = await edit('/drawing/annotation-properties', { sourceLocation: loc('Centres'), set: { labelAt: null, precision: null, prefix: null, suffix: '', orientation: 'aligned' } });
      expect(body()[answer.line - 1]).toBe(`  dimension(view1.feature('Boss').sideFaces(face().cylinder()).center(), view1.feature('Bore').internalFaces(face().cylinder()).center()).name('Centres');`);
      expect(row('Centres').dimension).toMatchObject({
        orientation: 'aligned', text: '35', own: { labelAt: false, precision: false, prefix: false, suffix: false, orientation: false },
      });
    });

    it('a dangling dimension is attached again by a pick', async () => {
      // The reference is broken the way a hand edit of the part breaks it: the name is gone.
      const broken = text().replace(`diameter(view1.feature('Bore').internalFaces(face().cylinder()));`, `diameter(view1.feature('Gone').internalFaces());`);
      fs.writeFileSync(drawingFile, broken);
      await open(drawingFile);
      const line = body().findIndex((candidate) => candidate.includes(`feature('Gone')`)) + 1;
      expect(rowAt(line)).toMatchObject({ status: 'error', dimension: { dangling: true } });
      expect(rendered.drawing!.dangling).toBe(1);

      const answer = await edit('/drawing/reattach', { sourceLocation: { filePath: drawingFile, line }, pick: pick('Top', circle(6)) });
      expect(answer.line).toBe(line);
      expect(body()[line - 1]).toBe(`  diameter(view1.feature('Bore').internalFaces(face().cylinder()));`);
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 12 });
      expect(rendered.drawing!.dangling).toBe(0);
    });

    it('one end of a dimension between two is attached to other geometry', async () => {
      const answer = await edit('/drawing/reattach', { sourceLocation: loc('Centres'), index: 1, pick: pick('Top', line(80, 0, 80, 50)) });
      expect(body()[answer.line - 1]).toMatch(/^ {2}dimension\(view1\.feature\('Boss'\)\.sideFaces\(face\(\)\.cylinder\(\)\)\.center\(\), view1\.feature\('Base'\)\.\w+\(.*\)\)\.name\('Centres'\);$/);
      expect(built(answer).dimension).toMatchObject({ kind: 'linear', value: 55 });
    });

    it('a pick in another view is refused for a dimension between two', async () => {
      const res = await post('/drawing/reattach', { sourceLocation: loc('Centres'), index: 0, view: loc('Front'), pick: pick('Front', line(0, 0, 80, 0)) });
      expect(res.status).toBe(422);
      expect(res.body.reason).toBe('both references of an annotation are of one view — pick in the view its other reference is in');
    });

    it('a centerline, a center mark and notes', async () => {
      let answer = await edit('/drawing/insert-centerline', { view: loc('Front'), picks: [pick('Front', line(10, 10, 10, 30, 'outline'))] });
      expect(answer.kind).toBe('centerline');
      expect(body()[answer.line - 1]).toBe(`  centerline(front.feature('Boss').sideFaces(face().cylinder()));`);
      expect(built(answer).kind).toBe('centerline');

      // A circle has a mark, not a line: asked for a centerline of it, the route says so and writes nothing.
      const refused = await post('/drawing/insert-centerline', { view: loc('Top'), picks: [pick('Top', circle(6))], kind: 'centerline' });
      expect(refused.status).toBe(422);
      expect(refused.body.reason).toBe("A centerline runs along a cylinder seen from the side, or between two picks: pick a cylinder's outline, or a second edge or point.");

      answer = await edit('/drawing/insert-centerline', { view: loc('Top'), picks: [pick('Top', circle(6))] });
      expect(answer.kind).toBe('center-mark');
      expect(body()[answer.line - 1]).toBe(`  centerMark(view1.feature('Bore').internalFaces(face().cylinder()));`);
      expect(built(answer).kind).toBe('center-mark');

      answer = await edit('/drawing/insert-note', { view: loc('Top'), pick: pick('Top', circle(15)), text: 'BOSS\nTURNED' });
      expect(body()[answer.line - 1]).toBe(`  note('BOSS\\nTURNED').leader(view1.feature('Boss').sideFaces(face().cylinder()));`);
      expect(built(answer).note).toMatchObject({ text: 'BOSS\nTURNED', leader: true, own: { at: false } });

      answer = await edit('/drawing/insert-note', { sheet: loc('Sheet 1'), text: 'BREAK ALL EDGES', at: [30, 30], name: 'General' });
      expect(body()[answer.line - 1]).toBe(`  note('BREAK ALL EDGES').at(30, 30).name('General');`);
      expect(built(answer).note).toMatchObject({ text: 'BREAK ALL EDGES', leader: false, at: [30, 30] });

      answer = await edit('/drawing/annotation-properties', { sourceLocation: loc('General'), set: { text: 'DEBURR', labelAt: [40, 35] } });
      expect(body()[answer.line - 1]).toBe(`  note('DEBURR').at(40, 35).name('General');`);
      expect(row('General').note).toMatchObject({ text: 'DEBURR', at: [40, 35] });
      expect(body()[0]).toBe(`import { note, centerMark, centerline, diameter, dimension, drawing, sheet, view, projectedView } from 'fluidcad/drawing';`);
    });

    it("the view's own centerlines are turned off and on", async () => {
      expect(row('Front').properties).toMatchObject({ centerlines: true, own: { centerlines: false } });
      let answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { centerlines: false } });
      expect(body()[answer.line - 1]).toBe(`  const front = view(plate, 'front').name('Front').at(95, 205).centerlines(false);`);
      expect(row('Front').properties).toMatchObject({ centerlines: false, own: { centerlines: true } });
      answer = await edit('/drawing/view-properties', { sourceLocation: loc('Front'), set: { centerlines: true } });
      expect(body()[answer.line - 1]).toBe(`  const front = view(plate, 'front').name('Front').at(95, 205);`);
    });

    it('every annotation written is undone by one step', async () => {
      const steps = history[drawingFile];
      const last = text();
      fs.writeFileSync(drawingFile, steps[steps.length - 1]);
      expect(text()).not.toBe(last);
      expect(text().split('\n').length).toBe(last.split('\n').length);
      // The step before the first: the file as it was made.
      expect(steps[0]).toBe(views('plate', 'Plate'));
    });
  });

  describe('the block', () => {
    beforeAll(async () => {
      await open(at('block-views.drawing.js'));
    });

    it('a filleted corner: a radius, by a filter over the whole model — no bucket holds a fillet', async () => {
      const arc = pick('Top', circle(10));
      const answer = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [arc] });
      expect(answer).toMatchObject({ kind: 'radius', value: 10, references: [{ tier: 'model-filter', feature: null }] });
      expect(body()[answer.line - 1]).toMatch(/^ {2}radius\(view1\.(faces|edges)\((face|edge)\(\)\..*\)\);$/);
      expect(body().filter((candidate) => candidate.includes('fluidcad/filters'))).toEqual([expect.stringMatching(/^import \{ (face|edge) \} from 'fluidcad\/filters';$/)]);
      expect(built(answer).dimension).toMatchObject({ kind: 'radius', value: 10 });
    });

    it('a filtered bucket: the underside of the body, cut by the counterbore since', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(0, 0, 100, 0))] });
      expect(answer).toMatchObject({ kind: 'linear', value: 100, references: [{ text: "feature('Body').sideFaces(face().onPlane('xy'))", tier: 'bucket-filter' }] });
      expect(built(answer).dimension).toMatchObject({ value: 100 });
    });

    it('an indexed bucket: the ramp, which no filter without a measured number names', async () => {
      const ramp = pick('Front', line(58, 12, 40, 30));
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [ramp] });
      expect(answer.references[0].tier).toBe('bucket-index');
      expect(answer.references[0].text).toMatch(/^feature\('Body'\)\.\w+\(\d+\)$/);
      expect(built(answer).dimension!.value).toBeCloseTo(Math.hypot(18, 18), 9);
    });

    it('two lines that cross: the angle between them', async () => {
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(58, 12, 100, 12)), pick('Front', line(58, 12, 40, 30))] });
      expect(answer).toMatchObject({ kind: 'angle', unit: 'deg' });
      expect(answer.value).toBeCloseTo(135, 9);
      expect(body()[answer.line - 1]).toMatch(/^ {2}angle\(front\..*, front\..*\);$/);
      const made = built(answer).dimension!;
      expect(made.kind).toBe('angle');
      expect(made.value).toBeCloseTo(answer.value, 9);
    });

    it('two points: across, up or along, by where the cursor is', async () => {
      const bore = pick('Top', circle(6));
      const hole = pick('Top', (curve) => circle(4)(curve, { layer: '', curve }) && curve.center!.y > 0);
      const [a, b] = [entities('Top')[bore.entity].curve.center!, entities('Top')[hole.entity].curve.center!];
      const inferred = async (cursor: [number, number]) =>
        (await post('/drawing/resolve-picks', { view: loc('Top'), picks: [bore, hole], cursor })).body.dimension;
      const between = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(await inferred([between.x, Math.max(a.y, b.y) + 40])).toMatchObject({ kind: 'linear', orientation: 'horizontal', value: 60 });
      expect(await inferred([Math.max(a.x, b.x) + 40, between.y])).toMatchObject({ kind: 'linear', orientation: 'vertical', value: 18 });
      const along = await inferred([between.x, between.y]);
      expect(along).toMatchObject({ kind: 'linear', orientation: 'aligned' });
      expect(along.value).toBeCloseTo(Math.hypot(60, 18), 9);

      const answer = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [bore, hole], cursor: [between.x, Math.max(a.y, b.y) + 40] });
      expect(answer).toMatchObject({ kind: 'linear', orientation: 'horizontal', value: 60 });
      expect(body()[answer.line - 1]).toMatch(/^ {2}dimension\(view1\.feature\('Bore'\)\.internalFaces\(face\(\)\.cylinder\(\)\)\.center\(\), view1\.feature\('Holes'\)\.internalFaces\(.+\)\.center\(\)\)\.horizontal\(\);$/);
      expect(built(answer).dimension).toMatchObject({ kind: 'linear', orientation: 'horizontal', value: 60 });
    });

    it('the sector beside the one that holds both lines: the ramp\'s 45°, written as .supplement() and taken off again', async () => {
      const picks = [pick('Front', line(58, 12, 100, 12)), pick('Front', line(58, 12, 40, 30))];
      const would = (await post('/drawing/resolve-picks', { view: loc('Front'), picks, supplement: true })).body;
      expect(would.dimension).toMatchObject({ kind: 'angle', supplement: true });
      expect(would.dimension.value).toBeCloseTo(45, 9);
      const answer = await edit('/drawing/insert-dimension', { view: loc('Front'), picks, supplement: true, labelAt: [18, 1], name: 'Ramp' });
      expect(answer).toMatchObject({ kind: 'angle', unit: 'deg', supplement: true });
      expect(answer.value).toBeCloseTo(45, 9);
      expect(body()[answer.line - 1]).toMatch(/^ {2}angle\(front\..*, front\..*\)\.supplement\(\)\.labelAt\(18, 1\)\.name\('Ramp'\);$/);
      expect(built(answer).dimension).toMatchObject({ kind: 'angle', supplement: true, text: '45°', labelAt: [18, 1] });

      // The panel's switch: off is the sector that holds both lines, on is the one beside it.
      await edit('/drawing/annotation-properties', { sourceLocation: loc('Ramp'), set: { supplement: null } });
      expect(body()[row('Ramp').sourceLocation!.line - 1]).not.toContain('supplement');
      expect(row('Ramp').dimension).toMatchObject({ supplement: false, text: '135°' });
      await edit('/drawing/annotation-properties', { sourceLocation: loc('Ramp'), set: { supplement: true } });
      expect(row('Ramp').dimension).toMatchObject({ supplement: true, text: '45°' });

      // No other statement has a sector to take the other of.
      const before = text();
      const res = await post('/drawing/annotation-properties', { sourceLocation: { filePath: drawingFile, line: rows().find((candidate) => candidate.dimension?.kind === 'radius')!.sourceLocation!.line }, set: { supplement: true } });
      expect(res.status).toBe(422);
      expect(res.body.reason).toContain('only an angle() has a supplement');
      expect(text()).toBe(before);
    });

    it('one point left to the rule waits for a second pick: it resolves, makes no dimension, and is not written alone', async () => {
      const corner = pick('Front', line(0, 0, 100, 0), { snap: 'end', point: [100, 0] });
      const would = await post('/drawing/resolve-picks', { view: loc('Front'), picks: [corner] });
      expect(would.status).toBe(200);
      expect(would.body.dimension).toBeNull();
      expect(would.body.references).toMatchObject([{ anchor: { kind: 'point', at: { x: 100, y: 0 } } }]);
      const before = text();
      const res = await post('/drawing/insert-dimension', { view: loc('Front'), picks: [corner] });
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ success: false, reason: 'One point measures nothing: pick a second point or an edge.' });
      // Asked for as a length it is refused as before.
      expect((await post('/drawing/resolve-picks', { view: loc('Front'), picks: [corner], kind: 'linear' })).status).toBe(422);
      expect(text()).toBe(before);
    });

    it('the frame a page works out from the picks\' anchors is the frame the build places the value in', async () => {
      const bore = pick('Top', circle(6));
      const hole = pick('Top', (curve) => circle(4)(curve, { layer: '', curve }) && curve.center!.y > 0);
      const other = pick('Top', (curve) => circle(4)(curve, { layer: '', curve }) && curve.center!.y < 0);
      const cases: { view: string; picks: unknown[]; more?: Record<string, unknown> }[] = [
        // One line; two parallel lines; a line and a cylinder seen from the side; a point and a line.
        { view: 'Front', picks: [pick('Front', line(0, 0, 100, 0))] },
        { view: 'Front', picks: [pick('Front', line(0, 0, 100, 0)), pick('Front', line(0, 30, 40, 30))] },
        { view: 'Front', picks: [pick('Front', line(0, 0, 0, 30)), pick('Front', line(14, 8, 14, 30, 'hidden-outline'))] },
        { view: 'Front', picks: [pick('Front', line(0, 0, 100, 0), { snap: 'end', point: [100, 0] }), pick('Front', line(0, 0, 0, 30))] },
        // A line that leans, measured across the paper.
        { view: 'Front', picks: [pick('Front', line(58, 12, 40, 30))], more: { orientation: 'horizontal' } },
        // Two points: across, up and along.
        { view: 'Top', picks: [bore, hole], more: { orientation: 'horizontal' } },
        { view: 'Top', picks: [hole, bore], more: { orientation: 'vertical' } },
        { view: 'Top', picks: [bore, other], more: { orientation: 'aligned' } },
        // A circle, an arc, and both sectors of two crossing lines, in either order.
        { view: 'Top', picks: [bore] },
        { view: 'Top', picks: [pick('Top', circle(10))] },
        { view: 'Front', picks: [pick('Front', line(58, 12, 100, 12)), pick('Front', line(58, 12, 40, 30))] },
        { view: 'Front', picks: [pick('Front', line(58, 12, 40, 30)), pick('Front', line(58, 12, 100, 12))], more: { supplement: true } },
        { view: 'Front', picks: [pick('Front', line(0, 0, 0, 30)), pick('Front', line(58, 12, 40, 30))], more: { supplement: true } },
      ];
      const round = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, number) => (typeof number === 'number' ? Math.round(number * 1e6) / 1e6 + 0 : number)));
      for (const given of cases) {
        const request = { view: loc(given.view), picks: given.picks, ...given.more };
        const would = (await post('/drawing/resolve-picks', request)).body;
        expect(would.reason).toBeUndefined();
        const answer = await edit('/drawing/insert-dimension', request);
        const made = built(answer);
        const placed = (rendered.drawing!.drawing.sheets[made.sheet].views[row(given.view).view!] as any);
        const framed = DimensionFrames.of(
          would.references.map((reference: { anchor: unknown }) => reference.anchor),
          { kind: would.dimension.kind, orientation: would.dimension.orientation, supplement: would.dimension.supplement === true },
          { at: placed.at, factor: placed.scale.paper / placed.scale.model },
        );
        const frame = { ...made.dimension!.frame } as Record<string, unknown>;
        // An arc's drawn sweep is the build's to know: it places nothing.
        delete frame.arc;
        expect(round(framed?.frame), JSON.stringify(request)).toEqual(round(frame));
      }
    });

    it('a kind asked for that the picks do not make is refused in words, and nothing is written', async () => {
      const before = text();
      let res = await post('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(0, 0, 100, 0)), pick('Front', line(58, 12, 100, 12))], kind: 'angle' });
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ success: false, reason: 'The two lines are parallel in this view: there is no angle between them.' });
      res = await post('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(0, 0, 100, 0))], kind: 'radius' });
      expect(res.status).toBe(422);
      expect(res.body.reason).toBe('A radius takes a circle or an arc the view sees along its axis: pick one.');
      res = await post('/drawing/insert-dimension', { view: loc('Iso'), picks: [pick('Iso', (curve) => curve.kind === 'ellipse')] });
      expect(res.status).toBe(422);
      expect(res.body.reason).toContain('neither straight nor a circle in this view');
      res = await post('/drawing/insert-dimension', { view: loc('Front'), picks: [{ sources: [{ body: 0, sub: { type: 'edge', index: 9999 } }] }] });
      expect(res.status).toBe(422);
      expect(res.body.reason).toContain('names nothing in the model');
      expect(text()).toBe(before);
    });

    it('every curve of every orthographic view is a dimension or says why not', async () => {
      for (const view of ['Front', 'Top']) {
        const all = entities(view);
        for (let index = 0; index < all.length; index++) {
          const res = await post('/drawing/resolve-picks', { view: loc(view), picks: [{ entity: index, sources: all[index].sources ?? [] }] });
          expect(res.body.reason, `${view} ${index} ${JSON.stringify(all[index].curve)}`).toBeUndefined();
          expect(res.body.dimension.value).toBeGreaterThan(0);
        }
      }
    });
  });

  describe('a through bore that comes to stop short', () => {
    const partFile = () => at('bored.part.js');

    beforeAll(async () => {
      // The plate under another name: the bore goes through its 10 mm.
      fs.writeFileSync(partFile(), fs.readFileSync(at('plate.part.js'), 'utf8').replace('export const plate', 'export const bored'));
      fs.writeFileSync(at('bored-views.drawing.js'), views('bored', 'Bored'));
      await open(at('bored-views.drawing.js'));
    });

    it('the wall is written as the cylinder of its bucket, a flat face as its bucket alone', async () => {
      const bore = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [pick('Top', circle(6))], name: 'Picked' });
      expect(bore).toMatchObject({ kind: 'diameter', value: 12, references: [{ text: "feature('Bore').internalFaces(face().cylinder())", tier: 'bucket-filter' }] });
      expect(body()[bore.line - 1]).toBe(`  diameter(view1.feature('Bore').internalFaces(face().cylinder())).name('Picked');`);

      const flat = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(0, 0, 80, 0)), pick('Front', line(0, 10, 80, 10))] });
      expect(flat.references).toMatchObject([{ text: "feature('Base').startFaces()", tier: 'bucket' }, { text: "feature('Base').endFaces()", tier: 'bucket' }]);
      expect(body()[flat.line - 1]).toBe(`  dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces());`);
    });

    it('the bore made blind: what the picks wrote reads as before, where the bucket alone dangles seen from the side', async () => {
      const centres = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [pick('Top', circle(15)), pick('Top', circle(6))], name: 'Picked centres' });
      expect(body()[centres.line - 1]).toBe(`  dimension(view1.feature('Boss').sideFaces(face().cylinder()).center(), view1.feature('Bore').internalFaces(face().cylinder()).center()).name('Picked centres');`);
      const side = await edit('/drawing/insert-dimension', { view: loc('Front'), picks: [pick('Front', line(54, 0, 54, 10))], name: 'Picked side' });
      expect(body()[side.line - 1]).toBe(`  diameter(front.feature('Bore').internalFaces(face().cylinder())).name('Picked side');`);
      // What a pick wrote before: the bucket alone, here by hand beside what it writes now.
      const bare = [
        `  diameter(view1.feature('Bore').internalFaces()).name('Bare');`,
        `  diameter(front.feature('Bore').internalFaces()).name('Bare side');`,
        `});`,
      ].join('\n');
      fs.writeFileSync(drawingFile, text().replace(/\}\);\n$/, `${bare}\n`));
      await open(drawingFile);
      const read = () => ['Picked', 'Picked centres', 'Picked side', 'Bare', 'Bare side'].map((name) => [name, row(name).status, row(name).dimension!.dangling, row(name).dimension!.value]);
      expect(read()).toEqual([
        ['Picked', 'ok', false, 12], ['Picked centres', 'ok', false, 35], ['Picked side', 'ok', false, 12], ['Bare', 'ok', false, 12], ['Bare side', 'ok', false, 12],
      ]);

      const through = fs.readFileSync(partFile(), 'utf8');
      expect(through).toContain(`cut(-10).name('Bore');`);
      fs.writeFileSync(partFile(), through.replace(`cut(-10).name('Bore');`, `cut(-4).name('Bore');`));
      await open(drawingFile);
      // The bucket is now the wall and a floor. Along the axis the floor is the wall's own circle; from the side it is a second thing, and the bucket alone names no one cylinder.
      expect(read()).toEqual([
        ['Picked', 'ok', false, 12], ['Picked centres', 'ok', false, 35], ['Picked side', 'ok', false, 12], ['Bare', 'ok', false, 12], ['Bare side', 'error', true, null],
      ]);
    });
  });

  describe('a part whose features have no names', () => {
    const partFile = () => at('bracket.part.js');

    beforeAll(async () => {
      await open(at('bracket-views.drawing.js'));
    });

    it('says which feature a pick would name', async () => {
      const res = await post('/drawing/resolve-picks', { view: loc('Top'), picks: [pick('Top', circle(6))] });
      expect(res.body).toMatchObject({
        references: [{ text: "feature('Cut 1').internalFaces(face().cylinder())", feature: { name: 'Cut 1', named: false } }],
        dimension: { kind: 'diameter', value: 12 },
        wouldName: [{ filePath: partFile(), name: 'Cut 1' }],
      });
      expect(edited).not.toContain(partFile());
    });

    it('the first pick on a feature writes its numbered label as its name in the part file, as a step of its own', async () => {
      const before = fs.readFileSync(partFile(), 'utf8');
      expect(before).toContain(`  cut(-8);`);
      const answer = await edit('/drawing/insert-dimension', { view: loc('Top'), picks: [pick('Top', circle(6))] });
      const line = before.split('\n').findIndex((candidate) => candidate.includes('cut(-8)')) + 1;
      expect(answer.named).toEqual([{ filePath: partFile(), line, name: 'Cut 1' }]);
      expect(answer.unnamed).toBeUndefined();
      expect(fs.readFileSync(partFile(), 'utf8')).toBe(before.replace(`  cut(-8);`, `  cut(-8).name('Cut 1');`));
      expect(history[partFile()]).toEqual([before]);
      expect(body()[answer.line - 1]).toBe(`  diameter(view1.feature('Cut 1').internalFaces(face().cylinder()));`);
      expect(built(answer).dimension).toMatchObject({ kind: 'diameter', value: 12 });
      // The render that follows draws the part as its file now reads: the cut has a name of its own.
      expect((rendered.result as any[]).filter((candidate) => candidate.name === 'Cut 1').map((candidate) => candidate.hasCustomName)).toEqual([true]);
    });

    it('a second pick on it names nothing again', async () => {
      const answer = await edit('/drawing/insert-centerline', { view: loc('Top'), picks: [pick('Top', circle(6))] });
      expect(answer.named).toBeUndefined();
      expect(history[partFile()]).toHaveLength(1);
      expect(built(answer).kind).toBe('center-mark');
    });

    it('with the naming undone the reference still reads the numbered label', async () => {
      fs.writeFileSync(partFile(), history[partFile()].pop()!);
      await open(drawingFile);
      expect(fs.readFileSync(partFile(), 'utf8')).toContain(`  cut(-8);`);
      expect(rows().filter((candidate) => candidate.status !== 'ok').map((candidate) => candidate.message)).toEqual([]);
      expect(rows().find((candidate) => candidate.dimension)!.dimension).toMatchObject({ dangling: false, value: 12 });
    });
  });
});
