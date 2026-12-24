import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from '../../server/src/connections.ts';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import { RenderHold } from '../worker/render-hold.ts';

const ROOT = '/projects/demo';

describe('an engine in the place of one that was stopped', () => {
  let started: (string | null)[];
  let released: number;
  let sent: unknown[];
  let hold: RenderHold;
  let loaded: () => void;

  beforeEach(() => {
    started = [];
    released = 0;
    sent = [];
    const loading = new Promise<void>((resolve) => { loaded = resolve; });
    hold = new RenderHold({
      root: ROOT,
      opening: `${ROOT}/plate.part.js`,
      start: (file) => {
        started.push(file);
        return loading;
      },
      onReleased: () => { released += 1; },
    });
    const connection = { isOpen: true, send: (text: string) => sent.push(JSON.parse(text)), onClose: () => {} } as Partial<Connection>;
    hold.greet(connection as Connection);
  });

  const post = (route: string, body: object) => hold.before({ method: 'POST', url: `/api/${route}`, body: JSON.stringify(body) });
  const event = (path: string) => ({ type: 'file-changed', path, absPath: `${ROOT}/${path}` }) as ProjectFileEvent;

  it('says which model it would render, and that of a tab the page opens by itself, which it answers without one', async () => {
    const reply = await post('files/open', { path: 'other.part.js' });
    expect(JSON.parse(reply!.body as string)).toEqual({ success: true, path: 'other.part.js', absPath: `${ROOT}/other.part.js` });
    expect(sent).toEqual([
      { type: 'render-held', absPath: `${ROOT}/plate.part.js` },
      { type: 'render-held', absPath: `${ROOT}/other.part.js` },
    ]);
    expect(started).toEqual([]);
    void hold.release();
    expect(started).toEqual([`${ROOT}/other.part.js`]);
  });

  it('leaves everything else to the engine, which needs no model for it', async () => {
    expect(await hold.before({ method: 'GET', url: '/api/files/read?path=a.js' })).toBeNull();
    expect(await post('files/write', { path: 'a.js', content: '' })).toBeNull();
    expect(await post('files/open', { path: 'sizes.params.js' })).toBeNull();
    expect(started).toEqual([]);
  });

  it('goes on with the text of the model as it is typed, and has it wait for the engine', async () => {
    let isAnswered = false;
    const reply = post('render', { filePath: `${ROOT}/plate.part.js`, code: 'x' }).then((answer) => { isAnswered = true; return answer; });
    expect(started).toEqual([null]);
    expect(released).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(isAnswered).toBe(false);
    loaded();
    expect(await reply).toBeNull();
    await post('render', { filePath: `${ROOT}/plate.part.js`, code: 'y' });
    expect(started).toHaveLength(1);
  });

  it('renders the model first when a parameters file is typed in', () => {
    void post('render', { filePath: `${ROOT}/sizes.params.js`, code: 'x', keepCurrent: true });
    expect(started).toEqual([`${ROOT}/plate.part.js`]);
  });

  it('goes on when another file changes, or another program changes the model, but not as the model is saved or a workspace keeps its data', () => {
    hold.noteFile(event('plate.part.js'), false);
    hold.noteFile(event('data/@acme/bench/one.json'), false);
    expect(started).toEqual([]);
    hold.noteFile(event('plate.part.js'), true);
    hold.noteFile(event('sizes.params.js'), false);
    expect(started).toEqual([`${ROOT}/plate.part.js`]);
  });
});
