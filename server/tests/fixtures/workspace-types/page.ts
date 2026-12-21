/// <reference types="fluidcad/workspace" />
// A workspace page written against `fluidcad/workspace`, as an author would:
// every request, every event and every member of `window.fluidcad.workspace`
// once. server/tests/workspace-client-types.test.ts compiles it, strict, and
// fails on any error. The `@ts-expect-error` lines are mistakes the types
// must catch: one that compiles is an error of its own.

import type { WorkspaceError, WorkspaceModelOutcome, WorkspacePick, WorkspaceScene } from 'fluidcad/workspace';

const workspace = window.fluidcad.workspace;

async function start(): Promise<void> {
  const ready = await workspace.ready;
  const title: string = ready.workspace.title;
  const api: number = ready.api;
  const reads: boolean = ready.permissions.includes('scene:read');
  const scene: WorkspaceScene | null = ready.scene;
  const file: string | null = scene ? scene.filePath : null;
  const args = ready.show.args;
  if (args !== null && 'document' in args) {
    const document: string = args.document;
    const subject: string | null = args.subject;
    void [document, subject];
  } else if (args !== null) {
    const command: string = args.command;
    void command;
  }
  void [title, api, reads, file];

  // Every method, through request.
  const closed: null = await workspace.request('workspace.close');
  await workspace.request('command.set', { id: 'grid', pressed: true, hidden: false });
  await workspace.request('state.set', { key: 'fold', value: { open: true } });
  const { entries } = await workspace.request('files.list', { scope: 'user', dir: 'quotes' });
  const folders: boolean[] = entries.map(entry => entry.dir);
  const kept = await workspace.request('files.read', { scope: 'project', path: 'quotes/desk.json', as: 'text' });
  await workspace.request('files.write', { scope: 'project', path: 'quotes/desk.json', text: 'text' in kept ? kept.text : '' });
  await workspace.request('files.write', { scope: 'user', path: 'thumbs/desk.png', base64: 'iVBORw0K' });
  await workspace.request('files.delete', { scope: 'project', path: 'quotes/old.json' });
  const { url } = await workspace.request('files.url', { scope: 'project', path: 'thumbs/desk.png' });
  await workspace.request('session.set', { key: 'zoom', value: 2 });
  await workspace.request('outputs.open', { id: '@acme/nest:sheets-dxf', args: { layer: 'cut' } });
  await workspace.request('outputs.open', { id: '@acme/kerf:cut-list', input: { rows: [['Shelf', 600, 2]] } });
  const saved: 'saved' | 'downloaded' | 'cancelled' = (await workspace.request('files.save', { name: 'cuts.csv', mime: 'text/csv', text: 'a,b' })).result;
  await workspace.request('clipboard.write', { text: 'a,b' });
  const printed: 'printed' | 'cancelled' | 'saved' | 'closed' = (await workspace.request('page.print', { html: '<p>Quote</p>', title: 'Quote' })).result;
  const answer: unknown = await workspace.request('data.query', { provider: '@acme/nest:sheets', args: { gap: 2 } });
  const selected = await workspace.request('selection.get');
  const face: 'face' | 'edge' = selected[0].sub.type;
  const instance: string | null = selected[0].instanceId;
  await workspace.request('selection.clear');
  await workspace.request('model.highlight', { entries: [{ shapeId: 's1', kind: 'face', index: 0, color: '#e5484d', dim: true }, { shapeId: 's2', kind: 'solid', instanceId: 'i1' }] });
  await workspace.request('model.open', { path: 'parts/bracket.part.js', exportName: 'bracket' });
  await workspace.request('model.resetPose', { instances: ['inst-0'] });
  await workspace.model.resetPose();
  const { pick } = await workspace.request('model.pick', { hint: 'Click a face' });
  await workspace.request('model.endPick', { pick });
  const { text } = await workspace.request('document.read');
  await workspace.request('document.write', { text });
  const { path: made } = await workspace.request('documents.create', { id: 'quote', name: 'bench', text: '{}', open: true });
  const picked = await workspace.request('parts.pick', { kinds: ['part'], multiple: true, quantities: true, hint: 'Choose' });
  const chosen: WorkspacePick[] = picked ? picked.picked : [];
  const description = await workspace.request('parts.describe', { path: 'parts/bracket.part.js', exportName: 'bracket' });
  const thumbnail: string | null = description.thumbnail;
  const held = await workspace.request('parts.picked');
  await workspace.request('parts.forget', { picks: held.picked });
  await workspace.request('parts.forget');
  const { png } = await workspace.request('model.screenshot', { width: 320, height: 200, view: 'iso-ftr', transparent: true });
  const { pictures } = await workspace.request('model.screenshots', {
    width: 128, height: 128, view: 'iso-ftr', shots: [{ key: 'leg', focus: ['inst-0'], fitTo: { shapes: ['inst-0'], margin: 1.5 } }, { key: 'top', hide: ['s1'] }],
  });
  const shots = pictures.map(shot => (shot.png !== undefined ? shot.png : shot.error));
  const parameters = await workspace.request('model.parameters');
  const length = parameters.parameters.find(parameter => parameter.name === 'Length')?.value;
  const { materials } = await workspace.request('model.materials');
  const density: number | undefined = materials.find(material => material.id === 'fluidcad-steel-1020')?.density;
  const handle = await workspace.request('model.build', { params: { Length: 80 }, configuration: 'Long', queries: [{ provider: '@acme/nest:sheets' }] });
  await workspace.request('data.query', { provider: '@acme/nest:sheets', model: handle.model });
  await workspace.request('model.screenshot', { width: 64, height: 64, model: handle.model });
  await workspace.request('model.parameters', { model: handle.model });
  await workspace.request('model.release', { model: handle.model });
  void [closed, saved, printed, answer, face, instance, chosen, thumbnail, png, shots, length, density, folders, url, made];

  // Every member.
  const fold: boolean = workspace.state.get('fold', false);
  const zoom: unknown = workspace.session.get('zoom');
  await workspace.state.set('fold', !fold);
  const listed = await workspace.files.list('project');
  const { text: priceList } = await workspace.files.read('user', 'materials.json');
  const { base64: picture64 } = await workspace.files.read('project', 'thumbs/desk.png', { as: 'base64' });
  await workspace.files.write('user', 'materials.json', priceList);
  await workspace.files.write('project', 'thumbs/copy.png', { base64: picture64 });
  await workspace.files.delete('project', listed.entries[0].path);
  const { url: shown } = await workspace.files.url('project', 'thumbs/desk.png');
  void shown;
  await workspace.session.set('zoom', zoom);
  const cutRows = [{ part: 'Shelf', length: 600, quantity: 2 }];
  const exporting: null = await workspace.outputs.open('@acme/kerf:cut-list', { input: { unit: 'mm', rows: cutRows } });
  void exporting;
  await workspace.outputs.open('flat-pattern', { args: { part: 'Tray' } });
  await workspace.command('grid').set({ pressed: true });
  const { result } = await workspace.files.save({ name: 'sheet.png', base64: 'iVBORw0KGgo=', filters: [{ name: 'Pictures', extensions: ['png'] }] });
  if (result === 'cancelled') {
    await workspace.clipboard.write('cancelled');
  }
  const quote = await workspace.print({ html: '<!doctype html><p>Quote</p>', pdf: true });
  void (quote.result === 'closed');
  const opened = await workspace.document.read();
  await workspace.document.write(opened.text);
  const quotePath: string = (await workspace.documents.create({ id: 'quote', name: 'desk', text: '{"total":42}' })).path;
  void quotePath;
  const again = await workspace.parts.pick({ kinds: ['assembly'] });
  if (again) {
    const part = await workspace.parts.describe(again.picked[0]);
    const unit: string | null = part.unit;
    void unit;
  }
  await workspace.parts.picked();
  await workspace.parts.forget();
  if (again) {
    await workspace.model.open(again.picked[0]);
  }
  await workspace.model.open({ path: 'parts/bracket.part.js' });
  const picture = await workspace.model.screenshot({ width: 128, height: 128, fitToModel: true });
  const pieces = await workspace.model.screenshots({ width: 64, height: 64, transparent: true, shots: [{ key: 'a', fitTo: { shapes: ['s1'] } }] });
  const thumbnails: Record<string, string> = {};
  for (const shot of pieces.pictures) {
    if (shot.error === undefined) {
      thumbnails[shot.key] = shot.png;
    }
  }
  const onScreen = await workspace.model.parameters();
  const globals = onScreen.globals ? onScreen.globals.parameters.map(parameter => parameter.identifier) : [];
  const perCubicCm = (await workspace.model.materials()).materials.filter(material => material.densityUnit === 'g/cm³');
  try {
    const built = await workspace.model.build({ model: { path: 'parts/bracket.part.js', exportName: 'bracket' } });
    if (built.state === 'compile-error') {
      const message: string = built.message;
      void message;
    } else {
      const solids: number = built.solidCount;
      const rows = await built.query<{ name: string }[]>('@acme/nest:sheets');
      const names = rows ? rows.map(row => row.name) : [];
      const { png: drawn } = await built.screenshot({ width: 64, height: 64 });
      const each = await built.screenshots({ width: 64, height: 64, shots: rows ? rows.map(row => ({ key: row.name, fitTo: { shapes: [row.name] } })) : [] });
      await workspace.request('model.screenshots', { width: 64, height: 64, shots: [], model: built.model });
      await built.parameters();
      void [solids, names, drawn, each.pictures.length];
    }
    await built.release();
  } catch (error) {
    const code = (error as WorkspaceError).code;
    if (code === 'refused' || code === 'cancelled') {
      const model: number | undefined = (error as WorkspaceError).model;
      void model;
    }
  }
  const dark: boolean = workspace.theme !== null && workspace.theme.scheme === 'dark';
  const stacked: boolean = workspace.layout.stacked;
  const maximized: boolean = workspace.layout.maximized;
  void [picture.png, thumbnails, globals, perCubicCm, dark, stacked, maximized];
  await workspace.close();
}

