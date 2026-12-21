// A connector an assembly declares on a part it cannot edit:
// `connector(<definition>, '<name>', () => <source>).implicit();`

import { ensureSymbolImport, getJavaScriptParser, walkTree, type TSNode } from '../../code-editor/index.ts';
import {
  baseCallName,
  chainBaseCall,
  CONNECTOR_NAME,
  findChainAt,
  insertStatementBefore,
} from '../../assembly-chain-tools.ts';
import { IMPLICIT_CONNECTOR_CHAIN } from '../features/connector.ts';
import { importsForRawArgs, moduleForImport } from '../render/selectors.ts';
import type { ApplyFeatureEditResult } from '../spec.ts';

/**
 * The mate dialog's write for a picked face or edge of a part whose file is
 * not the project's to edit — an installed package's part, a generated part.
 * The connector is declared in the ASSEMBLY file, on the definition the
 * picked instance was inserted from:
 *
 *     connector(bearing, 'c1', () => select(face().cylinder()).center()).implicit();
 *     const b1 = insert(bearing);
 *
 * The statement lands at the file's top level, directly before the first
 * statement that inserts that definition: the engine takes a declaration
 * only before the part's first `insert()`, and only at the root.
 */
export type DeclaredConnectorEditSpec = {
  /** 1-based row the picked instance's `insert()` chain starts on. */
  insertLine: number;
  /** The identifier the connector registers under on the part. */
  name: string;
  /**
   * The source expression the callback returns, anchor suffix included:
   * `select(face().planar().onPlane('xy', 10)).center()`. It names nothing
   * of the part's file — no variable of it is in scope here.
   */
  source: string;
};

/** How a definition is spelled as `insert()`'s first argument for a declaration to name it. */
const DEFINITION_REFERENCE = /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;

export async function applyDeclaredConnectorEdit(
  code: string,
  spec: DeclaredConnectorEditSpec,
): Promise<ApplyFeatureEditResult> {
  if (!CONNECTOR_NAME.test(spec.name)) {
    return { newCode: code, error: `"${spec.name}" is not a valid connector name` };
  }
  const source = typeof spec.source === 'string' ? spec.source.trim() : '';
  if (source.length === 0 || source.includes('{{') || source.includes('\n')) {
    return { newCode: code, error: 'the connector source is not an expression this file can hold' };
  }
  const parser = await getJavaScriptParser();
  const tree = parser.parse(code);
  const tail = findChainAt(tree, spec.insertLine);
  const base = tail ? chainBaseCall(tail) : null;
  if (!base || baseCallName(base) !== 'insert') {
    return {
      newCode: code,
      error: `no insert() statement found on line ${spec.insertLine} — the source may have shifted; re-render and try again`,
    };
  }
  const definition = firstArgument(base);
  if (!definition || !DEFINITION_REFERENCE.test(definition.text)) {
    return {
      newCode: code,
      error: 'the part is not inserted by name (insert(<definition>, …)) — bind the definition to a name, then pick again',
    };
  }

  // The first statement of the file that inserts this definition, wherever
  // it is nested: the declaration goes before the top-level statement
  // holding it, so it runs at the root and ahead of every insert.
  let first: TSNode | null = null;
  for (const node of walkTree(tree.rootNode)) {
    if (node.type !== 'call_expression' || baseCallName(node) !== 'insert') {
      continue;
    }
    if (firstArgument(node)?.text !== definition.text) {
      continue;
    }
    if (!first || node.startIndex < first.startIndex) {
      first = node;
    }
  }
  const anchor = topLevelStatementOf(first ?? base);
  if (!anchor) {
    return { newCode: code, error: 'could not find where the part is first inserted in this file' };
  }

  const statement = `connector(${definition.text}, '${spec.name}', () => ${source})${IMPLICIT_CONNECTOR_CHAIN};`;
  let result = insertStatementBefore(code, anchor, statement);
  for (const symbol of ['connector', ...importsForRawArgs(source)]) {
    result = await ensureSymbolImport(result, symbol, moduleForImport(symbol));
  }
  return { newCode: result };
}

function firstArgument(call: TSNode): TSNode | null {
  return call.childForFieldName('arguments')?.namedChildren[0] ?? null;
}

/** The statement directly under the program root that holds `node`. */
function topLevelStatementOf(node: TSNode): TSNode | null {
  let cur: TSNode | null = node;
  while (cur && cur.parent && cur.parent.type !== 'program') {
    cur = cur.parent;
  }
  return cur && cur.parent ? cur : null;
}
