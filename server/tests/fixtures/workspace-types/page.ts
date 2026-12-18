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
  const answer: unknown = await workspace.request('data.query', { provider: '@acme/nest:sheets', args: { gap: 2 } });
  const selected = await workspace.request('selection.get');
  const face: 'face' | 'edge' = selected[0].sub.type;
  const instance: string | null = selected[0].instanceId;
  await workspace.request('selection.clear');
  await workspace.request('model.highlight', { entries: [{ shapeId: 's1', kind: 'face', index: 0, color: '#e5484d', dim: true }] });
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
  const parameters = await workspace.request('model.parameters');
  const length = parameters.parameters.find(parameter => parameter.name === 'Length')?.value;
  const handle = await workspace.request('model.build', { params: { Length: 80 }, configuration: 'Long', queries: [{ provider: '@acme/nest:sheets' }] });
  await workspace.request('data.query', { provider: '@acme/nest:sheets', model: handle.model });
  await workspace.request('model.screenshot', { width: 64, height: 64, model: handle.model });
  await workspace.request('model.parameters', { model: handle.model });
  await workspace.request('model.release', { model: handle.model });
  void [closed, answer, face, instance, chosen, thumbnail, png, length, folders, url, made];

  // Every member.
  const fold: boolean = workspace.state.get('fold', false);
  const zoom: unknown = workspace.session.get('zoom');
  await workspace.state.set('fold', !fold);
  const listed = await workspace.files.list('project');
  const { text: materials } = await workspace.files.read('user', 'materials.json');
  const { base64: picture64 } = await workspace.files.read('project', 'thumbs/desk.png', { as: 'base64' });
  await workspace.files.write('user', 'materials.json', materials);
  await workspace.files.write('project', 'thumbs/copy.png', { base64: picture64 });
  await workspace.files.delete('project', listed.entries[0].path);
  const { url: shown } = await workspace.files.url('project', 'thumbs/desk.png');
  void shown;
  await workspace.session.set('zoom', zoom);
  await workspace.command('grid').set({ pressed: true });
  const opened = await workspace.document.read();
  await workspace.document.write(opened.text);
  const quote: string = (await workspace.documents.create({ id: 'quote', name: 'desk', text: '{"total":42}' })).path;
  void quote;
  const again = await workspace.parts.pick({ kinds: ['assembly'] });
  if (again) {
    const part = await workspace.parts.describe(again.picked[0]);
    const unit: string | null = part.unit;
    void unit;
  }
  await workspace.parts.picked();
  await workspace.parts.forget();
  const picture = await workspace.model.screenshot({ width: 128, height: 128, fitToModel: true });
  const onScreen = await workspace.model.parameters();
  const globals = onScreen.globals ? onScreen.globals.parameters.map(parameter => parameter.identifier) : [];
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
      await built.parameters();
      void [solids, names, drawn];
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
  void [picture.png, globals, dark, stacked];
  await workspace.close();
}

// Every event.
const stops: (() => void)[] = [
  workspace.on('show', ({ args }) => void args),
  workspace.on('layout', ({ stacked }) => void stacked),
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
  // @ts-expect-error: a highlight's kind is a face or an edge
  await workspace.request('model.highlight', { entries: [{ shapeId: 's1', kind: 'vertex', index: 0 }] });
  // @ts-expect-error: a view is one of the named sides
  await workspace.model.screenshot({ width: 64, height: 64, view: 'isometric' });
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