// Every event.
const stops: (() => void)[] = [
  workspace.on('show', ({ args }) => void args),
  workspace.on('layout', ({ stacked, maximized }) => void [stacked, maximized]),
  workspace.on('theme', ({ name, scheme, vars }) => void [name, scheme, vars['--color-base-100']]),
  workspace.on('command', ({ id }) => void id.toUpperCase()),
  workspace.on('state', ({ state }) => void state),
  workspace.on('files-changed', ({ scope, paths }) => void [scope === 'user', paths.length]),
  workspace.on('session', ({ sessionValues }) => void sessionValues),
  workspace.on('scene', scene => void (scene ? scene.rows.map(row => row.name) : null)),
  workspace.on('active-row', row => void (row ? row.id : null)),
  workspace.on('selection', entries => void entries.map(entry => entry.shapeId)),
  workspace.on('hover', ({ shapeId, sub }) => void [shapeId, sub?.index]),
  workspace.on('pick', ({ pick, shapeId, sub }) => void [pick, shapeId, sub?.type]),
  workspace.on('pick-cancelled', ({ pick }) => void pick),
  workspace.on('parts-picked', ({ button, picked }) => void [button, picked.map(part => part.quantity)]),
  workspace.on('picks-changed', ({ picked }) => void picked.length),
  workspace.on('model-built', (outcome: WorkspaceModelOutcome) => void (outcome.state === 'rendered' ? outcome.bounds : null)),
  workspace.on('model-changed', ({ model }) => void model),
];

