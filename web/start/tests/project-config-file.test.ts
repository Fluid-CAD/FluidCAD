import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { readConfigFile, scaffold } from '../project-config-file.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (content: Uint8Array) => new TextDecoder().decode(content);

beforeAll(() => installPlatform({ ...nodePlatform, files: new MemoryFiles() }));
afterAll(() => installPlatform(nodePlatform));

const read = (files: Record<string, string>) => readConfigFile(async (name) => (name in files ? bytes(files[name]) : null));

describe('a new project', () => {
  it.each([null, 'in'] as const)('has the very files `fluidcad init` writes, in unit %s', (unit) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-web-start-'));
    try {
      const cli = path.resolve(import.meta.dirname, '../../../bin/fluidcad.js');
      const env = { ...process.env, HOME: directory, XDG_CONFIG_HOME: path.join(directory, 'config'), APPDATA: path.join(directory, 'config') };
      const project = path.join(directory, 'project');
      fs.mkdirSync(project);
      const { status, stderr } = spawnSync(process.execPath, [cli, 'init', ...(unit ? ['--unit', unit] : [])], { cwd: project, env, encoding: 'utf8' });
      expect(status, stderr).toBe(0);
      const written = Object.fromEntries(fs.readdirSync(project).map((name) => [name, fs.readFileSync(path.join(project, name), 'utf8')]));
      const { engine } = JSON.parse(written['fluidcad.json']);

      const { files, directories } = scaffold({ unit, engineVersion: engine });
      expect(Object.fromEntries([...files].map(([name, content]) => [name, text(content)]))).toEqual(written);
      expect(directories.size).toBe(0);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('the config of a project', () => {
  it('tells the pin and the package, from where the engine reads them', async () => {
    expect(await read({})).toMatchObject({ engine: null, package: null });
    expect(await read({ 'package.json': '{ "fluidcad": { "engine": "0.2.0" } }' })).toMatchObject({ engine: '0.2.0' });
    expect(await read({ 'fluidcad.json': '{ "engine": "0.3.0", "package": { "name": "@acme/gears", "version": "1.0.0" } }' }))
      .toMatchObject({ engine: '0.3.0', package: { name: '@acme/gears', version: '1.0.0' } });
  });

  it('gets a pin and keeps all else', async () => {
    const config = await read({ 'fluidcad.json': '{ "unit": "in", "engine": "0.2.0" }' });
    expect(JSON.parse(text(config.pinnedTo('0.3.0')))).toEqual({ unit: 'in', engine: '0.3.0' });
    expect(text((await read({})).pinnedTo('0.3.0'))).toBe('{\n  "engine": "0.3.0"\n}\n');
  });

  it('is left alone when it cannot be read', async () => {
    const config = await read({ 'fluidcad.json': '{ "unit": "in", }' });
    expect(config.engine).toBeNull();
    expect(config.pinnedTo('0.3.0')).toBeNull();
  });
});
