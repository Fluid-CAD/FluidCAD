import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';
import {
  ensureEngineLink,
  probeEngineLink,
  runtimeUsesThisEngine,
  ENGINE_LINK_MARKER,
  LINK_NOT_WANTED_REASON,
} from '../src/host/engine-resolution.ts';

/**
 * The rule: link this server's package into the project *only* when the
 * project cannot resolve `fluidcad` itself. Both halves have burned us:
 *
 * - deciding "it can resolve" with `createRequire().resolve()` consulted
 *   CJS-only global folders (`~/node_modules`) that Vite and Node ESM ignore,
 *   so nothing was linked and models failed with "Cannot find module";
 * - answering the failure with anything *other* than a real on-disk path
 *   (a Vite plugin, Node loader hooks) left Vite's own `tryNodeResolve`
 *   unsatisfied or made it inline a second lib copy — breakpoints then
 *   surfaced as the compile error "FluidCAD breakpoint hit".
 *
 * The link is now the courtesy half of the story: `EngineImportResolver`
 * answers the runtime's import whenever `runtimeUsesThisEngine` says this
 * engine owns it, so a link that cannot be made (issue #66) costs nothing but
 * the on-disk path. The policy is pinned at the bottom of this file.
 */

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-engine-link-'));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

/** A minimal package that looks like the kernel to the resolver walk. */
function installEngineAt(root: string): void {
  const dist = path.join(root, 'node_modules', 'fluidcad', 'lib', 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.js'), 'export const marker = true;\n');
}

const linkPath = () => path.join(project, 'node_modules', 'fluidcad');
const markerPath = () => path.join(project, 'node_modules', ENGINE_LINK_MARKER);

describe('ensureEngineLink', () => {
  it('links the running server\'s package when the project has no engine', () => {
    const result = ensureEngineLink(project);
    expect(result.state).toBe('linked');

    // The link is real and resolution now works the way every tool resolves:
    // the kernel's entry is reachable through the project's node_modules.
    expect(fs.lstatSync(linkPath()).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(linkPath(), 'lib', 'dist', 'index.js'))).toBe(true);
    // And it is labeled, so the shell never mistakes it for a real install.
    expect(fs.existsSync(markerPath())).toBe(true);
  });

  it('is idempotent, re-pointing an existing link at the running engine', () => {
    expect(ensureEngineLink(project).state).toBe('linked');
    // Once linked the project resolves — the second call must not churn.
    expect(ensureEngineLink(project).state).toBe('already-resolvable');
  });

  it('re-points a marked link left by another engine version', () => {
    // A stale managed link still *resolves*, so a naive resolvability check
    // would leave it standing — and the lib-identity check would then fail the
    // startup against the copy the link points at.
    const otherEngine = path.join(project, 'other-engine');
    fs.mkdirSync(path.join(otherEngine, 'lib', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(otherEngine, 'lib', 'dist', 'index.js'), 'export const old = true;\n');
    fs.mkdirSync(path.join(project, 'node_modules'));
    fs.symlinkSync(otherEngine, linkPath(), 'junction');
    fs.writeFileSync(markerPath(), 'managed\n');

    expect(ensureEngineLink(project).state).toBe('linked');
    expect(fs.realpathSync(linkPath())).not.toBe(fs.realpathSync(otherEngine));
    // Now it points at the running engine's own package.
    expect(fs.existsSync(path.join(linkPath(), 'server', 'dist'))).toBe(true);
  });

  it('replaces a dangling link left by a pruned engine', () => {
    fs.mkdirSync(path.join(project, 'node_modules'));
    fs.symlinkSync(path.join(project, 'gone'), linkPath(), 'junction');
    expect(ensureEngineLink(project).state).toBe('linked');
    expect(fs.existsSync(path.join(linkPath(), 'lib', 'dist', 'index.js'))).toBe(true);
  });

  it('stays out of the way when the project installs its own engine', () => {
    installEngineAt(project);
    expect(ensureEngineLink(project).state).toBe('already-resolvable');
    expect(fs.existsSync(markerPath())).toBe(false);
  });

  it('stays out of the way when an ancestor directory holds *this* engine', () => {
    // `npx fluidcad serve` from a sub-folder of a project: the server *is* the
    // ancestor's install, so there is nothing to shadow.
    const nested = path.join(project, 'nested', 'project');
    fs.mkdirSync(nested, { recursive: true });
    fs.mkdirSync(path.join(project, 'node_modules'));
    fs.symlinkSync(path.resolve(import.meta.dirname, '..', '..'), path.join(project, 'node_modules', 'fluidcad'), 'junction');
    expect(ensureEngineLink(nested).state).toBe('already-resolvable');
    expect(fs.existsSync(path.join(nested, 'node_modules'))).toBe(false);
  });

  it('shadows a different engine copy found in an ancestor directory', () => {
    // A project created inside a folder that has its own fluidcad install
    // (a folder of test projects) resolved that copy while the desktop
    // ran the pinned engine — two lib copies, and the startup failed on the
    // identity check. The link in the project's own node_modules wins the walk.
    const nested = path.join(project, 'nested', 'project');
    fs.mkdirSync(nested, { recursive: true });
    installEngineAt(project);
    expect(ensureEngineLink(nested).state).toBe('linked');
    expect(fs.realpathSync(path.join(nested, 'node_modules', 'fluidcad')))
      .toBe(fs.realpathSync(path.resolve(import.meta.dirname, '..', '..')));
    expect(fs.existsSync(path.join(nested, 'node_modules', ENGINE_LINK_MARKER))).toBe(true);
    // The ancestor's install is untouched.
    expect(fs.existsSync(path.join(project, 'node_modules', 'fluidcad', 'lib', 'dist', 'index.js'))).toBe(true);
  });

  it('refuses to replace a real directory, even a broken one', () => {
    // A `fluidcad` that is present but not a kernel — a half-finished install,
    // or this repo's extension sharing the name. Not ours to delete.
    fs.mkdirSync(linkPath(), { recursive: true });
    fs.writeFileSync(path.join(linkPath(), 'package.json'), '{"name":"fluidcad"}');
    const result = ensureEngineLink(project);
    expect(result.state).toBe('skipped');
    expect(fs.lstatSync(linkPath()).isDirectory()).toBe(true);
  });

  it('does nothing without a project (the hub path)', () => {
    expect(ensureEngineLink('').state).toBe('skipped');
  });
});

describe('probeEngineLink — what ensureEngineLink would find, writing nothing', () => {
  it('plants nothing in a project without an engine, and leaves the import to the engine', () => {
    const result = probeEngineLink(project);
    expect(result).toEqual({ state: 'skipped', reason: LINK_NOT_WANTED_REASON });
    expect(fs.existsSync(path.join(project, 'node_modules'))).toBe(false);
    expect(runtimeUsesThisEngine(result)).toBe(true);
  });

  it('leaves a marked link alone, wherever it points', () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-other-engine-'));
    try {
      installEngineAt(elsewhere);
      fs.mkdirSync(path.join(project, 'node_modules'));
      fs.symlinkSync(path.join(elsewhere, 'node_modules', 'fluidcad'), linkPath(), 'junction');
      fs.writeFileSync(markerPath(), 'managed\n');
      const result = probeEngineLink(project);
      expect(result).toEqual({ state: 'skipped', reason: LINK_NOT_WANTED_REASON });
      expect(fs.realpathSync(linkPath())).toBe(fs.realpathSync(path.join(elsewhere, 'node_modules', 'fluidcad')));
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('reports the project\'s own install, as ensureEngineLink does', () => {
    installEngineAt(project);
    expect(probeEngineLink(project)).toEqual({ state: 'already-resolvable', own: true });
  });
});

describe('runtimeUsesThisEngine', () => {
  it('is the engine\'s call for a project that has no install of its own', () => {
    expect(runtimeUsesThisEngine(ensureEngineLink(project))).toBe(true);
    // Idempotent: the managed link now resolves, and it is still ours.
    const relinked = ensureEngineLink(project);
    expect(relinked).toEqual({ state: 'already-resolvable', own: false });
    expect(runtimeUsesThisEngine(relinked)).toBe(true);
  });

  it('is the project\'s call when it installed its own engine', () => {
    installEngineAt(project);
    const result = ensureEngineLink(project);
    expect(result).toEqual({ state: 'already-resolvable', own: true });
    expect(runtimeUsesThisEngine(result)).toBe(false);
  });

  it('is the engine\'s call when the link cannot be made (EPERM on exFAT, issue #66)', () => {
    const symlink = vi.spyOn(fs, 'symlinkSync').mockImplementation(() => {
      const err: any = new Error("EPERM: operation not permitted, symlink 'engine' -> 'project/node_modules/fluidcad'");
      err.code = 'EPERM';
      throw err;
    });
    try {
      const result = ensureEngineLink(project);
      expect(result.state).toBe('skipped');
      expect((result as { reason: string }).reason).toMatch(/EPERM/);
      expect(fs.existsSync(linkPath())).toBe(false);
      expect(runtimeUsesThisEngine(result)).toBe(true);
    } finally {
      symlink.mockRestore();
    }
  });

  it('is nobody\'s call on the hub path, which loads no project', () => {
    expect(runtimeUsesThisEngine(ensureEngineLink(''))).toBe(false);
  });
});
