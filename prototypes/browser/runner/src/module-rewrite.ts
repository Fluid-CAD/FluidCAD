import { parse, type AnyNode, type Program } from 'acorn';
import { CallSites } from './call-sites.ts';
import { ModuleSyntaxError } from './errors.ts';
import { ScopeWalker, type Reference } from './scopes.ts';
import { LineIndex, TextEdits, type ColumnMap } from './text-edits.ts';

/** One `import … from` or `export … from` of a module, in source order. */
export type StaticImport = {
  specifier: string;
  /** Imported name → the name the module calls it by, for messages. */
  names: ReadonlyMap<string, string>;
  /** Whether the names of the other module are all exported again (`export * from`). */
  star: boolean;
  line: number;
  column: number;
};

/** A module as the runner evaluates it. */
export type RewrittenModule = {
  /** An expression giving the module's async function; no comment names its file yet. */
  code: string;
  imports: StaticImport[];
  /** The specifiers `import()` names by a plain string. */
  dynamicImports: string[];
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

/**
 * Turns an ES module into an async function's text without moving a line.
 *
 * - The wrapper opens on the source's first line and closes after its last,
 *   so an indirect `eval` of it numbers lines as the file does. (`new
 *   Function` would put header lines of its own in front.)
 * - An import becomes spaces; each use of an imported name becomes a read
 *   of the other module's live namespace, `(0,…)` around it where it is
 *   called, so the callee gets no `this`.
 * - Exports are getters over the module's own variables. They sit in a
 *   hoisted function, so they stand before any import is evaluated: a cycle
 *   reaches hoisted functions, as in a real module.
 * - Columns move only to the right of a rewritten use, on its own line;
 *   {@link RewrittenModule.columns} takes them back.
 */
export class ModuleRewrite {
  private readonly edits: TextEdits;
  private readonly lines: LineIndex;
  private readonly imports: StaticImport[] = [];
  /** Imported local name → the expression that reads it. */
  private readonly bindings = new Map<string, string>();
  private readonly exports: { name: string; read: string }[] = [];
  private readonly handle: string;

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
    return new ModuleRewrite(source, ModuleRewrite.parse(source, path), options).run();
  }

  private static parse(source: string, path: string): Program {
    try {
      return parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
    } catch (error) {
      const { loc, message } = error as { loc?: { line: number; column: number }; message: string };
      if (!loc) {
        throw error;
      }
      throw new ModuleSyntaxError(message.replace(/ \(\d+:\d+\)$/, ''), { path, line: loc.line, column: loc.column + 1 });
    }
  }

  /** A name the source does not contain, always as long, so the wrapper's width never varies. */
  private static freeHandle(source: string): string {
    for (let n = 0; n < 100; n++) {
      const handle = `_$${String(n).padStart(2, '0')}`;
      if (!source.includes(handle)) {
        return handle;
      }
    }
    throw new Error('No free name for the module handle');
  }

  private run(): RewrittenModule {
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
    const facts = ScopeWalker.walk(this.program, new Set(this.bindings.keys()));
    const openings = new Set<number>();
    for (const reference of facts.references) {
      this.reference(reference, openings);
    }
    for (const node of facts.topLevelAwaits) {
      this.edits.insert(node.start + 'await'.length, ` ${this.handle}.outside(`);
      this.edits.insert(node.end, ')');
    }
    for (const node of facts.topLevelForAwaits) {
      const { right } = node as AnyNode & { right: AnyNode };
      // `right` leaves out its own parentheses: wrap from `of` to the loop's `)` instead.
      let close = this.skipTrivia(right.end);
      for (let at = close; this.source[at] === ')'; at = this.skipTrivia(at + 1)) {
        close = at;
      }
      this.edits.insert(this.afterOf(node, right), ` ${this.handle}.iterate(`);
      this.edits.insert(close, ')');
    }
    for (const node of facts.importMetas) {
      this.edits.blank(node.start, node.end, `${this.handle}.meta`);
    }
    const dynamicImports: string[] = [];
    for (const node of facts.dynamicImports) {
      this.edits.replace(node.start, node.start + 'import'.length, `${this.handle}.dynamic`);
      const { source } = node as AnyNode & { source: AnyNode };
      if (source.type === 'Literal' && typeof source.value === 'string') {
        dynamicImports.push(source.value);
      }
    }
    if (this.options.keepFrames) {
      facts.tailCallers.forEach(node => this.keepFrame(node));
      facts.computedFields.forEach(node => this.keepFrame(node));
    }
    for (const list of facts.statementLists) {
      this.closeStatements(list, openings);
    }

    const { code, columns } = this.edits.apply();
    const opening = `(async function(${this.handle}){"use strict";await ${this.handle}.link(${this.handle}e);${this.handle}.enter();`;
    const table = this.exports.map(({ name, read }) => `[${JSON.stringify(name)},()=>${read}]`).join(',');
    return {
      code: `${opening}${code}\nfunction ${this.handle}e(){return[${table}]}\n})`,
      imports: this.imports,
      dynamicImports,
      columns,
      calls: new CallSites(this.source, this.lines, facts.calls),
      firstLineOffset: opening.length,
      handle: this.handle,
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
      ...this.position(node.source.start),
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
        const { async, generator } = declaration as { async: boolean; generator: boolean };
        let at = async ? this.skipTrivia(declaration.start + 'async'.length) : declaration.start;
        at += 'function'.length;
        this.edits.insert(generator ? this.skipTrivia(at) + 1 : at, ` ${own}`);
      }
      return;
    }
    this.exports.push({ name: 'default', read: own });
    this.edits.blank(node.start, keywordEnd, `const ${own}=`);
    if (declaration.type === 'ClassDeclaration') {
      this.edits.insert(node.end, ';');
    }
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

  private position(offset: number): { line: number; column: number } {
    const { line, column } = this.lines.positionOf(offset);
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
