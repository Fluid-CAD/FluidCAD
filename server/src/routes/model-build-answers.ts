import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import type { FluidScriptKind } from '../file-kind.ts';
import type {
  ScratchBuildAnswer,
  ScratchBuildBounds,
  ScratchBuildConfigurations,
  ScratchBuildExport,
  ScratchBuildOutcome,
  ScratchBuildParam,
  ScratchBuildRefusal,
} from '../fluidcad-server/index.ts';
import { normalizePath } from '../normalize-path.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { serverPlatform } from '../platform/index.ts';
import type { LengthUnit } from '../project-config.ts';

/**
 * What `POST /api/model-builds` answers about a build that evaluated: the
 * outcome of section 3.1 of `docs/offscreen-models-plan.md`, and what the
 * page needs beside it to draw the build and tell its parameters — its id,
 * its parameters and rows, its exports — and to know when it may be out of
 * date: the project files it read. Nothing in it is a path outside the
 * project's names ({@link ModelBuildPaths}), a source location, or source
 * text.
 */
export type ModelBuiltOutcome = {
  state: 'rendered' | 'build-error';
  /** The build in the workspaces' store: `GET /api/model-builds/:id/meshes` and `/answers` while it is kept. */
  id: string;
  /** The file built, by its name ({@link ModelBuildPaths.nameOf}). */
  file: string;
  /** The export built alone, or null for the whole file. */
  exportName: string | null;
  /** What the file is: `part`, `assembly`. */
  kind: FluidScriptKind;
  /** The unit every length below is in. */
  unit: LengthUnit;
  /** The facts that hold of the built scene (what a workspace's `when` waits on); null when the engine could not tell. */
  facts: string[] | null;
  /** False when a `breakpoint()` stopped the build: what ran before it is what was built. */
  complete: boolean;
  /** The `configurations()` row the build ran with (`'Default'`: the literals). */
  configuration: string;
  /** Every row the build declared, and the active one. */
  configurations: ScratchBuildConfigurations;
  /** Every parameter the build declared, with the value it ran with. */
  params: ScratchBuildParam[];
  /** The request's `params` no `param()` of the build declared. */
  unusedParams: string[];
  /** The exports built, with each part's root row among the meshes. */
  exports: ScratchBuildExport[];
  bounds: ScratchBuildBounds | null;
  solidCount: number;
  /** Assemblies: how many instances the build placed. */
  instanceCount?: number;
  durationMs: number;
  /** A kept build of the same inputs answered: nothing was built. */
  reused?: true;
  /** Each feature that failed to build: its row's name and the message, at most {@link ModelBuildAnswers.MAX_ERRORS}, each message cut. */
  errors: { row: string; message: string }[];
  /**
   * The project files the build read, its own among them, by their
   * project-relative paths, sorted, at most {@link ModelBuildAnswers.MAX_READS}:
   * the modules it imported, the project's `fluidcad.json`, the assets the
   * engine loaded ({@link ModelBuildPaths.nameInProject}). A file outside
   * the project, or an installed package's anywhere, is not listed. For
   * the page alone, which tells a build's holder when one of them changes
   * on disk: it is no field of section 3.1, and is never told a workspace's
   * page.
   */
  reads: string[];
};

/** A build whose file did not evaluate: its message only, cut, with no source text (D33). */
export type ModelBuildCompileError = {
  state: 'compile-error';
  file: string;
  exportName: string | null;
  durationMs: number;
  message: string;
};

/** What `POST /api/model-builds` answers with a 200. */
export type ModelBuildOutcome = ModelBuiltOutcome | ModelBuildCompileError;

/**
 * A refused build as the route answers it, with its HTTP status: the
 * message (cut, paths named), and what the caller may choose from instead —
 * the rows the build declares for an unknown row, the exports it can build
 * alone for an unknown export.
 */
export type ModelBuildRefusalBody = { error: string; configurations?: string[]; exports?: string[] };

/**
 * The names an off-screen build's answer gives files by, in place of
 * absolute paths (`docs/offscreen-models-plan.md`, D33): a project file
 * by its project-relative path, an installed package's file as
 * `@scope/name@version/<path in the package>`. The page never needs more,
 * and a workspace must never see where the project or the library lives.
 */
export class ModelBuildPaths {

