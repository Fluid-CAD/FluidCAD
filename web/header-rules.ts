/** The headers of one path of a site, `*` at its end standing for anything. */
export type HeaderRule = { path: string; headers: Record<string, string> };

/** Rules of the form of a `_headers` file, read and applied. In a module of its own for the host's code (`hosting/site-worker.ts`), which has no Node. */
export class HeaderRules {
  static parse(text: string): HeaderRule[] {
    const rules: HeaderRule[] = [];
    for (const line of text.split('\n')) {
      const header = /^\s+([^:]+): (.*)$/.exec(line);
      if (header) {
        rules.at(-1)!.headers[header[1]] = header[2];
      } else if (line.startsWith('/')) {
        rules.push({ path: line, headers: {} });
      }
    }
    return rules;
  }

  /** What `rules` say of the file at `path`, which begins with a slash. */
  static of(rules: readonly HeaderRule[], path: string): Record<string, string> {
    return Object.assign({}, ...rules.filter((rule) => HeaderRules.matches(rule.path, path)).map(({ headers }) => headers));
  }

  static matches(pattern: string, path: string): boolean {
    return pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern;
  }
}
