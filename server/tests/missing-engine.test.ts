import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../src/host/local-scene-host.ts';
import { installServerPlatform } from '../src/platform/index.ts';
import { nodeServerPlatform } from '../src/platform/node.ts';

// A project with no `init.js` has no engine, so every render path returns
// null. That null used to reach the UI as *nothing at all* — no
// `scene-rendered`, no error — leaving the page on "Loading model…" forever
// with nothing to act on. The server has to be able to say why instead.

describe('a project with no engine', () => {
  it('explains itself instead of failing silently', async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-no-init-'));
    try {
      const server = new FluidCadServer(new LocalSceneHost());
      await server.init(project);

      const reason = server.describeMissingEngine();
      expect(reason).toBeTruthy();
      expect(reason).toContain('init.js');
      // Actionable, not just descriptive: it names the command and the place.
      expect(reason).toContain('fluidcad init');
      expect(reason).toContain(project);

      // And the render that follows still answers null, which is what the
      // caller turns into the visible error.
      const file = path.join(project, 'part.fluid.js');
      fs.writeFileSync(file, '// nothing to build\n');
      expect(await server.processFile(file)).toBeNull();
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  it('names no command where there is none to run', async () => {
    installServerPlatform({ ...nodeServerPlatform, hasCommandLine: false });
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-no-init-'));
    try {
      const server = new FluidCadServer(new LocalSceneHost());
      await server.init(project);
      const reason = server.describeMissingEngine();
      expect(reason).toContain('create init.js');
      expect(reason).not.toMatch(/npx|fluidcad init/);
    } finally {
      installServerPlatform(nodeServerPlatform);
      fs.rmSync(project, { recursive: true, force: true });
    }
  });
});