  /**
   * The name of `absPath` (see the class comment). A file neither in the
   * project nor in an installed package — none reaches a build — is named
   * by its base name.
   */
  static nameOf(absPath: string, projectPath: string): string {
    const file = normalizePath(path.resolve(absPath));
    const owner = projectPath ? PackageRoots.owner(file, projectPath) : null;
    if (owner && file.startsWith(`${owner.directory}/`)) {
      return `${owner.name}@${owner.version}/${file.slice(owner.directory.length + 1)}`;
    }
    for (const root of ModelBuildPaths.spellings(projectPath)) {
      if (file.startsWith(`${root}/`)) {
        return file.slice(root.length + 1);
      }
    }
    return path.basename(file);
  }

  /**
   * `absPath` from the project's root, with forward slashes, when it is a
   * file of the project's own (by the root as given or with its links
   * resolved); null for any other: outside the project, under a
   * `node_modules`, or what the package installer owns (`PackageRoots.isManaged`:
   * an installed package's files, the project's copy of the packages in
   * `<project>/packages` included, and the installer's scratch), which
   * the file watcher never reports either.
   */
  static nameInProject(absPath: string, projectPath: string): string | null {
    const file = normalizePath(path.resolve(absPath));
    if (!projectPath || file.includes('/node_modules/') || PackageRoots.isManaged(file, projectPath)) {
      return null;
    }
    for (const root of ModelBuildPaths.spellings(projectPath)) {
      if (file.startsWith(`${root}/`)) {
        return file.slice(root.length + 1);
      }
    }
    return null;
  }

