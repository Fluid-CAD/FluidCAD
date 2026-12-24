import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SiteCopies } from '../service-worker/site-copies.ts';
import { FakeCaches } from './fixtures/fake-caches.ts';

const ROOT = 'https://app.example.com/';
const ISOLATED = { 'Cross-Origin-Embedder-Policy': 'require-corp', 'Content-Security-Policy': "default-src 'self'" };

describe('the copies of the site a service worker has', () => {
  let caches: FakeCaches;
  let copies: SiteCopies;
  /** The site as it is served, by path. */
  let served: Record<string, string>;
  let asked: string[];
  /** The policies of files that have another than the rest. */
  let policies: Record<string, string>;
  let isOnline: boolean;
  let open: string[];

  beforeEach(() => {
    caches = new FakeCaches();
    served = {};
    asked = [];
    policies = {};
    isOnline = true;
    open = [];
    copies = start();
  });

  afterEach(() => vi.useRealTimers());

  /** A service worker, as the browser starts one anew at any time. */
  const start = () => new SiteCopies({
    root: ROOT,
    storage: caches.storage,
    openPages: async () => open,
    fetch: async (request) => {
      const url = typeof request === 'string' ? request : request.url;
      const path = url.slice(ROOT.length).split('?')[0];
      asked.push(path);
      if (!isOnline) {
        throw new TypeError('Failed to fetch');
      }
      return served[path] === undefined ? new Response('Not found', { status: 404 }) : new Response(served[path], { headers: { ...ISOLATED, ...(policies[path] && { 'Content-Security-Policy': policies[path] }) } });
    },
  });
  /** Puts `files` in a folder of the site, and the list of them the build makes. */
  const release = (folder: string, build: string, files: Record<string, string>) => {
    const at = folder === '' ? '' : `${folder}/`;
    Object.entries(files).forEach(([path, text]) => { served[at + path] = text; });
    served[`${at}files.json`] = JSON.stringify({ build, files: Object.fromEntries(Object.entries(files).map(([path, text]) => [path, path === '' ? null : text.length])) });
  };
  const version = (name: string, build = 'one') => release(name, build, { '': `page ${name} ${build}`, [`assets/main-${build}.js`]: 'code', 'theme.js': 'theme' });
  const ask = async (path: string, mode?: RequestMode) => {
    const request = new Request(ROOT + path);
    Object.defineProperty(request, 'mode', { value: mode ?? 'cors' });
    const answer = copies.answer(request);
    return answer === null ? null : answer.then(async (response) => ({ status: response.status, text: await response.text(), policy: response.headers.get('Content-Security-Policy') }));
  };
  const versions = () => Object.keys(caches.contents).map((name) => /^fluidcad-1 (v[^@]+)@/.exec(name)?.[1]).filter((name) => name !== undefined);

  it('serve a version that is whole without asking the site, with the headers it came with', async () => {
    version('v0.3.0');
    expect(await copies.keep('v0.3.0')).toBe('whole');
    asked = [];
    isOnline = false;
    expect(await ask('v0.3.0/?project=1234', 'navigate')).toEqual({ status: 200, text: 'page v0.3.0 one', policy: ISOLATED['Content-Security-Policy'] });
    expect(await ask('v0.3.0/index.html', 'navigate')).toMatchObject({ text: 'page v0.3.0 one' });
    expect(await ask('v0.3.0/assets/main-one.js')).toMatchObject({ text: 'code' });
    expect(asked).toEqual([]);
    // The address of a project is nowhere in what is kept.
    expect(JSON.stringify(caches.contents)).not.toContain('1234');
  });

  it('take no half of a version for one, and go on where it stopped', async () => {
    version('v0.3.0');
    delete served['v0.3.0/theme.js'];
    expect(await copies.keep('v0.3.0')).toBe('failed');
    isOnline = false;
    expect(await ask('v0.3.0/', 'navigate')).toMatchObject({ status: 503, text: expect.stringContaining('FluidCAD 0.3.0 cannot be reached') });
    await expect(ask('v0.3.0/assets/main-one.js')).rejects.toThrow('Failed to fetch');
    isOnline = true;
    version('v0.3.0');
    copies = start();
    asked = [];
    expect(await copies.keep('v0.3.0')).toBe('whole');
    expect(asked).toEqual(['v0.3.0/files.json', 'v0.3.0/theme.js']);
  });

  it.each([true, false])('give a page what is just on its way into one once it is there (it comes: %s), and do not ask the site for it twice', async (isComing) => {
    version('v0.3.0');
    const asked: string[] = [];
    let arrive = (_came: boolean) => {};
    const arrived = new Promise<boolean>((resolve) => { arrive = resolve; });
    copies = new SiteCopies({
      root: ROOT, storage: caches.storage, openPages: async () => open,
      fetch: async (request) => {
        const isPage = typeof request !== 'string';
        const path = (isPage ? request.url : request).slice(ROOT.length);
        asked.push(path);
        if (!isPage && path.endsWith('.js') && !await arrived) {
          throw new TypeError('Failed to fetch');
        }
        return new Response(served[path], { headers: ISOLATED });
      },
    });
    const keeping = copies.keep('v0.3.0');
    await vi.waitFor(() => expect(asked).toContain('v0.3.0/theme.js'));
    asked.length = 0;
    const code = ask('v0.3.0/assets/main-one.js');
    // What is not named by its content may be another build's.
    expect(await ask('v0.3.0/theme.js')).toMatchObject({ text: 'theme' });
    expect(asked).toEqual(['v0.3.0/theme.js']);
    arrive(isComing);
    expect(await code).toMatchObject({ status: 200, text: 'code' });
    expect(await keeping).toBe(isComing ? 'whole' : 'failed');
    expect(asked).toEqual(isComing ? ['v0.3.0/theme.js'] : ['v0.3.0/theme.js', 'v0.3.0/assets/main-one.js']);
  });

  it('take nothing for a file that is not the one of the build: cut short, a login page, or without the headers', async () => {
    version('v0.3.0');
    served['v0.3.0/theme.js'] = 'the';
    expect(await copies.keep('v0.3.0')).toBe('failed');
    expect(Object.values(caches.contents).flat()).not.toContain(`${ROOT}v0.3.0/theme.js`);
    delete served['v0.3.0/files.json'];
    expect(await copies.keep('v0.3.0')).toBe('failed');
  });

  it('show a new start page at once, and the one that is kept without a network, or when the site is slow or broken', async () => {
    release('', 'one', { '': 'start one', 'assets/start-one.js': 'one' });
    await copies.keep('');
    served[''] = 'start two';
    expect(await ask('', 'navigate')).toMatchObject({ text: 'start two' });
    isOnline = false;
    expect(await ask('', 'navigate')).toMatchObject({ text: 'start one' });
    asked = [];
    expect(await ask('assets/start-one.js')).toMatchObject({ text: 'one' });
    expect(asked).toEqual([]);
  });

  it('leave alone what is none of the site\'s own files', async () => {
    expect(copies.answer(new Request('https://hub.example.com/api/v1/packages'))).toBeNull();
    expect(copies.answer(new Request(`${ROOT}v0.3.0/`, { method: 'POST' }))).toBeNull();
    expect(copies.answer(new Request(`${ROOT}service-worker.js`))).toBeNull();
    expect(copies.answer(new Request(`${ROOT}v0.3.0/files.json`))).toBeNull();
  });

  it('give the document of a frame with its own policy, its own version\'s, and nothing in its place', async () => {
    const frame = 'frames/page.html';
    const policy = 'sandbox allow-scripts; default-src \'none\'';
    version('v0.2.0');
    await copies.keep('v0.2.0');
    release('v0.3.0', 'one', { '': 'page', [frame]: 'frame' });
    policies[`v0.3.0/${frame}`] = policy;
    isOnline = false;
    await expect(ask(`v0.3.0/${frame}`, 'navigate')).rejects.toThrow();
    isOnline = true;
    await copies.keep('v0.3.0');
    isOnline = false;
    expect(await ask(`v0.3.0/${frame}`, 'navigate')).toEqual({ status: 200, text: 'frame', policy });
    await expect(ask(`v0.2.0/${frame}`, 'navigate')).rejects.toThrow();
  });

  it('have another build of the same version in the place of the first, while a tab goes on with that', async () => {
    version('v0.3.0', 'one');
    await copies.keep('v0.3.0');
    served = {};
    version('v0.3.0', 'two');
    open = [`${ROOT}v0.3.0/?project=1`, `${ROOT}v0.3.0/?project=2`];
    expect(await copies.keep('v0.3.0')).toBe('whole');
    expect(await ask('v0.3.0/', 'navigate')).toMatchObject({ text: 'page v0.3.0 two' });
    expect(await ask('v0.3.0/assets/main-one.js')).toMatchObject({ text: 'code' });
    open = [`${ROOT}v0.3.0/?project=1`];
    await copies.keep('v0.3.0');
    expect(versions()).toEqual(['v0.3.0']);
  });

  const keepAll = async (names: string[]) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (const name of names) {
      version(name);
      vi.setSystemTime(Date.now() + 1_000);
      await ask(`${name}/`, 'navigate');
      await copies.keep(name);
    }
  };

  it('stay of the versions a project is on, a tab has open or that were opened last, and of no other', async () => {
    await keepAll(['v0.1.0', 'v0.2.0', 'v0.3.0', 'v0.4.0', 'v0.5.0']);
    expect(versions()).toHaveLength(5);
    open = [`${ROOT}v0.2.0/?project=1`];
    await copies.notePins(['v0.1.0']);
    expect(versions()).toEqual(['v0.1.0', 'v0.2.0', 'v0.4.0', 'v0.5.0']);
  });

  it('make room for a version by the one opened longest ago, and give up when there is none left to go', async () => {
    await keepAll(['v0.1.0', 'v0.2.0']);
    open = [`${ROOT}v0.3.0/?project=1`];
    version('v0.3.0');
    caches.room = 330;
    release('v0.3.0', 'one', { '': 'page', 'assets/large-1.js': 'x'.repeat(150) });
    expect(await copies.keep('v0.3.0')).toBe('whole');
    expect(versions()).toContain('v0.3.0');
    release('v0.4.0', 'one', { '': 'page', 'assets/large-1.js': 'x'.repeat(400) });
    expect(await copies.keep('v0.4.0')).toBe('full');
    expect(versions()).toEqual(['v0.3.0']);
    // Not again at every visit.
    asked = [];
    caches.room = Infinity;
    expect(await copies.keep('v0.4.0')).toBe('full');
    expect(asked).toEqual(['v0.4.0/files.json']);
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
    expect(await copies.keep('v0.4.0')).toBe('whole');
  });

  it('go for the user\'s projects, but for those a tab is using', async () => {
    await keepAll(['v0.1.0', 'v0.2.0']);
    open = [`${ROOT}v0.2.0/?project=1`];
    await copies.makeRoom();
    expect(versions()).toEqual(['v0.2.0']);
  });
});
