// The tree-sitter JavaScript parser: node/tree types and the lazily loaded parser instance.

import { serverPlatform } from '../platform/index.ts';

export type TSNode = {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  startIndex: number;
  endIndex: number;
  parent: TSNode | null;
  previousNamedSibling: TSNode | null;
  namedChildren: TSNode[];
  namedChild(i: number): TSNode | null;
  childForFieldName(name: string): TSNode | null;
  descendantForPosition(pos: { row: number; column: number }): TSNode | null;
  /** Whether the grammar had to recover from a syntax error anywhere under the node. */
  hasError: boolean;
};

export type TSTree = { rootNode: TSNode };

type TSParser = {
  setLanguage(lang: any): void;
  parse(code: string): TSTree;
};

async function loadTreeSitter() {
  const mod = await import('web-tree-sitter');
  // v0.24.x: default export IS the Parser class with .init() and .Language.
  return mod.default as any as {
    init(): Promise<void>;
    new(): TSParser;
    Language: { load(location: string): Promise<any> };
  };
}

let parser: TSParser | null = null;

/**
 * Public alias for `getParser()` so other modules in this package (e.g.
 * `lint-fluid-js.ts`) can reuse the same wasm-backed parser instance instead
 * of loading the JavaScript grammar twice.
 */
export async function getJavaScriptParser(): Promise<TSParser> {
  return getParser();
}

/**
 * The parser {@link getJavaScriptParser} has loaded, or null before its
 * first load — for a synchronous check in a flow that has parsed already
 * (every statement edit parses the file before it writes a value).
 */
export function loadedJavaScriptParser(): TSParser | null {
  return parser;
}

export async function getParser(): Promise<TSParser> {
  if (parser) {
    return parser;
  }
  const TreeSitter = await loadTreeSitter();
  await TreeSitter.init();
  const fresh = new TreeSitter();
  const lang = await TreeSitter.Language.load(serverPlatform.grammarLocation);
  fresh.setLanguage(lang);
  // Cache only after the language is attached: a parser cached mid-init would
  // make every later parse() throw an opaque "Parsing failed" instead of the
  // load error that actually broke it.
  parser = fresh;
  return parser;
}
