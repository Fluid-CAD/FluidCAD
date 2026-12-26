import type { OwnFiles } from './own-files.ts';
import { OwnScripts } from './own-scripts.ts';
import { OwnStyles } from './own-styles.ts';

/** The attributes that name a file to load, and of which elements. */
const LOADS: Record<string, readonly string[]> = {
  src: ['img', 'script', 'source', 'video', 'audio', 'input', 'track'],
  href: ['link', 'image', 'use'],
  'xlink:href': ['image', 'use'],
  poster: ['video'],
};
/** The attributes that name several, each with its size. */
const LOAD_SETS: Record<string, readonly string[]> = { srcset: ['img', 'source'], imagesrcset: ['link'] };
/** One of those, and the size after it. An address may have commas, but not at its ends. */
const LOAD_SET_ADDRESS = /([^\s,](?:\S*[^\s,])?)(?:\s+[^\s,][^,]*)?\s*(?:,|$)/g;

/** The elements whose content is text to the parser, whatever is in it. */
const TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);

/** The types a script runs by. */
const SCRIPT_TYPES = /^(|module|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript)$/i;

const TAG = /<([a-z][^\s/>]*)/iy;
const ATTRIBUTE = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;

type Attribute = { name: string; value: string; start: number; end: number };

/**
 * The addresses in markup, found as a parser finds them and changed where
 * they stand: everything else stays as it was, the line numbers too, by which
 * a page's errors are told.
 */
export class OwnMarkup {
  /** What the page's own import maps say: a document takes one before it runs a module, and the shell's comes first. */
  private readonly imports: Record<string, string> = {};

  /** `onProblem` is told, in a sentence, of what the page has that does not work here. */
  constructor(private readonly files: OwnFiles, private readonly onProblem: (message: string) => void = () => {}) {}

  /** A whole document, with the import map its modules need first in it. */
  document(html: string): string {
    const text = this.rewrite(html, true);
    const map = JSON.stringify({ imports: { ...this.imports, ...OwnScripts.names(this.files) } }).replaceAll('<', '\\u003c');
    const at = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(text)?.[0].length ?? 0;
    return `${text.slice(0, at)}<script type="importmap">${map}</script>${text.slice(at)}`;
  }

  /** Markup a script puts in the document, where no script in it runs. */
  fragment(html: string): string {
    return html.includes('<') ? this.rewrite(html, false) : html;
  }

  /** The value of an attribute, with the addresses of the page's own files in it. */
  attribute(element: string, name: string, value: string): string {
    if (LOADS[name]?.includes(element)) {
      return this.files.urlOf(value) ?? value;
    }
    if (LOAD_SETS[name]?.includes(element)) {
      return value.replace(LOAD_SET_ADDRESS, (whole, address: string) => whole.replace(address, () => this.files.urlOf(address) ?? address));
    }
    return name === 'style' ? OwnStyles.rewrite(value, this.files) : value;
  }

  private rewrite(html: string, runs: boolean): string {
    let out = '';
    let done = 0;
    const put = (start: number, end: number, text: string) => {
      out += html.slice(done, start) + text;
      done = end;
    };
    let at = html.indexOf('<');
    while (at >= 0) {
      if (html.startsWith('<!--', at)) {
        const close = html.indexOf('-->', at + 2);
        at = close < 0 ? -1 : html.indexOf('<', close);
        continue;
      }
      TAG.lastIndex = at;
      const tag = TAG.exec(html);
      if (tag === null) {
        at = html.indexOf('<', at + 1);
        continue;
      }
      const element = tag[1].toLowerCase();
      const { attributes, end } = OwnMarkup.attributes(html, TAG.lastIndex);
      const type = attributes.find(({ name }) => name === 'type')?.value.trim() ?? '';
      const isMap = element === 'script' && runs && type.toLowerCase() === 'importmap';
      for (const { name, value, start, end: after } of attributes) {
        const own = isMap && name === 'type' ? 'importmap-read' : this.attribute(element, name, value);
        if (own !== value) {
          put(start, after, `${name}="${OwnMarkup.escape(own)}"`);
        }
      }
      if (!TEXT_ELEMENTS.has(element)) {
        at = html.indexOf('<', end);
        continue;
      }
      const close = OwnMarkup.closing(html, element, end);
      const content = html.slice(end, close);
      if (isMap) {
        this.readMap(content);
      } else if (element === 'style') {
        put(end, close, OwnStyles.rewrite(content, this.files));
      } else if (element === 'script' && runs && SCRIPT_TYPES.test(type)) {
        put(end, close, OwnScripts.rewrite(content, this.files));
      }
      at = html.indexOf('<', close + 1);
    }
    return out + html.slice(done);
  }

  /** The attributes of the tag whose name ends at `at`, and where the tag ends. */
  private static attributes(html: string, at: number): { attributes: Attribute[]; end: number } {
    const attributes: Attribute[] = [];
    ATTRIBUTE.lastIndex = at;
    for (let match = ATTRIBUTE.exec(html); match !== null; match = ATTRIBUTE.exec(html)) {
      at = ATTRIBUTE.lastIndex;
      const [whole, name, ...values] = match;
      const value = values.find((found) => found !== undefined) ?? '';
      attributes.push({ name: name.toLowerCase(), value: OwnMarkup.unescape(value), start: match.index + whole.indexOf(name), end: at });
    }
    const close = html.indexOf('>', at);
    return { attributes, end: close < 0 ? html.length : close + 1 };
  }

  /** Where the text of the element ends: at its closing tag, or with the markup. */
  private static closing(html: string, element: string, from: number): number {
    const tag = new RegExp(`</${element}(?=[\\s/>])`, 'gi');
    tag.lastIndex = from;
    return tag.exec(html)?.index ?? html.length;
  }

  private readMap(text: string): void {
    let map: { imports?: Record<string, unknown>; scopes?: Record<string, unknown> } | null;
    try {
      map = JSON.parse(text);
    } catch (err) {
      this.onProblem(`The page's import map could not be read: ${(err as Error).message}`);
      return;
    }
    if (map?.scopes && Object.keys(map.scopes).length > 0) {
      this.onProblem('The scopes of an import map do nothing in the browser version: its imports alone are read.');
    }
    for (const [specifier, address] of Object.entries(map?.imports ?? {})) {
      const own = OwnScripts.specifier(specifier, this.files);
      this.imports[own ?? specifier] ??= this.files.urlOf(String(address)) ?? String(address);
    }
  }

  private static unescape(value: string): string {
    return value.replace(/&quot;|&#39;|&#x27;/gi, (entity) => (entity === '&quot;' ? '"' : "'")).replaceAll('&amp;', '&');
  }

  private static escape(value: string): string {
    return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  }
}
