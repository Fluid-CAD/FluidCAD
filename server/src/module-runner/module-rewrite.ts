import { parse, type AnyNode, type Options, type Program } from 'acorn';
import { CallSites } from './call-sites.ts';
import { ModuleSyntaxError } from './errors.ts';
import { ScopeWalker, type Reference } from './scope-walker.ts';
import { LineIndex, TextEdits, type ColumnMap } from './text-edits.ts';

/** What an import names, and where its statement or its `import()` starts, 1-based. */
export type ImportSite = { specifier: string; line: number; column: number };

/** One `import … from` or `export … from` of a module, in source order. */
export type StaticImport = ImportSite & {
  /** Imported name → the name the module calls it by, for messages. */
  names: ReadonlyMap<string, string>;
  /** Whether the names of the other module are all exported again (`export * from`). */
  star: boolean;
};

/** A module as the runner evaluates it. */
export type RewrittenModule = {
  /** An expression giving the module's async function; nothing in it names its file. */
  code: string;
  imports: StaticImport[];
  /** The `import()`s that name their module by a plain string. */
  dynamicImports: ImportSite[];
  columns: ColumnMap;
  calls: CallSites;
  /** How many columns the wrapper puts before the first line of the source. */
  firstLineOffset: number;
  /** The parameter the code reaches the runner through. */
  handle: string;
};

export type RewriteOptions = {
  /** Give every call a frame that says where it is, in an engine that leaves some out (`ModuleLoader.dropsFrames`). */
  keepFrames?: boolean;
};

const PARSED_AS: Options = { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true };

/**
 * Turns an ES module into an async function's text without moving a line.
 *
 * - The wrapper opens on the source's first line and closes after its last,
 *   so an indirect `eval` of it numbers lines as the file does. (`new
 *   Function` would put header lines of its own in front.) It is an arrow
 *   function in a strict function called with nothing: the module's `this`
 *   is undefined, and its `arguments` are not the runner's.
 * - An import becomes spaces; each use of an imported name becomes a read
 *   of the other module's live namespace, `(0,…)` around it where it is
 *   called, so the callee gets no `this`.
 * - Exports are getters over the module's own variables. They sit in a
 *   hoisted function, so they stand before any import is evaluated: a cycle
 *   reaches hoisted functions, as in a real module.
 * - Columns move only to the right of a rewritten use, on its own line;
 *   {@link RewrittenModule.columns} takes them back.
 *
 * The source is not trusted. It reaches the output only as text the parser
 * accepted as a module, so what must hold is that the engine reads that text
 * as the parser did: {@link withoutMagicComments} and
 * {@link splitHtmlComments} see to the places where it would not. Names
 * reach the code around it as identifiers the parser read, or through
 * `JSON.stringify`.
 */
export class ModuleRewrite {
  private readonly edits: TextEdits;
  private readonly lines: LineIndex;
  private readonly imports: StaticImport[] = [];
  /** Imported local name → the expression that reads it. */
  private readonly bindings = new Map<string, string>();
  private readonly exports: { name: string; read: string }[] = [];
  private readonly handle: string;
  /** The `export default` of a value, whose variable is still to be closed ({@link closeDefault}). */
  private openDefault: AnyNode | null = null;
  /** Whether the default export is a function declared without a name. */
  private unnamedDefault = false;

  private constructor(
    private readonly source: string,
    private readonly program: Program,
    private readonly options: RewriteOptions,
  ) {
    this.edits = new TextEdits(source);
    this.lines = new LineIndex(source);
    this.handle = ModuleRewrite.freeHandle(source);
  }

  static of(source: string, path: string, options: RewriteOptions = {}): RewrittenModule {
    const magicComments: number[] = [];
    const program = ModuleRewrite.parse(source, path, magicComments);
    return new ModuleRewrite(ModuleRewrite.withoutMagicComments(source, magicComments), program, options).run();
  }

  /** The program of `source`; the offset of every comment that opens with `#` or `@` is added to `magicComments`. */
  private static parse(source: string, path: string, magicComments: number[]): Program {
    try {
      return parse(source, {
        ...PARSED_AS,
        onComment: (_block, text, start) => {
          if (text.startsWith('#') || text.startsWith('@')) {
            magicComments.push(start);
          }
        },
      });
    } catch (error) {
      const { loc, message } = error as { loc?: { line: number; column: number }; message: string };
      if (!loc) {
        throw error;
      }
      throw new ModuleSyntaxError(message.replace(/ \(\d+:\d+\)$/, ''), { path, line: loc.line, column: loc.column + 1 });
    }
  }

