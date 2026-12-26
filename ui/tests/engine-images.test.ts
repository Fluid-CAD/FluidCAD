import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { featureAssetUrl, getFeatureCatalog } from '../src/api';
import { EngineImages, engineImages } from '../src/engine-transport/engine-images';
import { engineTransport, setEngineTransport } from '../src/engine-transport/engine-transport';

// Pictures without a server to serve them: read over the transport, shown by
// an object URL, let go of when nothing lists them any more.

const http = engineTransport();
/** What the engine answers, by URL; what is not here is a 404. */
let files: Map<string, { type: string; text: string }>;
let asked: string[];
let live: Set<string>;
/** Holds answers back until it resolves. */
let gate: Promise<void> | null;

beforeEach(() => {
  files = new Map();
  asked = [];
  live = new Set();
  gate = null;
  let made = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:http://page/${++made}`;
    live.add(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void live.delete(url));
  setEngineTransport({
    servesUrls: false,
    openStream: () => { throw new Error('unused'); },
    fetch: async (url) => {
      asked.push(url);
      const file = files.get(url);
      const answer = file ? new Response(file.text, { headers: { 'Content-Type': file.type } }) : new Response('{"error":"none"}', { status: 404 });
      await gate;
      return answer;
    },
  });
});

afterEach(() => {
  setEngineTransport(http);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const svg = (text: string) => ({ type: 'image/svg+xml', text });
const A = 'api/features/asset?id=a&path=a.svg';
const B = 'api/features/asset?id=b&path=b.svg';

describe('the engine\'s pictures', () => {
  it('that no list names are read for the image that shows them, once', async () => {
    vi.stubGlobal('FileReader', class {
      result = '';
      onload = () => {};
      async readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,${btoa(await blob.text())}`;
        this.onload();
      }
    });
    files.set(A, svg('<svg/>'));
    const images = new EngineImages();
    const [first, second, missing, own] = Array.from({ length: 4 }, () => ({ src: '' }) as HTMLImageElement);
    images.show(first, A);
    images.show(second, A);
    images.show(missing, B);
    images.show(own, 'icons/solid.png');
    await vi.waitFor(() => expect([first.src, second.src, missing.src]).toEqual([...Array(2).fill(`data:image/svg+xml;base64,${btoa('<svg/>')}`), 'data:,']));
    expect(own.src).toBe('icons/solid.png');
    expect(asked).toEqual([A, B]);
    setEngineTransport(http);
    images.show(first, A);
    expect(first.src).toBe(A);
  });

  it('are shown by their URL where a server answers it, and nothing is read ahead', async () => {
    setEngineTransport(http);
    const images = new EngineImages();
    await images.load('features', [A]);
    expect(images.srcOf(A)).toBe(A);
    expect(images.urlOf(A)).toBe(A);
    expect(asked).toEqual([]);
  });

  it('are shown by an object URL that still tells which they are', async () => {
    files.set(A, svg('<svg/>'));
    const images = new EngineImages();
    await images.load('features', [A, `${A}&v=3`]);
    expect(asked).toEqual([A]);
    expect(images.srcOf(`${A}&v=4`)).toBe(`blob:http://page/1#${A}&v=4`);
    expect(images.urlOf(images.srcOf(A))).toBe(A);
    expect(images.srcOf('icons/solid.png')).toBe('icons/solid.png');
    expect(images.srcOf('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('that are missing, or no pictures, get a source that fails', async () => {
    files.set(B, { type: 'text/html', text: '<script>alert(1)</script>' });
    const images = new EngineImages();
    await images.load('features', [A, B]);
    expect([images.srcOf(A), images.srcOf(B), live.size]).toEqual(['data:,', 'data:,', 0]);
  });

  it('are let go of when their file changed or no list names them any more', async () => {
    files.set(A, svg('one')).set(B, svg('two'));
    const images = new EngineImages();
    await images.load('features', [A, B]);
    await images.load('generated', [B]);
    const [first, second] = [images.srcOf(A), images.srcOf(B)];
    files.set(A, svg('new'));
    await images.load('features', [A, B]);
    expect(images.srcOf(A)).not.toBe(first);
    expect(images.srcOf(B)).toBe(second);
    expect(live.size).toBe(2);
    await images.load('features', []);
    expect([images.srcOf(A), images.srcOf(B)]).toEqual(['data:,', second]);
    await images.load('generated', []);
    expect(live.size).toBe(0);
  });

  it('are as the newest of two loads read them, whichever ends first', async () => {
    files.set(A, svg('old'));
    const images = new EngineImages();
    let open!: () => void;
    gate = new Promise((resolve) => {
      open = resolve;
    });
    const older = images.load('features', [A]);
    gate = null;
    files.set(B, svg('new'));
    await images.load('features', [B]);
    open();
    await older;
    expect([images.srcOf(A), live.size]).toEqual(['data:,', 1]);
    expect(images.srcOf(B)).toMatch(/^blob:/);
  });
});

describe('the feature catalog without a server', () => {
  const feature = (over: object) => ({ id: 'clip', exportName: 'clip', modulePath: '/p/clip.feature.js', builtIn: false, meta: null, ...over });

  it('brings its icon and every image its dialog shows', async () => {
    const meta = {
      icon: './clip.svg',
      params: { size: { type: 'select', options: [{ value: 1, image: './one.png' }], aside: [{ image: './size.png' }] }, image: { type: 'boolean' } },
      layout: [{ tabs: [{ label: 'A', items: [{ image: './drawing.svg', alt: 'x' }] }] }],
      aside: [{ note: 'image' }, { image: './clip.svg' }],
    };
    const paths = ['./clip.svg', './one.png', './size.png', './drawing.svg'];
    paths.forEach((path) => files.set(featureAssetUrl('clip', path), svg(path)));
    const features = [feature({ meta }), feature({ id: 'draft', builtIn: true, meta: { icon: 'draft' } }), feature({ id: null, error: 'broken' })];
    files.set('api/features/catalog', { type: 'application/json', text: JSON.stringify({ features }) });
    expect(await getFeatureCatalog()).toEqual(features);
    expect(asked.slice(1).sort()).toEqual(paths.map((path) => featureAssetUrl('clip', path)).sort());
    paths.forEach((path) => expect(engineImages.srcOf(featureAssetUrl('clip', path, 7))).toMatch(/^blob:/));

    // An engine that cannot answer now took nothing away.
    files.delete('api/features/catalog');
    expect(await getFeatureCatalog()).toBeNull();
    expect(live.size).toBe(4);
  });
});
