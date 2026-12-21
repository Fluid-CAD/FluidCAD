// The connectors a mate dialog made, once no mate reads them.
//
// A side picked on the model where no connector stood got one from the
// dialog, marked `.implicit()`: a statement in the part's own body for a
// part of the project, a `connector(definition, 'name', () => …)`
// declaration in the assembly file for a part the project cannot edit. Such
// a connector exists for its mates. When the last statement reading it goes
// — the mate deleted, or the instance it mated — it goes too, so the part
// keeps only the connectors someone meant it to have.
//
// A connector is read by name, off the part that carries it:
// `<instance>.connectors.<name>`, in any assembly that inserts the part.
// `DeclaredImplicitConnectors` answers for a declaration, whose readers are
// all in its own file; `PartImplicitConnectors` for a part-body statement,
// which any script of the project may read (`ConnectorReads`).

import {
  LexicalBindings,
  getJavaScriptParser,
  spliceCode,
  splitLines,
  stringLiteralValue,
  walkTree,
  type TSNode,
  type TSTree,
} from './code-editor/index.ts';
import { baseCallName, chainBaseCall, enclosingStatement, findChainAt } from './assembly-chain-tools.ts';
import { enclosingDefinition } from './declaration-usages.ts';
import { ConnectorReads, type ConnectorOwner } from './hole-connectors.ts';
import { normalizePath } from './normalize-path.ts';
import type { ProjectScripts } from './project-scripts.ts';
import type { ApplyFeatureEditSpec } from './apply-feature-edit/index.ts';

/** Whether a call chain ends up marked `.implicit()` — the member may sit anywhere after the base call. */
function chainIsImplicit(tail: TSNode, base: TSNode): boolean {
  let cur: TSNode | null = tail;
  while (cur && cur.startIndex === base.startIndex && cur.endIndex > base.endIndex) {
    const fn = cur.childForFieldName('function');
    if (fn?.type !== 'member_expression') {
      return false;
    }
    if (fn.childForFieldName('property')?.text === 'implicit') {
      return true;
    }
    cur = fn.childForFieldName('object');
  }
  return false;
}

function callArguments(call: TSNode): TSNode[] {
  return call.childForFieldName('arguments')?.namedChildren.filter(c => c.type !== 'comment') ?? [];
}

/** Remove whole rows `[startRow, endRow]` of `code`, line break included. */
function removeRows(code: string, statement: TSNode): string {
  const lines = splitLines(code);
  let start = 0;
  for (let row = 0; row < statement.startPosition.row; row++) {
    start += lines[row].length + 1;
  }
  let end = start;
  for (let row = statement.startPosition.row; row <= statement.endPosition.row; row++) {
    end += lines[row].length + 1;
  }
  return spliceCode(code, start, Math.min(end, code.length), '');
}

/**
 * Declarations an assembly file holds for parts it cannot edit —
 * `connector(bearing, 'c1', () => …).implicit();` — and whether anything in
 * the file still reads one.
 */
export class DeclaredImplicitConnectors {
  /**
   * `code` without the implicit declarations nothing reads any more. A read
   * is `<holder>.connectors.<name>` whose holder is, or may be, an instance
   * of the declaration's definition: only a holder bound to an `insert()` of
   * another name is known not to be. Statements bound to a variable are
   * left alone — the binding is someone's to use.
   */
  static async sweep(code: string): Promise<string> {
    if (!code.includes('.implicit(')) {
      return code;
    }
    const parser = await getJavaScriptParser();
    let working = code;
    for (;;) {
      const tree = parser.parse(working);
      const unread = DeclaredImplicitConnectors.declarations(tree)
        .filter(declared => !DeclaredImplicitConnectors.isRead(tree, declared))
        .pop();
      if (!unread) {
        return working;
      }
      const next = removeRows(working, unread.statement);
      if (next === working) {
        return working;
      }
      working = next;
    }
  }

  /** Every bare `connector(<definition>, '<name>', …)…implicit()` statement at the file's top level. */
  private static declarations(tree: TSTree): { statement: TSNode; definition: string; name: string }[] {
    const out: { statement: TSNode; definition: string; name: string }[] = [];
    for (const statement of tree.rootNode.namedChildren) {
      if (statement.type !== 'expression_statement') {
        continue;
      }
      const tail = statement.namedChild(0);
      if (!tail || tail.type !== 'call_expression') {
        continue;
      }
      const base = chainBaseCall(tail);
      if (baseCallName(base) !== 'connector' || !chainIsImplicit(tail, base)) {
        continue;
      }
      const args = callArguments(base);
      const name = args.length === 3 ? stringLiteralValue(args[1]) : null;
      if (name === null || args[0].type === 'string') {
        continue;
      }
      out.push({ statement, definition: args[0].text, name });
    }
    return out;
  }

  private static isRead(tree: TSTree, declared: { definition: string; name: string }): boolean {
    for (const node of walkTree(tree.rootNode)) {
      if (node.type !== 'member_expression' || node.childForFieldName('property')?.text !== 'connectors') {
        continue;
      }
      const parent = node.parent;
      if (parent?.type === 'member_expression' && parent.childForFieldName('object')?.startIndex === node.startIndex
        && parent.childForFieldName('property')?.text !== declared.name) {
        continue; // another connector of the holder
      }
      if (parent?.type === 'subscript_expression') {
        const index = parent.childForFieldName('index');
        const key = index ? stringLiteralValue(index) : null;
        if (key !== null && key !== declared.name) {
          continue;
        }
      }
      const holder = node.childForFieldName('object');
      if (holder && DeclaredImplicitConnectors.mayBeInstanceOf(tree, holder, declared.definition)) {
        return true;
      }
    }
    return false;
  }

