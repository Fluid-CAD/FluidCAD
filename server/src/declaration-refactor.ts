// The cross-file half of a rename or delete — of a parameter or property
// from the parameters panel, of an instance from the parts panel, of a part
// or a feature from its timeline row: which project files read a
// declaration besides the one that declares it, what the edit does to each,
// and sending those edits through the editor host before the declaring
// file's own.

import type { RouteResponse } from './http/router.ts';
import type { FeatureEditDispatcher } from './edit-dispatch.ts';
import type { ApplyFeatureEditSpec } from './apply-feature-edit/index.ts';
import { ProjectScripts, type ScriptServer } from './project-scripts.ts';
import { isParamsFile } from './file-kind.ts';
import { isScriptPath } from './file-unit.ts';
import {
  appendFileReport,
  blockedReason,
  DeclarationUsages,
  fileReport,
  summarizeUnresolved,
  type DeclarationRef,
  type DeclarationReport,
  type UsageEditSpec,
  type UsageFileSummary,
  type UsageSite,
} from './declaration-usages.ts';

/** The slice of the server this reads: the rendered file, its text, and the host's other buffers. */
export type RefactorServer = ScriptServer;

/** One file that reads the declaration, with its reads. */
export type ConsumerFile = { filePath: string; usages: DeclarationUsages; sites: UsageSite[] };

/** An `ApplyFeatureEditSpec` that carries only a `usageEdit` to `filePath`. */
function usageSpec(filePath: string, usageEdit: UsageEditSpec): ApplyFeatureEditSpec {
  return { feature: 'sketch', filePath, producers: [], parts: [], imports: [], usageEdit };
}

export class DeclarationRefactor {
  private readonly scripts: ProjectScripts;

  constructor(
    server: RefactorServer,
    projectPath: string,
    private readonly dispatcher: FeatureEditDispatcher,
  ) {
    this.scripts = new ProjectScripts(server, projectPath);
  }

  /** A model file's text as the editor holds it — see {@link ProjectScripts.read}. */
  readFile(filePath: string): Promise<string | null> {
    return this.scripts.read(filePath);
  }

  /**
   * Every project script other than the declaring file that reads the
   * declaration — the model files, and for a global parameter the other
   * `*.params.js` files, whose derived exports may read it. A file can only
   * reach another through an import naming it, so files that never mention
   * the declaring file's name are not even parsed.
   */
  async consumers(declaration: DeclarationRef): Promise<ConsumerFile[]> {
    return (await this.readers(declaration)).filter((reader) => reader.sites.length > 0);
  }

  /** Every project script that names the declaring file, parsed, with the reads it makes of the declaration — none included. */
  private async readers(declaration: DeclarationRef): Promise<ConsumerFile[]> {
    const stem = declaration.filePath.split('/').pop()!.replace(/\.js$/, '');
    const accept = isParamsFile(declaration.filePath)
      ? (rel: string) => isScriptPath(rel) || isParamsFile(rel)
      : isScriptPath;
    const out: ConsumerFile[] = [];
    for (const { filePath, code } of await this.scripts.others(declaration.filePath, accept)) {
      if (!code.includes(stem)) {
        continue;
      }
      const usages = await DeclarationUsages.of(code, filePath, declaration);
      out.push({ filePath, usages, sites: usages.sites() });
    }
    return out;
  }

  /** Fold every other file's reads into the declaring file's report. */
  async extendReport(report: DeclarationReport): Promise<DeclarationReport> {
    if (!report.declaration) {
      return report;
    }
    for (const consumer of await this.consumers(report.declaration)) {
      const blocked = report.portable ? [] : consumer.sites.filter((site) => site.kind !== 'override');
      appendFileReport(report, fileReport(consumer.filePath, consumer.sites, blocked));
    }
    return report;
  }

  /** The edits that follow a rename through every other file. */
  async renameSpecs(
    declaration: DeclarationRef,
    newKey: string,
    newVariable: string | null,
    newVariableExport: string | null,
  ): Promise<ApplyFeatureEditSpec[]> {
    const consumers = await this.consumers(declaration);
    return consumers.map((consumer) => usageSpec(consumer.filePath, {
      action: 'rename', declaration, newKey, newVariable, newVariableExport,
    }));
  }

  /**
   * A feature's or an exposure's rename through the drawings that reference
   * it by name: the edit of each file whose references can be followed to
   * the declaration, and the references that cannot — left as written, by
   * file, for the answer to report.
   */
  async referenceSpecs(
    declaration: DeclarationRef,
    newKey: string,
  ): Promise<{ specs: ApplyFeatureEditSpec[]; unresolved: UsageFileSummary[] }> {
    const specs: ApplyFeatureEditSpec[] = [];
    const unresolved: UsageFileSummary[] = [];
    for (const reader of await this.readers(declaration)) {
      if (reader.sites.length > 0) {
        specs.push(usageSpec(reader.filePath, {
          action: 'rename', declaration, newKey, newVariable: null, newVariableExport: null,
        }));
      }
      const left = summarizeUnresolved(reader.filePath, reader.usages.unresolved());
      if (left) {
        unresolved.push(left);
      }
    }
    return { specs, unresolved };
  }

  /**
   * The edits that stand the value in for every other file's reads of the
   * declaration, or why they cannot: a value that reads its own file's names
   * means nothing elsewhere, so any such read blocks the delete.
   */
  async inlineSpecs(
    declaration: DeclarationRef,
    value: string | null,
    portable: boolean,
  ): Promise<{ specs: ApplyFeatureEditSpec[] } | { error: string }> {
    const consumers = await this.consumers(declaration);
    if (!portable) {
      const blocked = consumers
        .map((consumer) => fileReport(consumer.filePath, consumer.sites, consumer.sites.filter((site) => site.kind !== 'override')))
        .flatMap((file) => file.blocked);
      if (blocked.length > 0) {
        return { error: blockedReason(declaration.kind, declaration.key, value, blocked) };
      }
    }
    return {
      specs: consumers.map((consumer) => usageSpec(consumer.filePath, {
        action: 'inline', declaration, expression: value ?? '', portable,
      })),
    };
  }

  /**
   * Send the other files' edits, one after another, before the declaring
   * file's. A refusal stops the sequence and is answered on `res` — the
   * declaring file is left as it was, so the model keeps building; the
   * files already edited say so in the reason.
   */
  async dispatchConsumers(res: RouteResponse, specs: ApplyFeatureEditSpec[]): Promise<boolean> {
    for (let i = 0; i < specs.length; i++) {
      const outcome = await this.dispatcher.send(specs[i]);
      if (outcome.error) {
        const done = i === 0 ? '' : ` (${i} other file${i === 1 ? '' : 's'} already updated)`;
        res.status(422).json({
          success: false,
          reason: `${specs[i].filePath.split('/').pop()}: ${outcome.error}${done}`,
        });
        return false;
      }
    }
    return true;
  }
}
