import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import type { SceneRenderedData } from '../src/fluidcad-server/render-types.ts';
import { hostSceneRendered, pageSceneRendered } from '../src/fluidcad-server/scene-summary.ts';
import { ScratchBuildRefusal } from '../src/fluidcad-server/scratch-build.ts';
import { OVER_VITE, projectHost, type ProjectSceneHost } from './fixtures/project-host.ts';

// A `*.drawing.js` file through the server's render path, over a real
// engine and both hosts: the engine's own fixture (the sample of
// docs/tech-drawings-plan.md and the part it draws) in a project on disk,
// rendered as a session's scene. The render's data carries the sheets and
// the rows beside the scene's rows; an edit of the drawing projects
// nothing again; a change of the part it draws leaves the render behind.

const FIXTURE = path.resolve(__dirname, '../../lib/tests/fixtures/drawing');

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

describe('a drawing file rendered by the server', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;

  const at = (rel: string) => path.join(root, rel).replace(/\\/g, '/');
  const read = (rel: string) => fs.readFileSync(at(rel), 'utf8');

  /** Write a file and move its mtime forward, so a same-tick rewrite still reads as a change. */
  function write(rel: string, content: string): void {
    fs.writeFileSync(at(rel), content);
    const later = new Date(Date.now() + 2000 + Math.random() * 1000);
    fs.utimesSync(at(rel), later, later);
  }

  async function render(code: string, file = 'bracket.drawing.js'): Promise<SceneRenderedData> {
    return (await quietly(() => engine.updateLiveCode(at(file), code)))!;
  }

  /** The texts a sheet's title block and border draw. */
  const texts = (data: SceneRenderedData): string[] => (data.drawing!.drawing.sheets[0].entities ?? [])
    .filter((entity: any) => entity.kind === 'text').map((entity: any) => entity.text);

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-render-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));
    (engine as any).sceneManager.clearDrawingViews();
  });

  afterAll(async () => {
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('renders as a drawing scene: the sheets and the rows ride with the render, each row at its statement', async () => {
    const data = await render(read('bracket.drawing.js'));
    expect(data.sceneKind).toBe('drawing');
    expect(data.objectErrors).toEqual([]);
    expect(data.assembly).toBeUndefined();

    const drawing = data.drawing!;
    expect(drawing.name).toBe('Bracket');
    expect(drawing.drawing.sheets).toHaveLength(1);
    expect(drawing.drawing.sheets[0].size).toEqual({ width: 420, height: 297 });
    expect(drawing.drawing.sheets[0].views).toHaveLength(4);
    expect(drawing.rows.map(row => row.kind)).toEqual(['sheet', 'view', 'projected-view', 'projected-view', 'view']);
    expect(drawing.rows.every(row => row.status === 'ok')).toBe(true);
    expect(drawing.cache).toEqual({ projections: 4, hits: 0 });

    // A row's place in the code names the file, never its live-render id.
    expect(drawing.rows.map(row => row.sourceLocation?.filePath)).toEqual(Array(5).fill(at('bracket.drawing.js')));
    // (Under Vitest, Vite's runner puts its own lines above a module's.)
    const first = drawing.rows[0].sourceLocation!.line;
    expect(drawing.rows.map(row => row.sourceLocation!.line - first)).toEqual([0, 1, 2, 3, 4]);
    if (!OVER_VITE) {
      expect(first).toBe(5);
    }

    // The same rows are the scene's, after the part the views draw: a
    // timeline lists them as any other, the views under their sheet.
    const byId = new Map(data.result.map((row: any) => [row.id, row]));
    for (const row of drawing.rows) {
      const listed = byId.get(row.id) as any;
      expect(listed).toBeDefined();
      expect(listed.sourceLocation).toEqual(row.sourceLocation);
      expect(listed.parentId ?? null).toBe(row.parentId);
    }
    expect(data.result.some((row: any) => row.type === 'part' && row.name === 'Bracket')).toBe(true);
    // The part's rows carry their shapes and no mesh: a drawing's page shows the sheet, never the model.
    const shapes = data.result.flatMap((row: any) => [...(row.sceneShapes ?? []), ...(row.hiddenShapes ?? []), ...(row.referencedShapes ?? [])]);
    expect(shapes.length).toBeGreaterThan(0);
    expect(shapes.every((shape: any) => shape.meshes === null && shape.meshKey === undefined && shape.vertices === undefined && shape.faceVertices === undefined)).toBe(true);
    expect(shapes.every((shape: any) => typeof shape.shapeId === 'string')).toBe(true);
    // A view's row is the view on the sheet.
    const views = drawing.rows.filter(row => row.kind !== 'sheet');
    expect(views.map(row => drawing.drawing.sheets[0].views[row.view!].id)).toEqual(views.map(row => row.id));

    // Each sheet rides along written as the page an export of it writes: what the sheet pane draws.
    expect(drawing.pages).toHaveLength(1);
    const page = drawing.pages![0] as { svg: string };
    expect(page.svg).toBe(engine.writeDrawingSheet(0));
    expect(page.svg).toContain('viewBox="0 0 420 297"');
    expect(page.svg.match(/class="view"/g)).toHaveLength(4);
    // What an export reads of the drawing carries no pages of its own.
    expect((engine.getDrawing() as { pages?: unknown }).pages).toBeUndefined();

    // Both messages a render becomes carry it, and it crosses a socket as it is.
    expect(pageSceneRendered(data).drawing).toBe(drawing);
    expect(hostSceneRendered(data).drawing).toBe(drawing);
    expect(pageSceneRendered(data).sceneKind).toBe('drawing');
    expect(JSON.parse(JSON.stringify(drawing)).rows).toEqual(JSON.parse(JSON.stringify(drawing.rows)));
  });

  it('lists the sheets and their views in the scene summary, without their curves', async () => {
    await render(read('bracket.drawing.js').replace(`view(bracket, 'iso')`, `view(42, 'iso')`));
    const summary = engine.getSceneSummary()!;
    expect(summary.drawing).toMatchObject({
      name: 'Bracket',
      warnings: [],
      sheets: [{ number: 1, name: 'Sheet 1', size: { width: 420, height: 297 }, format: 'A3', standard: 'iso', projection: 'first' }],
    });
    const views = summary.drawing!.sheets[0].views;
    expect(views.map(view => [view.kind, view.status])).toEqual([['view', 'ok'], ['projected-view', 'ok'], ['projected-view', 'ok'], ['view', 'error']]);
    expect(views[0]).toMatchObject({ at: { x: 120, y: 170 }, scale: { paper: 1, model: 1 }, warnings: [] });
    expect(views[3].at).toBeUndefined();
    expect(views[3].message).toContain('the first argument is the part to draw');
    // A view's id is its row's in the summary's objects.
    expect(summary.objects.map(object => object.id)).toEqual(expect.arrayContaining(views.map(view => view.id)));
    expect(JSON.stringify(summary.drawing)).not.toContain('entities');
  });

  it('lists a section and a detail view with what they are made from, and writes them on the page', async () => {
    const data = await render(read('bracket.drawing.js')
      .replace(`view, projectedView`, `view, projectedView, sectionView, detailView`)
      .replace(`view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`, [
        `const cut = sectionView(front).through([40, 0]).vertical().at(330, 0);`,
        `detailView(cut).circle([8, 4], 6).at(330, 90);`,
      ].join('\n  ')));
    const rows = data.drawing!.rows.filter((row: any) => row.kind === 'section-view' || row.kind === 'detail-view');
    expect(rows.map((row: any) => [row.kind, row.status, row.message])).toEqual([['section-view', 'ok', undefined], ['detail-view', 'ok', undefined]]);
    expect(rows[0].section).toMatchObject({ label: 'A', flip: false, through: [{ kind: 'point', at: [40, 0] }], sight: [-1, 0], hatch: { angle: 45, spacing: 3 } });
    expect(rows[1].detail).toMatchObject({ label: 'B', parent: rows[0].id, radius: 6, circle: { model: { center: [8, 4], radius: 6 }, boundary: { center: [330, 90], radius: 12 } } });

    const views = engine.getSceneSummary()!.drawing!.sheets[0].views;
    const front = views[0];
    expect(views.slice(-2)).toMatchObject([
      { kind: 'section-view', status: 'ok', parent: front.id, label: 'A', sight: [-1, 0] },
      { kind: 'detail-view', status: 'ok', parent: rows[0].id, label: 'B', circle: { center: [8, 4], radius: 6 } },
    ]);
    expect(views[views.length - 2].line!.map(([x]) => x)).toEqual([40, 40]);
    // The page the render carries has the hatch and the letters.
    const page = (data.drawing as any).pages?.[0];
    if (page) {
      expect(page.svg).toContain('data-sheet-layer="hatch"');
      expect(page.svg).toContain('data-sheet-layer="section-lines"');
    }
  });

  it('lists the other kinds of view and what a view is cut to', async () => {
    const data = await render(read('bracket.drawing.js')
      .replace(`view, projectedView`, `view, projectedView, sectionView, detailView, auxiliaryView`)
      .replace(`view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`, [
        `auxiliaryView(front, [0, 0], [40, 40]).aligned(false).at(330, 230).crop({ center: [0, 0], radius: 30 });`,
        `sectionView(front).through([40, 0]).half().aligned(false).at(330, 120).break({ from: -10, to: 10, direction: 'vertical', gap: 3 });`,
        `detailView(front).rectangle([30, -5], [50, 15]).at(330, 40);`,
      ].join('\n  ')));
    const rows = data.drawing!.rows.filter((row: any) => ['auxiliary-view', 'section-view', 'detail-view'].includes(row.kind));
    expect(rows.map((row: any) => [row.kind, row.status, row.message])).toEqual([['auxiliary-view', 'ok', undefined], ['section-view', 'ok', undefined], ['detail-view', 'ok', undefined]]);
    expect(rows[0].auxiliary).toMatchObject({ flip: false, edge: [{ kind: 'point', at: [0, 0] }, { kind: 'point', at: [40, 40] }], line: { model: [[0, 0], [40, 40]] } });
    expect(rows[0].crop).toMatchObject({ kind: 'circle', center: [0, 0], radius: 30, boundary: false });
    expect(rows[1].section).toMatchObject({ kind: 'half', half: 'end', stepped: false, named: null });
    expect(rows[1].breaks).toMatchObject([{ direction: 'vertical', from: -10, to: 10, gap: 3, ownGap: true }]);
    expect(rows[2].detail).toMatchObject({ shape: 'rectangle', circle: null, rectangle: { model: { from: [30, -5], to: [50, 15] } } });

    const views = engine.getSceneSummary()!.drawing!.sheets[0].views.slice(-3);
    expect(views).toMatchObject([
      { kind: 'auxiliary-view', status: 'ok', line: [[0, 0], [40, 40]], crop: { center: [0, 0], radius: 30 } },
      { kind: 'section-view', status: 'ok', section: 'half', breaks: [{ direction: 'vertical', from: -10, to: 10, gap: 3 }] },
      { kind: 'detail-view', status: 'ok', rectangle: { from: [30, -5], to: [50, 15] } },
    ]);
    // The broken view's sheet view carries its strips, for whoever maps the page to the model.
    const sheetViews = data.drawing!.drawing.sheets[0].views as any[];
    expect(sheetViews.find((view) => view.id === rows[1].id).breaks).toEqual([{ axis: 'y', from: -10, to: 10, gap: 3 }]);
  });

  it('builds no part the drawing exports on the side, and no leftover definition', async () => {
    const code = read('bracket.drawing.js').replace(
      `export const bracketDrawing`,
      `export { bracket };\nexport const bracketDrawing`,
    ).replace(`view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);`, '');
    const data = await render(code);
    expect(data.objectErrors).toEqual([]);
    // One template, built for the views: the export built no second one.
    expect(data.result.filter((row: any) => row.type === 'part')).toHaveLength(1);
    expect(data.drawing!.drawing.sheets[0].views).toHaveLength(3);
  });

  it('an edit that moves a view projects nothing: the view cache answers', async () => {
    await render(read('bracket.drawing.js'));
    const moved = await render(read('bracket.drawing.js').replace('.at(330, 230)', '.at(320, 225)'));
    expect(moved.drawing!.cache).toEqual({ projections: 0, hits: 4 });

    // A recompute starts over: every view is projected again.
    const again = (await quietly(() => engine.recomputeCurrentFile(true)))!;
    expect(again.drawing!.cache).toEqual({ projections: 4, hits: 0 });
  });

  it('a view that does not build is its row\'s error, and the others still render', async () => {
    const data = await render(read('bracket.drawing.js').replace(`view(bracket, 'iso')`, `view(42, 'iso')`));
    const failed = data.drawing!.rows.filter(row => row.status === 'error');
    expect(failed).toHaveLength(1);
    expect(failed[0].message).toContain('the first argument is the part to draw');
    expect(failed[0].view).toBeNull();
    expect(data.drawing!.drawing.sheets[0].views).toHaveLength(3);
    expect(data.objectErrors.map(error => error.id)).toEqual([failed[0].id]);
    expect(data.objectErrors[0].sourceLocation).toMatchObject({ filePath: at('bracket.drawing.js'), line: failed[0].sourceLocation!.line });
  });

  it('refuses a drawing nothing exports, saying what to write', async () => {
    const code = read('bracket.drawing.js').replace('export const bracketDrawing = drawing', 'drawing');
    await expect(render(code)).rejects.toThrow(/drawing\('Bracket'\) is defined but never rendered — export it/);
  });

  it('a change of the part it draws leaves the render behind, and the next one draws the new part', async () => {
    const before = await render(read('bracket.drawing.js'));
    expect(engine.isRenderBehind(at('bracket.part.js'))).toBe(false);

    const part = read('bracket.part.js');
    write('bracket.part.js', part.replace('extrude(40).symmetric();', 'extrude(60).symmetric();'));
    try {
      expect(engine.isRenderBehind(at('bracket.part.js'))).toBe(true);
      const after = (await quietly(() => engine.processFile(at('bracket.drawing.js'))))!;
      expect(after.objectErrors).toEqual([]);
      // The part changed, so its views are projected again, and the top view is deeper.
      expect(after.drawing!.cache.projections).toBeGreaterThan(0);
      const depth = (data: SceneRenderedData) => {
        const bounds = data.drawing!.drawing.sheets[0].views[1].drawing.bounds!;
        return bounds.max.y - bounds.min.y;
      };
      expect(depth(before)).toBeCloseTo(40, 6);
      expect(depth(after)).toBeCloseTo(60, 6);
    } finally {
      write('bracket.part.js', part);
    }
  });

  it('the title block states the mass the part\'s properties state, with the project\'s material', async () => {
    const part = read('bracket.part.js');
    write('bracket.part.js', part.replace(/\}\);\s*$/, `}).material('shop-steel');\n`));
    write('fluidcad.json', JSON.stringify({ materials: { 'shop-steel': { name: 'Shop steel', density: 7.5 } } }));
    try {
      const data = (await quietly(() => engine.processFile(at('bracket.drawing.js'))))!;
      expect(data.objectErrors).toEqual([]);
      const template = data.result.find((row: any) => row.type === 'part') as any;
      const properties = engine.getPartProperties(template.id)!;
      expect(properties.material?.name).toBe('Shop steel');
      expect(properties.massG).toBeGreaterThan(100);
      const listed = texts(data);
      expect(listed).toContain('Shop steel');
      // Three figures of the same grams.
      expect(listed).toContain(`${Number(properties.massG!.toPrecision(3))} g`);
    } finally {
      write('bracket.part.js', part);
      fs.rmSync(at('fluidcad.json'));
    }
  });

  it('a scratch build refuses a drawing', async () => {
    await expect(engine.scratchBuild({ file: at('bracket.drawing.js') } as any)).rejects.toThrow(ScratchBuildRefusal);
    await expect(engine.scratchBuild({ file: at('bracket.drawing.js') } as any)).rejects.toThrow(/is a drawing: a scratch build takes a part or an assembly/);
  });
});