  /** Whether `holder` is, or may be, an instance of `definition` — no, only for a name bound to an insert() of another. */
  private static mayBeInstanceOf(tree: TSTree, holder: TSNode, definition: string): boolean {
    if (holder.type !== 'identifier') {
      return true; // a `.parts` chain, a replica, a call's result: untraced
    }
    const inserted = DeclaredImplicitConnectors.insertedDefinition(tree, holder.text);
    return inserted === null || inserted === definition;
  }

  /** The definition a `const <name> = insert(<definition>, …)…` binds an instance of, or null when the name is anything else. */
  private static insertedDefinition(tree: TSTree, name: string): string | null {
    let found: string | null = null;
    let declarations = 0;
    for (const node of walkTree(tree.rootNode)) {
      if (node.type !== 'variable_declarator' || node.childForFieldName('name')?.text !== name) {
        continue;
      }
      declarations++;
      const value = node.childForFieldName('value');
      if (!value || value.type !== 'call_expression') {
        return null;
      }
      const base = chainBaseCall(value);
      const first = callArguments(base)[0];
      if (baseCallName(base) !== 'insert' || !first) {
        return null;
      }
      found = first.text;
    }
    // A name declared twice (two scopes) cannot be told apart here.
    return declarations === 1 ? found : null;
  }
}

/** A part-body implicit connector as the engine located it: its name and where its statement stands. */
export type ImplicitConnectorSite = { name: string; filePath: string; line: number };

/** What sends one file's edit and reports how it went — the edit dispatcher. */
type EditSender = {
  send(spec: ApplyFeatureEditSpec): Promise<{ error?: string }>;
  isReadOnly(file: string | null | undefined): boolean;
};

/**
 * Implicit connectors written into parts' own files, across the project:
 * after a removal in an assembly, the ones nothing reads any more are
 * deleted from their parts.
 */
export class PartImplicitConnectors {
  constructor(
    private readonly scripts: ProjectScripts,
    private readonly sender: EditSender,
  ) {}

  /**
   * Delete each of `sites` that no script reads, `currentFile` taken as
   * `after` — its text once the removal that prompted this has run, which
   * the editor may not hold yet. Sites in `currentFile` itself are left
   * (the file is mid-edit), and so is a site that is no longer the implicit
   * connector it was, or whose file is read-only. Returns the connectors
   * removed, as `name in file`.
   */
  async sweep(sites: readonly ImplicitConnectorSite[], currentFile: string, after: string): Promise<string[]> {
    const current = normalizePath(currentFile);
    const removed: string[] = [];
    // Last first within a file: a removal never moves a statement above it.
    const ordered = [...sites]
      .filter(site => normalizePath(site.filePath) !== current && !this.sender.isReadOnly(site.filePath))
      .sort((a, b) => a.filePath === b.filePath ? b.line - a.line : a.filePath.localeCompare(b.filePath));
    const parser = await getJavaScriptParser();
    for (const site of ordered) {
      const code = await this.scripts.read(site.filePath);
      if (code === null) {
        continue;
      }
      const tree = parser.parse(code);
      const found = PartImplicitConnectors.statementAt(tree, site);
      if (!found) {
        continue;
      }
      const owner: ConnectorOwner = {
        name: site.name,
        definition: enclosingDefinition(tree, new LexicalBindings(tree), found.base),
      };
      if (ConnectorReads.inDeclaringFile(tree, owner).sites().length > 0) {
        continue;
      }
      let read = false;
      for (const other of await this.scripts.others(site.filePath)) {
        const text = normalizePath(other.filePath) === current ? after : other.code;
        if (!text.includes('connectors')) {
          continue;
        }
        if (ConnectorReads.inOtherFile(parser.parse(text), other.filePath, site.filePath, owner).sites().length > 0) {
          read = true;
          break;
        }
      }
      if (read) {
        continue;
      }
      const sent = await this.sender.send({
        feature: 'sketch',
        filePath: site.filePath,
        producers: [],
        parts: [],
        imports: [],
        removeFeature: {
          statement: { line: found.statement.startPosition.row + 1, expectedText: found.statement.text },
        },
      });
      if (!sent.error) {
        removed.push(`${site.name} in ${site.filePath}`);
      }
    }
    return removed;
  }

  /** The bare `connector('<name>', …)…implicit()` statement starting on the site's line, or null. */
  private static statementAt(tree: TSTree, site: ImplicitConnectorSite): { statement: TSNode; base: TSNode } | null {
    const tail = findChainAt(tree, site.line);
    const base = tail ? chainBaseCall(tail) : null;
    if (!tail || !base || baseCallName(base) !== 'connector' || !chainIsImplicit(tail, base)) {
      return null;
    }
    const args = callArguments(base);
    if (args.length < 2 || stringLiteralValue(args[0]) !== site.name) {
      return null;
    }
    const statement = enclosingStatement(tail);
    // A connector bound to a variable is read through it: not ours to remove.
    if (!statement || statement.type !== 'expression_statement') {
      return null;
    }
    return { statement, base };
  }
}
