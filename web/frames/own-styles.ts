import type { OwnFiles } from './own-files.ts';

/** What matters in a stylesheet: comments and strings, to pass over, `@import "…"` and `url(…)`. */
const TOKEN = /\/\*[\s\S]*?\*\/|(@import\s+)(?:"([^"]*)"|'([^']*)')|\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]+))\s*\)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/gi;

/** The addresses in a stylesheet. */
export class OwnStyles {
  /** `css`, of the file `from` or of the document, with the addresses of the page's own files in it. */
  static rewrite(css: string, files: OwnFiles, from?: string): string {
    return css.replace(TOKEN, (whole, atImport: string | undefined, ...addresses: (string | undefined)[]) => {
      const address = addresses.slice(0, 5).find((found) => typeof found === 'string');
      const url = address === undefined ? null : files.urlOf(address, from);
      return url === null ? whole : `${atImport ?? ''}url("${url}")`;
    });
  }

  /** The files of the page's folder that the stylesheet `from` takes in, each to have its own address first. */
  static imports(css: string, files: OwnFiles, from: string): string[] {
    return [...css.matchAll(TOKEN)]
      .map((match) => match.slice(2, 7).find((found) => found !== undefined))
      .map((address) => (address === undefined ? null : files.nameOf(address, from)))
      .filter((name) => name !== null && name.toLowerCase().endsWith('.css')) as string[];
  }
}
