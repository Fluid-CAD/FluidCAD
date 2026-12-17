import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findLibIdentityMismatch } from '../src/lib-identity.ts';

const serverLib = fs.realpathSync(path.resolve(import.meta.dirname, '../../lib/dist/index.js'));

let project: string;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-lib-identity-'));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

/** A second kernel copy the project resolves on its own. */
function installOtherCopy(): string {
  const root = path.join(project, 'node_modules', 'fluidcad');
  fs.mkdirSync(path.join(root, 'lib', 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fluidcad","main":"lib/dist/index.js"}\n');
  fs.writeFileSync(path.join(root, 'lib', 'dist', 'index.js'), 'export const other = true;\n');
  return fs.realpathSync(root);
}

describe('findLibIdentityMismatch', () => {
  it('is silent for a project with nothing installed', () => {
    expect(findLibIdentityMismatch(project)).toBeNull();
  });

  it('reports a different copy the project resolves on its own', () => {
    const other = installOtherCopy();
    expect(findLibIdentityMismatch(project)?.projectRoot).toBe(other);
  });

  it('compares the entry the host steers the import to, not what sits on disk', () => {
    // The copy on disk is never imported once the host answers `fluidcad`
    // itself (an ancestor's copy with the link refused, say), so it is no
    // mismatch — and a steered entry that *is* a different copy still is.
    const other = installOtherCopy();
    expect(findLibIdentityMismatch(project, serverLib)).toBeNull();
    expect(findLibIdentityMismatch(project, path.join(other, 'lib', 'dist', 'index.js'))?.projectRoot).toBe(other);
  });
});
