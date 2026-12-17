import { describe, it, expect } from 'vitest';
import { importFileProject } from '../src/ws-protocol.ts';

/**
 * The editor host's `import-file` message names the project `projectPath`.
 * An editor extension of 0.1.0 or earlier names it `workspacePath`, and its
 * STEP imports still land in the project.
 */
describe('importFileProject', () => {
  it('reads the project from projectPath', () => {
    expect(importFileProject({ type: 'import-file', projectPath: '/cad/bracket', fileName: 'motor.step', data: '' })).toBe('/cad/bracket');
  });

  it('reads it from workspacePath, from an editor host of 0.1.0', () => {
    expect(importFileProject({ type: 'import-file', workspacePath: '/cad/lantern', fileName: 'motor.step', data: '' })).toBe('/cad/lantern');
  });
});