  /**
   * `source` with the `#` or `@` of each comment made a space. A file's own
   * `//# sourceURL=` would put another file's path in its frames, and a
   * `sourceMappingURL` would have Node, or the browser's tools, load what it
   * names.
   */
  private static withoutMagicComments(source: string, comments: readonly number[]): string {
    let text = '';
    let done = 0;
    for (const start of comments) {
      const mark = start + '//'.length;
      text += `${source.slice(done, mark)} `;
      done = mark + 1;
    }
    return text + source.slice(done);
  }

  /**
   * A name the source does not contain, as it stands or in `\u` escapes,
   * always as long, so the wrapper's width never varies.
   */
  private static freeHandle(source: string): string {
    const unescaped = source.replace(/\\u(?:\{([\da-f]+)\}|([\da-f]{4}))/gi, (escape, braced?: string, four?: string) => {
      const point = parseInt(braced ?? four!, 16);
      return point < 0x80 ? String.fromCharCode(point) : escape;
    });
    for (let n = 0; n < 36 ** 3; n++) {
      const handle = `_$${n.toString(36).padStart(3, '0')}`;
      if (!source.includes(handle) && !unescaped.includes(handle)) {
        return handle;
      }
    }
    throw new Error('No free name for the module handle');
  }

  private run(): RewrittenModule {
    const { handle } = this;
    if (this.source.startsWith('#!')) {
      this.edits.blank(0, /[\n\r\u2028\u2029]|$/.exec(this.source)!.index);
    }
    // Imports first: an export of an imported name reads through its binding.
    for (const node of this.program.body) {
      this.importStatement(node);
    }
    let importIndex = 0;
    for (const node of this.program.body) {
      if ('source' in node && node.source) {
        this.reExportStatement(node, importIndex++);
      } else {
        this.exportStatement(node);
      }
    }
    this.splitHtmlComments();
    const facts = ScopeWalker.walk(this.program, new Set(this.bindings.keys()));
    const openings = new Set<number>();
    for (const reference of facts.references) {
      this.reference(reference, openings);
    }
    for (const node of facts.topLevelAwaits) {
      this.edits.insert(node.start + 'await'.length, ` ${handle}.outside(`);
      this.edits.insert(node.end, ')');
    }
    for (const node of facts.topLevelForAwaits) {
      const { right } = node as AnyNode & { right: AnyNode };
      // `right` leaves out its own parentheses: wrap from `of` to the loop's `)` instead.
      let close = this.skipTrivia(right.end);
      for (let at = close; this.source[at] === ')'; at = this.skipTrivia(at + 1)) {
        close = at;
      }
      this.edits.insert(this.afterOf(node, right), ` ${handle}.iterate(`);
      this.edits.insert(close, ')');
    }
    for (const node of facts.importMetas) {
      this.edits.blank(node.start, node.end, `${handle}.meta`);
    }
    const dynamicImports: ImportSite[] = [];
    for (const node of facts.dynamicImports) {
      this.edits.replace(node.start, node.start + 'import'.length, `${handle}.dynamic`);
      const { source } = node as AnyNode & { source: AnyNode };
      if (source.type === 'Literal' && typeof source.value === 'string') {
        dynamicImports.push({ specifier: source.value, ...this.placeOf(node) });
      }
    }
    if (this.options.keepFrames) {
      facts.tailCallers.forEach((node) => this.keepFrame(node));
      facts.computedFields.forEach((node) => this.keepFrame(node));
    }
    // After every edit that ends where a statement does.
    this.closeDefault();
    for (const list of facts.statementLists) {
      this.closeStatements(list, openings);
    }

    const { code, columns } = this.edits.apply();
    const link = `${handle}.link(${handle}e${this.unnamedDefault ? `,${handle}d` : ''})`;
    const opening = `(function(){"use strict";return async ${handle}=>{await ${link};${handle}.enter();`;
    const table = this.exports.map(({ name, read }) => `[${JSON.stringify(name)},()=>${read}]`).join(',');
    return {
      code: `${opening}${code}\nfunction ${handle}e(){return[${table}]}\n}})()`,
      imports: this.imports,
      dynamicImports,
      columns,
      calls: new CallSites(this.source, this.lines, facts.calls),
      firstLineOffset: opening.length,
      handle,
    };
  }

