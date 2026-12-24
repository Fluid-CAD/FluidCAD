import { engineFetch, engineTransport } from './engine-transport';

/** What was read of a picture. */
type PictureFile = { blob: Blob; bytes: Uint8Array };

type Picture = { objectUrl: string; bytes: Uint8Array };

/** How every URL of the engine starts, but for the page's own files: icons it is served with, `data:` pictures. */
const ENGINE_URL = /^\/?api\//;

/** How many of the pictures shown one by one are kept to be shown again. */
const SHOWN_KEPT = 64;

/**
 * The pictures the engine has for an `<img>`: a custom feature's icon and
 * its options' images, a package's workspace icons.
 *
 * Everywhere in the page such a picture goes by its URL
 * (`api/features/asset?…`), and only what sets an `<img>`'s source asks
 * {@link srcOf} for what to put there. Behind a server that is the URL. With
 * none, nothing answers a URL, so what lists the pictures (the feature
 * catalog, the workspace catalog) {@link load}s them first, over the
 * transport, and the source is an object URL of what was loaded. Where no
 * list names a picture beforehand (what the hub has), {@link show} loads it
 * for the one `<img>`.
 */
export class EngineImages {
  private readonly pictures = new Map<string, Picture>();
  /** Which pictures each list names: one no list names any more is let go of. */
  private readonly lists = new Map<string, Set<string>>();
  /** Each list's newest load: an older one waits for it and leaves the pictures to it. */
  private readonly loads = new Map<string, Promise<void>>();
  /** The pictures shown one by one, as `data:` URLs: the oldest first, and nothing to let go of but the text. */
  private readonly shown = new Map<string, Promise<string>>();

  /**
   * The `src` that shows the picture at `url`; a URL that is no route of the
   * engine is answered as it is. A picture that was not loaded gets a source
   * that fails, as a missing one's does: the `<img>` shows what it shows
   * then, and nothing is asked of the site the page came from.
   */
  srcOf(url: string): string {
    if (engineTransport().servesUrls || !ENGINE_URL.test(url)) {
      return url;
    }
    const picture = this.pictures.get(EngineImages.keyOf(url));
    // The URL goes along as the fragment, which has no part in what an object URL shows: see `urlOf`.
    return picture ? `${picture.objectUrl}#${url}` : 'data:,';
  }

  /** Shows the picture at `url` in `img`, whose `error` tells of one that cannot be had, as it does of any. */
  show(img: HTMLImageElement, url: string): void {
    if (engineTransport().servesUrls || !ENGINE_URL.test(url)) {
      img.src = url;
      return;
    }
    let picture = this.shown.get(url);
    if (!picture) {
      picture = EngineImages.dataUrlOf(url);
      this.shown.set(url, picture);
      if (this.shown.size > SHOWN_KEPT) {
        this.shown.delete(this.shown.keys().next().value!);
      }
    }
    picture.then((src) => { img.src = src; }, () => {
      this.shown.delete(url);
      img.src = 'data:,';
    });
  }

  private static async dataUrlOf(url: string): Promise<string> {
    const res = await engineFetch(url);
    const blob = await res.blob();
    if (!res.ok || !blob.type.startsWith('image/')) {
      throw new Error(`There is no picture at ${url}.`);
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  /** The URL a source made by {@link srcOf} stands for. */
  urlOf(src: string): string {
    return src.startsWith('blob:') ? src.slice(src.indexOf('#') + 1) : src;
  }

  /**
   * Have the pictures at `urls` at hand: all that the list named `list` has
   * now. The ones it had and names no more are let go of, and so is one whose
   * file changed, for the new one: an `<img>` showing it keeps it until it is
   * given another source. Nothing to do where URLs are served.
   */
  load(list: string, urls: readonly string[]): Promise<void> {
    if (engineTransport().servesUrls) {
      return Promise.resolve();
    }
    const load: Promise<void> = this.read(urls).then((read) => {
      const newest = this.loads.get(list);
      return newest === load ? this.take(list, read) : newest;
    });
    this.loads.set(list, load);
    return load;
  }

  /** The pictures at `urls` that could be had, by key. */
  private async read(urls: readonly string[]): Promise<Map<string, PictureFile>> {
    const read = new Map<string, PictureFile>();
    await Promise.all([...new Set(urls.map(EngineImages.keyOf))].map(async (key) => {
      try {
        const res = await engineFetch(key);
        const blob = await res.blob();
        // What is opened at an object URL is a page of this origin, so nothing but a picture gets one.
        // An SVG may hold scripts, but no more than the feature code it comes with may do.
        if (res.ok && blob.type.startsWith('image/')) {
          read.set(key, { blob, bytes: new Uint8Array(await blob.arrayBuffer()) });
        }
      } catch (err) {
        console.warn(`The picture at ${key} could not be read:`, err);
      }
    }));
    return read;
  }

  private take(list: string, read: ReadonlyMap<string, PictureFile>): void {
    this.lists.set(list, new Set(read.keys()));
    for (const [key, file] of read) {
      this.keep(key, file);
    }
    this.sweep();
  }

  private keep(key: string, { blob, bytes }: PictureFile): void {
    const held = this.pictures.get(key);
    if (held && EngineImages.same(held.bytes, bytes)) {
      return;
    }
    if (held) {
      URL.revokeObjectURL(held.objectUrl);
    }
    this.pictures.set(key, { objectUrl: URL.createObjectURL(blob), bytes });
  }

  private sweep(): void {
    const named = new Set([...this.lists.values()].flatMap((keys) => [...keys]));
    for (const [key, { objectUrl }] of this.pictures) {
      if (!named.has(key)) {
        URL.revokeObjectURL(objectUrl);
        this.pictures.delete(key);
      }
    }
  }

  /** The picture's URL without its `v`, which only keeps a browser from showing an older copy. */
  private static keyOf(url: string): string {
    const [path, query = ''] = url.split('?');
    const params = new URLSearchParams(query);
    params.delete('v');
    return `${path}?${params.toString()}`;
  }

  private static same(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((byte, i) => byte === b[i]);
  }
}

export const engineImages = new EngineImages();
