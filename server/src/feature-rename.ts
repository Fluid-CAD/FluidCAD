// A feature's rename as the rest of the project sees it. Renaming `Boss` on
// its timeline row writes the `.name('…')` chain of its statement, and that
// name is what a drawing references the feature by —
// `<view>.feature('Boss')` — so the rename has to say what the feature was
// known as before: the name written on its statement, or, for a statement
// with none, the numbered label its row was listed under (`Extrude 2`).
// This is the declaring file's share; `DeclarationRefactor` follows the
// name through the drawings that reference it.

import {
  chainRootCallee,
  findEditableCallAt,
  getArgumentsNode,
  getJavaScriptParser,
  LexicalBindings,
  setFeatureName,
  splitLines,
  stringLiteralValue,
  type TSNode,
} from './code-editor/index.ts';
import { findMemberCallInChain } from './code-editor/nodes.ts';
import { enclosingDefinition, type DeclarationRef } from './declaration-usages.ts';
import { FeatureNames } from './feature-names.ts';
import { normalizePath } from './normalize-path.ts';

/** A feature row's Rename, riding `ApplyFeatureEditSpec` as a side-channel. */
export type FeatureRenameSpec = {
  /** 1-based row the statement starts on (serialized sourceLocation.line). */
  sourceLine: number;
  name: string;
};

/** What a feature's rename means outside its statement. */
export type FeatureRenamePlan = {
  /** The name the feature takes, as it is written. */
  name: string;
  /** How the other files of the project name the feature today, or null when they cannot be followed: it has no known name, or keeps the one it has. */
  declaration: DeclarationRef | null;
  /** Why the file refuses the name — another statement holds it — or null when it is free. */
  clash: string | null;
};

export class FeatureRename {
  /**
   * Name the statement on `spec.sourceLine`, as the timeline's Rename does
   * (`/code/set-feature-name`): an empty name keeps the one it has, and a
   * name another statement of the file holds is refused.
   */
  static async apply(code: string, spec: FeatureRenameSpec): Promise<{ newCode: string; error?: string }> {
    const name = FeatureNames.normalize(spec.name);
    if (name === '') {
      return { newCode: code };
    }
    const parser = await getJavaScriptParser();
    const lines = splitLines(code);
    const tree = parser.parse(code);
    if (!findEditableCallAt(tree, lines, spec.sourceLine)) {
      return {
        newCode: code,
        error: `no statement starts on line ${spec.sourceLine} — the scene may be out of date; try again after the next recompute`,
      };
    }
    const clash = FeatureNames.conflict(tree, lines, name, spec.sourceLine);
    if (clash) {
      return { newCode: code, error: FeatureNames.conflictMessage(name, clash) };
    }
    return setFeatureName(code, spec.sourceLine, name);
  }

  /**
   * What renaming the statement on `sourceLine` to `name` means for the
   * files that reference it. `label` is the numbered label the last render
   * listed the row under, for a statement with no name written on it. Null
   * when the line holds no feature to rename this way: no statement, a
   * part (whose rename is its own), or an empty name.
   */
  static async plan(
    code: string,
    filePath: string,
    sourceLine: number,
    name: string | null,
    label: string | null,
  ): Promise<FeatureRenamePlan | null> {
    const wanted = FeatureNames.normalize(name);
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    const lines = splitLines(code);
    const call = findEditableCallAt(tree, lines, sourceLine);
    if (wanted === '' || !call || chainRootCallee(call) === 'part') {
      return null;
    }
    const nameCall = findMemberCallInChain(call, 'name');
    const written = nameCall ? FeatureRename.literalArgument(getArgumentsNode(nameCall)?.namedChildren ?? []) : null;
    // A name the file computes is not known here, and the label is not the row's then.
    const known = nameCall ? written : label;
    const clash = FeatureNames.conflict(tree, lines, wanted, sourceLine);
    return {
      name: wanted,
      declaration: known === null || known === '' || known === wanted ? null : {
        kind: 'feature',
        key: known,
        filePath: normalizePath(filePath),
        variable: null,
        variableExport: null,
        definition: enclosingDefinition(tree, new LexicalBindings(tree), call),
      },
      clash: clash ? FeatureNames.conflictMessage(wanted, clash) : null,
    };
  }

  /** The text of a call's only argument when it is a string literal, else null. */
  private static literalArgument(args: TSNode[]): string | null {
    const given = args.filter((arg) => arg.type !== 'comment');
    return given.length === 1 ? stringLiteralValue(given[0]) : null;
  }
}
