// A project of script files held in memory, evaluated the way a host
// evaluates one: the entry file afresh on every render, a file it imports
// once and again only after it — or a file it imports in turn — was edited,
// which is what a module graph with invalidation does. Each file runs under
// its own path as `sourceURL`, so `captureSourceLocation` names real files,
// and its `fluidcad/*` imports resolve to this very engine
// (`engineNamespace`), as a compiled model's do in the browser.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { engineNamespace } from "../../browser/linking.js";

type Loaded = { exports: Record<string, unknown>; imports: string[]; version: number };

export class ScriptProject {
  private readonly files = new Map<string, { source: string; version: number }>();
  private readonly loaded = new Map<string, Loaded>();
  /** How many times each file was evaluated. */
  readonly evaluations = new Map<string, number>();

  /** `root` is the folder the files are named under — every path of the project starts with it. */
  constructor(readonly root: string = "/ws") {}

  /** A project of every script in a folder on disk, each under its own file name. */
  static fromDirectory(directory: string, root?: string): ScriptProject {
    const project = new ScriptProject(root);
    for (const name of readdirSync(directory)) {
      if (name.endsWith(".js")) {
        project.write(name, readFileSync(path.join(directory, name), "utf8"));
      }
    }
    return project;
  }

  path(name: string): string {
    return `${this.root}/${name}`;
  }

  /** Create or replace a file; the next render evaluates it, and every file that imports it, again. */
  write(name: string, source: string): this {
    const file = this.path(name);
    const version = (this.files.get(file)?.version ?? 0) + 1;
    this.files.set(file, { source, version });
    return this;
  }

  read(name: string): string {
    const file = this.files.get(this.path(name));
    if (!file) {
      throw new Error(`No file ${name} in the project`);
    }
    return file.source;
  }

  /** Replace the first `find` of a file by `replacement`; throws when it is not there. */
  edit(name: string, find: string, replacement: string): this {
    const source = this.read(name);
    if (!source.includes(find)) {
      throw new Error(`${name} does not contain ${JSON.stringify(find)}`);
    }
    return this.write(name, source.replace(find, replacement));
  }

  /** The module evaluator of one entry file, for `BrowserEngineHost.setModuleEvaluator`. */
  evaluator(entry: string): () => Promise<Record<string, unknown>> {
    return async () => this.evaluate(this.path(entry), true);
  }

  /** The source of every file, by its name under the root — what `BrowserEngineHost.setProject` takes. */
  sources(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [file, { source }] of this.files) {
      out[file.slice(this.root.length + 1)] = source;
    }
    return out;
  }

  private evaluate(file: string, fresh: boolean): Record<string, unknown> {
    const entry = this.files.get(file);
    if (!entry) {
      throw new Error(`Cannot find module ${file}`);
    }
    const loaded = this.loaded.get(file);
    if (!fresh && loaded && !this.stale(file, new Set())) {
      return loaded.exports;
    }
    const exports: Record<string, unknown> = {};
    const imports: string[] = [];
    const load = (specifier: string): Record<string, unknown> => {
      const engine = engineNamespace(specifier);
      if (engine) {
        return engine as Record<string, unknown>;
      }
      if (!specifier.startsWith(".")) {
        throw new Error(`Cannot resolve ${specifier} from ${file}`);
      }
      const target = path.posix.join(path.posix.dirname(file), specifier);
      imports.push(target);
      return this.evaluate(target, false);
    };
    this.evaluations.set(file, (this.evaluations.get(file) ?? 0) + 1);
    new Function("__import", "__exports", `"use strict";${ScriptProject.transform(entry.source)}\n//# sourceURL=${file}`)(load, exports);
    this.loaded.set(file, { exports, imports, version: entry.version });
    return exports;
  }

  /** Whether the file, or one it imports, was edited since it was evaluated. */
  private stale(file: string, seen: Set<string>): boolean {
    if (seen.has(file)) {
      return false;
    }
    seen.add(file);
    const loaded = this.loaded.get(file);
    if (!loaded || loaded.version !== this.files.get(file)?.version) {
      return true;
    }
    return loaded.imports.some((imported) => this.stale(imported, seen));
  }

  /**
   * The module as a function body: named imports read from `__import`, and
   * `export const` writes to `__exports`. Line breaks are kept, so a
   * statement's line is its line in the file.
   */
  private static transform(source: string): string {
    return source
      .replace(/^import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2\s*;?/gm, (_all, names: string, _quote, specifier: string) =>
        `const {${names.replace(/\s+as\s+/g, ": ")}} = __import(${JSON.stringify(specifier)});`)
      .replace(/^export\s+const\s+([A-Za-z_$][\w$]*)\s*=/gm, (_all, name: string) => `const ${name} = __exports.${name} =`);
  }
}