// Mistakes the types catch.
async function mistakes(): Promise<void> {
  // @ts-expect-error: no such method
  await workspace.request('model.screenshoot', { width: 1, height: 1 });
  // @ts-expect-error: model.pick needs its hint
  await workspace.request('model.pick');
  // @ts-expect-error: workspace.close takes no params
  await workspace.request('workspace.close', {});
  // @ts-expect-error: model.materials takes no params
  await workspace.request('model.materials', { model: 1 });
  // @ts-expect-error: a highlight's kind is a face, an edge or a solid
  await workspace.request('model.highlight', { entries: [{ shapeId: 's1', kind: 'vertex', index: 0 }] });
  // @ts-expect-error: a file is text or base64, not both
  await workspace.files.save({ name: 'a.txt', text: 'a', base64: 'YQ==' });
  // @ts-expect-error: a file has content
  await workspace.files.save({ name: 'a.txt' });
  // @ts-expect-error: a print is of a document
  await workspace.print({ title: 'Quote' });
  // @ts-expect-error: outputs.open names its output first
  await workspace.outputs.open({ input: { rows: [] } });
  // @ts-expect-error: a whole solid has no index
  await workspace.request('model.highlight', { entries: [{ shapeId: 's1', kind: 'solid', index: 0 }] });
  // @ts-expect-error: model.open names a file
  await workspace.model.open({ exportName: 'bracket' });
  // @ts-expect-error: a view is one of the named sides
  await workspace.model.screenshot({ width: 64, height: 64, view: 'isometric' });
  // @ts-expect-error: a shot of a batch has its key
  await workspace.model.screenshots({ width: 64, height: 64, shots: [{ focus: ['s1'] }] });
  // @ts-expect-error: fitTo names its shapes in a list
  await workspace.model.screenshot({ width: 64, height: 64, fitTo: 's1' });
  // @ts-expect-error: no such event
  workspace.on('scenes', () => {});
  // @ts-expect-error: a command event carries an id, not a name
  workspace.on('command', ({ name }) => void name);
  // @ts-expect-error: a scope is the project's or the user's
  await workspace.files.list('global');
  // @ts-expect-error: a write gives text or base64, not both
  await workspace.request('files.write', { scope: 'user', path: 'a.json', text: '{}', base64: 'e30=' });
  // @ts-expect-error: a new document needs its text
  void workspace.documents.create({ id: 'quote', name: 'bench' });
  // @ts-expect-error: the answer of data.query is unknown until the page says what it is
  (await workspace.request('data.query', { provider: '@acme/nest:sheets' })).map(String);
}

void start;
void mistakes;
void stops;
