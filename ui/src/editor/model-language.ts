/**
 * The Monaco language a workspace file's model is created in, by its
 * extension. Every file the editor loads used to be JavaScript, which is
 * what the TypeScript service checks; an `.html` / `.htm` page (a document
 * since WP H.3, its code shown on "Open source") is HTML instead, coloured
 * by Monaco's HTML tokenizer and kept away from the JavaScript checks, which
 * would report the markup as syntax errors.
 */
export class ModelLanguage {
  /** The languages other than JavaScript, by lower-case extension. */
  private static readonly BY_EXTENSION: Readonly<Record<string, string>> = {
    '.html': 'html',
    '.htm': 'html',
  };

  /** The language of `path`'s model: `html` for a web page, else `javascript`. */
  static of(path: string): string {
    const name = path.split(/[\\/]/).pop() ?? '';
    const dot = name.lastIndexOf('.');
    const extension = dot === -1 ? '' : name.slice(dot).toLowerCase();
    return ModelLanguage.BY_EXTENSION[extension] ?? 'javascript';
  }
}
