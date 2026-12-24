import { parse, type ImportSpecifier } from 'es-module-lexer/js';
import type { OwnFiles } from './own-files.ts';

/**
 * The imports of a script. A module cannot import `./other.js` from a
 * `blob:`, and two that import each other cannot have each other's address
 * written in them either. So each is imported by a name of its own,
 * `own:lib/other.js`, which the document's import map gives its address.
 */
export class OwnScripts {
  private static readonly SCHEME = 'own:';
  /** What a script calls to import what it computes. */
  private static readonly IMPORTED = '__fluidcadImported';

  /** `source`, of the file `from` or of the document, with the imports of the page's own files by the names of {@link names}. */
  static rewrite(source: string, files: OwnFiles, from?: string): string {
    if (!source.includes('import')) {
      return source;
    }
    let imports: readonly ImportSpecifier[];
    try {
      [imports] = parse(source);
    } catch {
      // The browser says what is wrong with it, when it runs it.
      return source;
    }
    let out = '';
    let done = 0;
    for (const { start, end, text } of imports.map((found) => OwnScripts.edit(source, found, files, from)).filter((edit) => edit !== null)) {
      out += source.slice(done, start) + text;
      done = end;
    }
    return out + source.slice(done);
  }

  /** What the import map says of the page's own files. */
  static names(files: OwnFiles): Record<string, string> {
    return Object.fromEntries(files.entries().map(([name, url]) => [OwnScripts.SCHEME + name, url]));
  }

  /** Lets scripts import what they compute. */
  static install(files: OwnFiles): void {
    Object.defineProperty(window, OwnScripts.IMPORTED, {
      value: (specifier: unknown, from: string | null) => OwnScripts.specifier(String(specifier), files, from ?? undefined) ?? specifier,
    });
  }

  private static edit(source: string, found: ImportSpecifier, files: OwnFiles, from?: string): { start: number; end: number; text: string } | null {
    const { n: literal, s: start, e: end, d: dynamic, ss, se } = found;
    if (dynamic === -2) {
      const isUrl = source.startsWith('.url', se);
      return isUrl && from !== undefined ? { start: ss, end: se + '.url'.length, text: JSON.stringify(files.addressOf(from)) } : null;
    }
    if (literal === undefined) {
      return { start, end, text: `${OwnScripts.IMPORTED}(${source.slice(start, end)}, ${JSON.stringify(from ?? null)})` };
    }
    const own = OwnScripts.specifier(literal, files, from);
    return own === null ? null : { start, end, text: dynamic >= 0 ? JSON.stringify(own) : own };
  }

  /** The name to import a file of the page's folder by, or its address when there is no such file; null for a bare name and an address elsewhere. */
  static specifier(specifier: string, files: OwnFiles, from?: string): string | null {
    if (!/^(\.{0,2}\/|[a-z][a-z\d+.-]*:)/i.test(specifier)) {
      return null;
    }
    const name = files.nameOf(specifier, from);
    if (name === null) {
      return null;
    }
    return files.has(name) ? OwnScripts.SCHEME + name : files.addressOf(name);
  }
}
