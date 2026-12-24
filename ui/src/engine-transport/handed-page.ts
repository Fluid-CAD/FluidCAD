import { engineFetch, engineTransport } from './engine-transport';

/** The tag of what the frame and the app say to each other here; their shape is version 1. */
const CHANNEL = 'fluidcad-shell';

/** The address of a page of a package, and the folder of its files: what lists them, and what they are under. */
const FOLDER = /^\/api\/package-ui\/(?:project|[^/]+\/[^/]+\/[^/]+)(?=\/)/;

/** What a frame is handed. Mirrored in `web/frames/own-files.ts`, which takes it. */
type Content = {
  html: string;
  /** The document's path in the folder of its files; empty for one with no files. */
  name: string;
  files: Record<string, { type: string; bytes: ArrayBuffer }>;
  left: string[];
  /** Files are beside it that it is never handed: it is no page of a package. */
  isAlone: boolean;
};

/** The documents a frame can start as (`web/frame-build.ts`), beside the app's page. */
export type Shell = 'page' | 'network' | 'print';

/**
 * A page of the engine for a sandboxed frame, where the engine is in a worker
 * of this page and answers no frame (`EngineTransport.servesUrls`). The frame
 * loads a document of the site's in its place, which says that it is ready;
 * it is then handed the page and the files it may load, and becomes the page.
 *
 * Only a package's page is handed files, those of its own `ui/`. A page can
 * read all it is handed, which for them is so on the desktop as well. An HTML
 * view can there only show what lies beside it in the project, and not read
 * it; no way was found to keep that here, so it gets none and is told why.
 *
 * Everything is read through the engine's own routes, whose checks say what
 * the page may have, and nothing else is handed: no port, nothing to ask
 * the engine with. What holds the page in is what the site's document was
 * served with, not this code.
 */
export class HandedPage {
  private constructor(
    /** What the frame's `src` is to be. */
    readonly src: string,
    private readonly content: Content,
  ) {}

  /** Reads the page at `url`, a route of the engine; one it refuses is a page that says why. */
  static async read(url: string, shell: Shell = 'page'): Promise<HandedPage> {
    try {
      const { path, response } = await HandedPage.document(url);
      const html = await response.text();
      if (!response.ok) {
        return HandedPage.saying(html, shell);
      }
      const folder = FOLDER.exec(path)?.[0];
      const beside = folder === undefined ? { files: {}, left: [] } : await HandedPage.beside(folder);
      const name = folder === undefined ? '' : decodeURIComponent(path.slice(folder.length + 1));
      return new HandedPage(HandedPage.addressOf(HandedPage.usesNetwork(response) ? 'network' : shell), { html, name, isAlone: folder === undefined, ...beside });
    } catch (err) {
      return HandedPage.saying(err instanceof Error ? err.message : String(err), shell);
    }
  }

  /** Hands the page to `frame` once the document in it says it is ready, and never again; `onHanded` is called then. Answers how to stop waiting. */
  handTo(frame: HTMLIFrameElement, onHanded: () => void = () => {}): () => void {
    const heard = (event: MessageEvent) => {
      const data = event.data as { channel?: unknown; version?: unknown; type?: unknown } | null;
      if (event.source === null || event.source !== frame.contentWindow || data?.channel !== CHANNEL || data.version !== 1 || data.type !== 'ready') {
        return;
      }
      stop();
      const bytes = Object.values(this.content.files).map((file) => file.bytes);
      // Its origin is opaque, so the message can name none; only the site's own document is in the frame yet.
      frame.contentWindow!.postMessage({ channel: CHANNEL, version: 1, type: 'page', ...this.content }, '*', bytes);
      onHanded();
    };
    const stop = () => window.removeEventListener('message', heard);
    window.addEventListener('message', heard);
    return stop;
  }

  /** The document at `url`, by way of a redirect if the engine gives one: its path is what its addresses are relative to. */
  private static async document(url: string): Promise<{ path: string; response: Response }> {
    const response = await engineFetch(url);
    const to = response.status === 302 ? response.headers.get('location') : null;
    return to === null
      ? { path: new URL(url, 'http://engine/').pathname, response }
      : { path: new URL(to, 'http://engine/').pathname, response: await engineFetch(to) };
  }

  /** The files of `folder` a page may load, read. */
  private static async beside(folder: string): Promise<Pick<Content, 'files' | 'left'>> {
    const listed = await engineFetch(folder);
    if (!listed.ok) {
      return { files: {}, left: [] };
    }
    const { files, left } = await listed.json() as { files: string[]; left: string[] };
    const read = await Promise.all(files.map(async (name) => {
      const response = await engineFetch(`${folder}/${name.split('/').map(encodeURIComponent).join('/')}`);
      const file = { type: response.headers.get('content-type') ?? '', bytes: await response.arrayBuffer() };
      return response.ok ? [[name, file] as const] : [];
    }));
    return { files: Object.fromEntries(read.flat()), left };
  }

  /** Whether the project lets the page load from the network: the engine says so in the policy it answers with. */
  private static usesNetwork(response: Response): boolean {
    return /\bimg-src [^;]*\bhttps:(?=[\s;]|$)/.test(response.headers.get('content-security-policy') ?? '');
  }

  private static saying(text: string, shell: Shell): HandedPage {
    const said = HandedPage.sentence(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return new HandedPage(HandedPage.addressOf(shell), { html: `<!doctype html><p style="font: 14px sans-serif; padding: 16px">${said}</p>`, name: '', files: {}, left: [], isAlone: false });
  }

  /** The sentence in an engine's refusal, or the text itself. */
  private static sentence(text: string): string {
    try {
      const { error } = JSON.parse(text) as { error?: unknown };
      return typeof error === 'string' ? error : text;
    } catch {
      return text;
    }
  }

  private static addressOf(shell: Shell): string {
    return `frames/${shell}.html`;
  }
}

/**
 * Puts `frame` in `parent`, with what the engine answers at `url` in it: by
 * its address where a server answers a frame, and else handed over, once it
 * is read. Answers how many times the frame loads by that, and how to give it
 * up. A frame goes in with its address: without one it would load a blank
 * page first.
 */
export function putFrame(parent: HTMLElement, frame: HTMLIFrameElement, url: string, { shell = 'page', onHanded }: { shell?: Shell; onHanded?: () => void } = {}): { loads: number; stop(): void } {
  if (engineTransport().servesUrls) {
    frame.setAttribute('src', url);
    parent.appendChild(frame);
    return { loads: 1, stop: () => {} };
  }
  let stop = () => {};
  let isWanted = true;
  void HandedPage.read(url, shell).then((page) => {
    if (isWanted) {
      stop = page.handTo(frame, onHanded);
      frame.setAttribute('src', page.src);
      parent.appendChild(frame);
    }
  });
  return { loads: 2, stop: () => { isWanted = false; stop(); } };
}