  /**
   * `text` with every absolute path it holds named instead: the engine's
   * `virtual:live-render:` ids and the `file://` URLs a module's errors
   * carry are taken off, an installed package's directory becomes
   * `@scope/name@version/`, the project's becomes nothing (its files
   * relative), and any other path under the home directory starts with
   * `~/`.
   */
  static relativize(text: string, projectPath: string): string {
    let named = text
      // A module's URL as Node spells it for a virtual id: whatever leads up to the id goes.
      .replace(/(?:file:\/\/)?[^\s'"`()]*virtual:live-render:/g, '')
      .replace(/file:\/\/(?=\/)/g, '');
    for (const { root } of projectPath ? PackageRoots.rootsFor(projectPath) : []) {
      for (const spelling of ModelBuildPaths.spellings(root)) {
        const pattern = new RegExp(`${ModelBuildPaths.escape(spelling)}/(@[^/\\s]+/[^/\\s]+)/([^/\\s]+)(?=/|\\s|$)`, 'g');
        named = named.replace(pattern, (_whole, name: string, version: string) => `${name}@${version}`);
      }
    }
    for (const spelling of ModelBuildPaths.spellings(projectPath)) {
      named = named.replace(new RegExp(`${ModelBuildPaths.escape(spelling)}(/|(?=[\\s'"\`:)]|$))`, 'g'), (_whole, slash: string) => (slash === '/' ? '' : '.'));
    }
    const home = normalizePath(serverPlatform.homeDirectory() ?? '').replace(/\/+$/, '');
    if (home.length > 1) {
      named = named.replace(new RegExp(`${ModelBuildPaths.escape(home)}/`, 'g'), '~/');
    }
    return named;
  }

  /** `root` as given and with its links resolved; none for an empty root. */
  private static spellings(root: string): string[] {
    if (!root) {
      return [];
    }
    const given = normalizePath(path.resolve(root)).replace(/\/+$/, '');
    let real = given;
    try {
      real = normalizePath(platform.files.canonical(given)).replace(/\/+$/, '');
    } catch {
      // Not there: only the spelling given can appear.
    }
    // The longer first, so a root inside the other is named by itself.
    return [...new Set([given, real])].sort((a, b) => b.length - a.length);
  }

  private static escape(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}

/**
 * The answers of the workspaces' build route, cut from a scratch build's
 * outcome (`docs/offscreen-models-plan.md`, section 3.1 and D33): the
 * state, the facts a workspace reads, each failed feature's row and message,
 * a compile error's message — cut, paths named ({@link ModelBuildPaths}),
 * never source text. A compile error's message loses the code frame the
 * parser printed into it (the lines of source around the fault, with
 * their numbers, and the caret under it); its location stays in words
 * ("At file: parts/plate.part.js:3:12").
 */
export class ModelBuildAnswers {
  /** The longest message an answer carries, in characters. */
  static readonly MAX_MESSAGE = 1_000;
  /** How many failed features an answer lists. */
  static readonly MAX_ERRORS = 20;
  /** How many files a build's `reads` lists. */
  static readonly MAX_READS = 500;

  /**
   * A line of a code frame: `3: const x = ;` (Rollup), `> 3 | const x`
   * (Babel, Vite), `3 │ const x` (esbuild), and the marker lines under
   * them (`|   ^`, `╵   ^`).
   */
  private static readonly FRAME_LINE = /^\s*(?:>\s*)?\d+\s*(?:[|│]|:(?=\s|$))|^\s*[|│╵]/;
  /** A line of carets alone: it marks the line above it, which is source text however it is spelled. */
  private static readonly CARET_LINE = /^\s*\^+\s*$/;

  /**
   * The 200 answer of a build that ran: {@link ModelBuildOutcome}. `reads`:
   * every other file the build read, absolute (`FluidCadServer.scratchReads`),
   * which with the build's own file becomes its {@link ModelBuiltOutcome.reads}.
   */
  static outcome(outcome: ScratchBuildOutcome, projectPath: string, exportName: string | null = null, reads: readonly string[] = []): ModelBuildOutcome {
    const file = ModelBuildPaths.nameOf(outcome.file, projectPath);
    if (outcome.state === 'compile-error') {
      return {
        state: 'compile-error',
        file,
        exportName,
        durationMs: outcome.durationMs,
        message: ModelBuildAnswers.message(outcome.compileError.message, projectPath),
      };
    }
    const failed = outcome.state === 'build-error' ? outcome.objectErrors : [];
    return {
      state: outcome.state,
      id: outcome.id,
      file,
      exportName,
      kind: outcome.sceneKind,
      unit: outcome.unit,
      facts: outcome.sceneFacts,
      complete: outcome.breakpointHit !== true,
      configuration: outcome.configuration,
      configurations: outcome.configurations,
      params: outcome.params,
      unusedParams: outcome.unusedParams,
      exports: outcome.exports,
      bounds: outcome.bounds,
      solidCount: outcome.solidCount,
      ...(outcome.instanceCount !== undefined ? { instanceCount: outcome.instanceCount } : {}),
      durationMs: outcome.durationMs,
      ...(outcome.reused ? { reused: true as const } : {}),
      errors: failed.slice(0, ModelBuildAnswers.MAX_ERRORS).map(error => ({
        row: ModelBuildAnswers.cut(error.name || error.uniqueKind || 'Feature'),
        message: ModelBuildAnswers.message(error.message, projectPath),
      })),
      reads: ModelBuildAnswers.reads([outcome.file, ...reads], projectPath),
    };
  }

  /** `files` as a build's `reads`: the project's own, by their project-relative paths, once each, sorted, at most {@link MAX_READS}. */
  static reads(files: readonly string[], projectPath: string): string[] {
    const names = new Set<string>();
    for (const file of files) {
      const name = typeof file === 'string' ? ModelBuildPaths.nameInProject(file, projectPath) : null;
      if (name !== null) {
        names.add(name);
      }
    }
    return [...names].sort().slice(0, ModelBuildAnswers.MAX_READS);
  }

  /** The body of a refused build: its message, and the rows or exports it lists. */
  static refusal(refusal: ScratchBuildRefusal, projectPath: string): ModelBuildRefusalBody {
    return {
      error: ModelBuildAnswers.message(refusal.message, projectPath),
      ...(refusal.details.configurations ? { configurations: refusal.details.configurations } : {}),
      ...(refusal.details.exports ? { exports: refusal.details.exports } : {}),
    };
  }

  /** A build's kept answers as the route serves them: each failed query's message named and cut, values as the provider gave them. */
  static answers(answers: ScratchBuildAnswer[], projectPath: string): ScratchBuildAnswer[] {
    return answers.map(answer => ('error' in answer ? { ...answer, error: ModelBuildAnswers.message(answer.error, projectPath) } : answer));
  }

  /**
   * A message as an answer carries it: without a code frame's lines (and
   * without the line a lone caret line points at), its paths named
   * ({@link ModelBuildPaths.relativize}), runs of blank lines closed up,
   * cut to {@link MAX_MESSAGE} characters.
   */
  static message(text: string, projectPath: string): string {
    const lines = String(text ?? '').split('\n');
    const kept = lines
      .filter((line, index) => !ModelBuildAnswers.FRAME_LINE.test(line)
        && !ModelBuildAnswers.CARET_LINE.test(line)
        && !ModelBuildAnswers.CARET_LINE.test(lines[index + 1] ?? ''))
      .join('\n');
    const named = ModelBuildPaths.relativize(kept, projectPath).replace(/\n{3,}/g, '\n\n').trim();
    return ModelBuildAnswers.cut(named.length > 0 ? named : 'The build failed.');
  }

  private static cut(text: string): string {
    return text.length <= ModelBuildAnswers.MAX_MESSAGE ? text : `${text.slice(0, ModelBuildAnswers.MAX_MESSAGE - 1)}…`;
  }
}
