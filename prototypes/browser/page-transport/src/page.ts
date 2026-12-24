// What `ui/src` does over the port, in a real page: its own API calls, its
// message stream, its pictures.
import { exportShapes, featureAssetUrl, fetchMeshes, getFeatureCatalog } from '../../../../ui/src/api.ts';
import { fetchEngineTypes } from '../../../../ui/src/editor/editor-api.ts';
import { engineImages } from '../../../../ui/src/engine-transport/engine-images.ts';
import { engineFetch, engineTransport, setEngineTransport } from '../../../../ui/src/engine-transport/engine-transport.ts';
import { PortEngineTransport } from '../../../../ui/src/engine-transport/port-engine-transport.ts';
import { ICON_IMG_FALLBACK, iconImage } from '../../../../ui/src/ui/object-icons.ts';
import { FILES, MODEL, PROJECT } from '../../server-in-worker/src/project.ts';

const post = (url: string, body: unknown) => (
  engineFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
);
const seen = async () => (await engineFetch('probe/seen')).json();

async function until(holds: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (await holds()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

/** How wide the picture an `<img>` ends up with is; 0 for none. */
async function widthOf(img: HTMLImageElement): Promise<number> {
  document.body.append(img);
  await until(() => img.complete, 3000);
  await img.decode().catch(() => {});
  return img.naturalWidth;
}

export async function check(files: Record<string, string>): Promise<Record<string, unknown>> {
  // Said as they come, so a check that hangs tells after which.
  const results: Record<string, unknown> = new Proxy({}, {
    set: (held, what, good) => {
      console.log(good === true ? 'holds' : 'WRONG', what);
      return Reflect.set(held, what, good);
    },
  });
  const worker = new Worker('./worker.js', { type: 'module' });
  const accept = (port: MessagePort) => new Promise<void>((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.type === 'accepted' ? resolve() : reject(new Error(data.message)));
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage({ port, files }, [port]);
  });
  const channel = new MessageChannel();
  const page = new PortEngineTransport(channel.port1);
  setEngineTransport(page);
  await accept(channel.port2);

  const stream = engineTransport().openStream();
  const messages: any[] = [];
  let closed = 0;
  stream.addEventListener('message', (event) => messages.push(JSON.parse(event.data)));
  stream.addEventListener('close', () => {
    closed += 1;
  });

  const rendered = await (await post('api/render', { filePath: MODEL, code: FILES[MODEL] })).json();
  results['the scene comes before the answer to the render'] = rendered.state === 'rendered' && messages.some(({ type }) => type === 'scene-rendered');
  const step = (await exportShapes({ format: 'step', shapeIds: 'all' })).blob;
  results['an export is a file'] = step.type === 'application/step' && (await step.text()).startsWith('ISO-10303-21;');
  results['the page\'s own calls answer'] = JSON.stringify(await fetchMeshes(['none'])) === '{"meshes":{},"missing":["none"]}';

  let inOrder = true;
  await Promise.all(Array.from({ length: 300 }, async (_, n) => {
    await engineFetch(`probe/push/${n}`);
    inOrder &&= messages.some((message) => message.type === 'probe' && message.n === n);
  }));
  const pushed = messages.filter(({ type }) => type === 'probe').map(({ n }) => n);
  results['300 pushes each before their own reply'] = inOrder && pushed.every((n, i) => n === i);

  const abort = new AbortController();
  const waiting = engineFetch('probe/wait', { signal: abort.signal }).catch((err) => err.name);
  setTimeout(() => abort.abort(), 20);
  results['an abort rejects and reaches the handler'] = await waiting === 'AbortError' && await until(async () => (await seen()).abandoned === 1);

  const length = 64 * 1024 * 1024;
  const at = performance.now();
  const bytes = new Uint8Array(await (await engineFetch(`probe/bytes/${length}`)).arrayBuffer());
  const ms = Math.round(performance.now() - at);
  results['64 MB arrive whole'] = bytes.length === length && bytes[length - 1] === (length - 1) % 251;
  const text = `// ${'x'.repeat(5_000_000)}`;
  await post('api/files/write', { path: 'long.js', content: text });
  results['5 MB of text go and come back'] = (await (await engineFetch('api/files/read?path=long.js')).json()).content === text;

  channel.port1.postMessage({ type: 'request', id: 'x' });
  channel.port1.postMessage('nonsense');
  channel.port1.postMessage({ type: 'request', id: 1e9, method: 'GET', url: 'https://elsewhere.example/', headers: {}, body: null });
  results['malformed messages change nothing'] = (await seen()).pages === 1;

  const [feature] = (await getFeatureCatalog())!.filter(({ id }) => id === 'boss');
  const icon = featureAssetUrl('boss', feature.meta!.icon!);
  const img = iconImage(icon, '');
  results['a feature\'s icon shows from an object URL'] = await widthOf(img) > 0 && img.src.startsWith('blob:') && engineImages.urlOf(img.src) === icon;
  const holder = document.createElement('div');
  holder.innerHTML = `<img src="${engineImages.srcOf(icon)}" ${ICON_IMG_FALLBACK} />`;
  results['and in markup'] = await widthOf(holder.querySelector('img')!) > 0;
  await post('api/files/write', { path: 'boss.svg', content: '<svg xmlns="http://www.w3.org/2000/svg" width="77" height="77"><rect width="9" height="9"/></svg>' });
  await getFeatureCatalog();
  results['a saved icon replaces it, and the old one is let go of'] = await widthOf(iconImage(`${icon}&v=1`, '')) === 77
    // Asked by `fetch`: a document may show again a picture it has drawn, whatever became of its URL.
    && await fetch(img.src).then(() => false, () => true);
  const none = iconImage(featureAssetUrl('nothing', './none.svg'), '');
  document.body.append(none);
  results['a picture that is not there shows the default one'] = await until(() => none.getAttribute('src') === 'icons/solid.png');

  const types = await fetchEngineTypes();
  results['the editor\'s types come from beside the page'] = types.files.length > 300;

  const frame = document.createElement('iframe');
  const said = (what: string) => new Promise<void>((resolve) => {
    window.addEventListener('message', function heard({ data }) {
      if (data === what) {
        window.removeEventListener('message', heard);
        resolve();
      }
    });
  });
  frame.src = './frame.html';
  const ready = said('ready');
  document.body.append(frame);
  await ready;
  const second = new MessageChannel();
  await accept(second.port2);
  const open = said('open');
  frame.contentWindow!.postMessage('port', '*', [second.port1]);
  await open;
  const both = (await seen()).pages;
  const left = performance.now();
  frame.remove();
  results['a page that vanishes is noticed, the other goes on'] = both === 2 && await until(async () => (await seen()).pages === 1);
  const noticed = Math.round(performance.now() - left);

  const last = engineFetch('probe/wait').catch((err) => err.constructor.name);
  worker.terminate();
  page.close();
  results['a transport closed on a dead worker fails what was asked'] = await last === 'TypeError' && closed === 1;
  return { results: { ...results }, ms, noticed };
}

Object.assign(globalThis, { check });