  /** Takes an import or a re-export out of the code and notes what it brings in. */
  private importStatement(node: Program['body'][number]): void {
    if (!('source' in node) || !node.source) {
      return;
    }
    const namespace = `${this.handle}.from[${this.imports.length}]`;
    const names = new Map<string, string>();
    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers) {
        const local = specifier.local.name;
        if (specifier.type === 'ImportNamespaceSpecifier') {
          this.bindings.set(local, namespace);
          continue;
        }
        const imported = specifier.type === 'ImportDefaultSpecifier' ? 'default' : ModuleRewrite.nameOf(specifier.imported);
        names.set(imported, local);
        this.bindings.set(local, namespace + ModuleRewrite.member(imported));
      }
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const specifier of node.specifiers) {
        const imported = ModuleRewrite.nameOf(specifier.local);
        names.set(imported, imported);
      }
    }
    this.imports.push({
      specifier: node.source.value as string,
      names,
      star: node.type === 'ExportAllDeclaration' && !node.exported,
      ...this.placeOf(node),
    });
    this.edits.blank(node.start, node.end, ';');
  }

  private reExportStatement(node: Program['body'][number], index: number): void {
    const namespace = `${this.handle}.from[${index}]`;
    if (node.type === 'ExportAllDeclaration' && node.exported) {
      this.exports.push({ name: ModuleRewrite.nameOf(node.exported), read: namespace });
    } else if (node.type === 'ExportNamedDeclaration') {
      for (const { local, exported } of node.specifiers) {
        this.exports.push({
          name: ModuleRewrite.nameOf(exported),
          read: namespace + ModuleRewrite.member(ModuleRewrite.nameOf(local)),
        });
      }
    }
  }

  private exportStatement(node: Program['body'][number]): void {
    if (node.type === 'ExportDefaultDeclaration') {
      this.exportDefault(node);
      return;
    }
    if (node.type !== 'ExportNamedDeclaration') {
      return;
    }
    const { declaration } = node;
    if (!declaration) {
      for (const { local, exported } of node.specifiers) {
        const name = ModuleRewrite.nameOf(local);
        this.exports.push({ name: ModuleRewrite.nameOf(exported), read: this.bindings.get(name) ?? name });
      }
      this.edits.blank(node.start, node.end, ';');
      return;
    }
    const names = declaration.type === 'VariableDeclaration'
      ? declaration.declarations.flatMap(({ id }) => ScopeWalker.namesOf(id))
      : [declaration.id.name];
    for (const name of names) {
      this.exports.push({ name, read: name });
    }
    this.edits.blank(node.start, declaration.start);
  }

  private exportDefault(node: AnyNode & { declaration: AnyNode }): void {
    const { declaration } = node;
    const keywordEnd = this.skipTrivia(node.start + 'export'.length) + 'default'.length;
    const own = `${this.handle}d`;
    if (declaration.type === 'FunctionDeclaration' || (declaration.type === 'ClassDeclaration' && declaration.id)) {
      const named = declaration as { id: { name: string } | null };
      this.exports.push({ name: 'default', read: named.id?.name ?? own });
      this.edits.blank(node.start, keywordEnd);
      if (!named.id) {
        // Kept a declaration, so that it is hoisted as the module's own is.
        this.unnamedDefault = true;
        const { async, generator } = declaration as { async: boolean; generator: boolean };
        let at = async ? this.skipTrivia(declaration.start + 'async'.length) : declaration.start;
        at += 'function'.length;
        this.edits.insert(generator ? this.skipTrivia(at) + 1 : at, ` ${own}`);
      }
      return;
    }
    this.exports.push({ name: 'default', read: own });
    // The value of a property named `default`: a function or class without a name is called that.
    this.edits.blank(node.start, keywordEnd, `const ${own}={default:`);
    this.openDefault = node;
  }

  private closeDefault(): void {
    if (this.openDefault) {
      const { end } = this.openDefault;
      this.edits.insert(this.source[end - 1] === ';' ? end - 1 : end, '}.default;');
    }
  }

  /**
   * `a<!--b` is a comparison in a module, and opens a comment in a script,
   * which is what `eval` runs: a space keeps it a comparison. Only the
   * parser's tokens tell the operator from the same characters in a string,
   * so a file that has them is read again for those. (`-->` closes such a
   * comment at the start of a line only, where no module can have it.)
   */
  private splitHtmlComments(): void {
    if (!this.source.includes('<!--')) {
      return;
    }
    parse(this.source, {
      ...PARSED_AS,
      onToken: ({ start, end }) => {
        if (end === start + 1 && this.source.startsWith('<!--', start)) {
          this.edits.insert(end, ' ');
        }
      },
    });
  }

  private reference({ node, parent }: Reference, openings: Set<number>): void {
    const binding = this.bindings.get(node.name)!;
    if (this.isShorthand(node, parent)) {
      this.edits.insert(node.end, `:${binding}`);
      return;
    }
    const called = (parent.type === 'CallExpression' && parent.callee === node)
      || (parent.type === 'TaggedTemplateExpression' && parent.tag === node);
    if (called) {
      openings.add(node.start);
    }
    this.edits.replace(node.start, node.end, called ? `(0,${binding})` : binding);
  }

  /** `{ a }` and, in a destructuring assignment, `{ a = 1 }`. */
  private isShorthand(node: AnyNode, parent: AnyNode): boolean {
    if (parent.type === 'Property') {
      return parent.shorthand && parent.value === node;
    }
    return parent.type === 'AssignmentPattern' && parent.left === node && this.shorthandDefaults().has(parent);
  }

  private shorthandDefaultsFound: Set<AnyNode> | null = null;

  /** Every `a = 1` of a shorthand property, found once and only when a module assigns to a name it imports that way. */
  private shorthandDefaults(): Set<AnyNode> {
    if (!this.shorthandDefaultsFound) {
      const found = new Set<AnyNode>();
      const visit = (value: unknown) => {
        if (!value || typeof value !== 'object') {
          return;
        }
        const node = value as AnyNode;
        if (node.type === 'Property' && node.shorthand && node.value.type === 'AssignmentPattern') {
          found.add(node.value);
        }
        Object.values(value).forEach(visit);
      };
      visit(this.program.body);
      this.shorthandDefaultsFound = found;
    }
    return this.shorthandDefaultsFound;
  }

  /**
   * Passes what a function returns through the runner: a call among a call's
   * arguments is not a tail call. A field's value is computed in an arrow
   * function, which has a frame where the field itself has none.
   */
  private keepFrame(node: AnyNode): void {
    const result = (node.type === 'ReturnStatement' ? node.argument : 'body' in node ? node.body : (node as { value?: AnyNode }).value) as AnyNode;
    const end = this.source[node.end - 1] === ';' ? node.end - 1 : node.end;
    // A comma would otherwise divide arguments.
    const [open, close] = result.type === 'SequenceExpression' ? ['((', '))'] : ['(', ')'];
    const isField = node.type === 'PropertyDefinition';
    this.edits.insert(this.resultStart(node), ` ${isField ? '(() => ' : ''}${this.handle}.keep${open}`);
    this.edits.insert(end, `${close}${isField ? ')()' : ''}`);
  }

  /** The offset after a function's `return` or `=>` or a class field's `=`. */
  private resultStart(node: AnyNode): number {
    if (node.type === 'ReturnStatement') {
      return node.start + 'return'.length;
    }
    const { params, key } = node as AnyNode & { params?: AnyNode[]; key?: AnyNode };
    const toResult = /(?:\s|[(),\]]|async|\/\/[^\n\r\u2028\u2029]*|\/\*[^]*?\*\/)*=>?/y;
    toResult.lastIndex = key?.end ?? params?.at(-1)?.end ?? node.start;
    toResult.exec(this.source);
    return toResult.lastIndex;
  }

  /**
   * A statement that now opens with `(0,…)` would be read as a call of the
   * one before it when that one leaves out its semicolon.
   */
  private closeStatements(list: AnyNode[], openings: ReadonlySet<number>): void {
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1];
      if (openings.has(list[i].start) && this.source[previous.end - 1] !== ';' && !this.isBlanked(previous)) {
        this.edits.insert(previous.end, ';');
      }
    }
  }

  /** A statement {@link TextEdits.blank} replaced whole, a semicolon in its place. */
  private isBlanked(node: AnyNode): boolean {
    return node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration'
      || (node.type === 'ExportNamedDeclaration' && !node.declaration);
  }

  private placeOf(node: AnyNode): { line: number; column: number } {
    const { line, column } = this.lines.positionOf(node.start);
    return { line, column: column + 1 };
  }

  /** The offset after the `of` of a `for await`, whose iterable starts at or before `right`. */
  private afterOf(loop: AnyNode, right: AnyNode): number {
    let at = (loop as unknown as { left: AnyNode }).left.end;
    at = this.skipTrivia(at);
    // A parenthesised target leaves its `)` in front of `of`.
    while (this.source[at] === ')') {
      at = this.skipTrivia(at + 1);
    }
    return Math.min(at + 'of'.length, right.start);
  }

  /** The offset of the next token at or after `offset`: past spaces and comments. */
  private skipTrivia(offset: number): number {
    const trivia = /(?:\s|\/\/[^\n\r\u2028\u2029]*|\/\*[^]*?\*\/)*/y;
    trivia.lastIndex = offset;
    trivia.exec(this.source);
    return trivia.lastIndex;
  }

  private static nameOf(node: AnyNode): string {
    return node.type === 'Identifier' ? node.name : (node as { value: string }).value;
  }

  private static member(name: string): string {
    return /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
  }
}
