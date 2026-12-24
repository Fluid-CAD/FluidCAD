import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { ProjectArchive } from '../../../server/src/project-store/project-archive';
import { ProjectExport } from '../../src/project-file/project-export';
import { ProjectImport } from '../../src/project-file/project-import';
import { Folders } from './folders';

const BINARY = Uint8Array.from({ length: 300_000 }, (_, at) => (at * 7919) % 251);
const PROJECT = {
  'fluidcad.json': '{\n  "engine": "0.0.42",\n  "packages": { "@acme/kit": "1.0.0" }\n}\n',
  'lamp.part.js': '\uFEFFlamp\r\n',
  'fonts/Körper.ttf': BINARY,
  'packages/@acme/kit/1.0.0/index.js': 'export {};',
  'packages/@acme/kit/1.0.0/manifest.json': '{}',
  '.fluidcad/screenshot.png': BINARY.slice(0, 5000),
  'empty.js': '',
  'drawings/later': null,
};

const packed = async (file: string) => ProjectArchive.read(new Uint8Array(fs.readFileSync(file)), ProjectArchive.FORMAT_LIMITS);

afterEach(() => vi.restoreAllMocks());

describe('exporting a project file', () => {
  it('goes to the browser version and back with every byte', async () => {
    const root = Folders.write(path.join(Folders.make(), 'Lamp'), PROJECT);
    const place = Folders.make();
    const file = path.join(place, 'Lamp.fluidproj');
    const steps: [number, number][] = [];
    await ProjectExport.write(root, file, { onPacked: (done, total) => steps.push([done, total]) });
    expect(fs.readdirSync(place)).toEqual(['Lamp.fluidproj']);
    expect(steps.at(-1)).toEqual([7, 7]);

    // As the browser version opens it, and downloads it again.
    const { files, directories } = await ProjectArchive.read(new Blob([fs.readFileSync(file)]));
    const memory = new MemoryFiles();
    directories.forEach((directory) => memory.loadDirectory(`/p/${directory}`));
    files.forEach((bytes, name) => memory.load(`/p/${name}`, bytes, 0));
    const downloaded = path.join(place, 'Lamp (1).fluidproj');
    fs.writeFileSync(downloaded, Buffer.from(await (await ProjectArchive.pack(memory, '/p')).arrayBuffer()));

    const back = path.join(place, ProjectImport.nameOf(downloaded));
    await (await ProjectImport.open(downloaded)).unpackTo(back);
    expect(path.basename(back)).toBe('Lamp');
    expect(Folders.read(back)).toEqual(Folders.read(root));
  });

  it('leaves out what a project file never has, and what is of this computer alone', async () => {
    const root = Folders.write(Folders.make(), {
      'a.part.js': 'a',
      'node_modules/x/index.js': 'x',
      '.git/HEAD': 'x',
      'packages/.tmp/1/a.js': 'x',
      '.DS_Store': 'x',
      '.fluidcad/instance.json': '{ "port": 1 }',
      '.fluidcad/agent/sessions/1.json': 'x',
      '.fluidcad/agents.md': 'kept',
      '.fluidcad-exporting-00000000-0000-0000-0000-000000000000': 'x',
      'Lamp.fluidproj': 'an older one',
      'Other.fluidproj': 'kept',
    });
    const file = path.join(root, 'Lamp.fluidproj');
    await ProjectExport.write(root, file);
    expect([...(await packed(file)).files.keys()].sort()).toEqual(['.fluidcad/agents.md', 'Other.fluidproj', 'a.part.js']);
  });

  it('packs what links lead to, once, and goes without those that lead nowhere', async () => {
    const elsewhere = Folders.write(Folders.make(), { 'shared.js': 'shared', 'kit/k.js': 'k' });
    const root = Folders.write(Folders.make(), { 'a.part.js': 'a', 'parts/b.js': 'b' });
    fs.symlinkSync(path.join(elsewhere, 'shared.js'), path.join(root, 'shared.js'));
    fs.symlinkSync(path.join(elsewhere, 'kit'), path.join(root, 'kit'));
    fs.symlinkSync(root, path.join(root, 'parts', 'round'));
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(root, 'dangling'));
    const file = path.join(Folders.make(), 'a.fluidproj');
    await ProjectExport.write(root, file);
    expect([...(await packed(file)).files.keys()].sort()).toEqual(['a.part.js', 'kit/k.js', 'parts/b.js', 'shared.js']);
  });

  it('packs no socket or pipe', async () => {
    const root = Folders.write(Folders.make(), { 'a.part.js': 'a' });
    execFileSync('mkfifo', [path.join(root, 'pipe')]);
    const file = path.join(Folders.make(), 'a.fluidproj');
    await ProjectExport.write(root, file);
    expect([...(await packed(file)).files.keys()]).toEqual(['a.part.js']);
  });

  it('keeps the older file, and nothing else, when it fails or is stopped', async () => {
    const root = Folders.write(Folders.make(), { 'a.part.js': 'a', 'b.part.js': BINARY });
    const place = Folders.write(Folders.make(), { 'Lamp.fluidproj': 'older' });
    const file = path.join(place, 'Lamp.fluidproj');
    const open = fs.createReadStream;
    vi.spyOn(fs, 'createReadStream').mockImplementation((name, options) => open(String(name).endsWith('b.part.js') ? path.join(root, 'gone.js') : name, options));
    await expect(ProjectExport.write(root, file)).rejects.toThrow(`${path.join(root, 'b.part.js')} could not be read. It is no longer there.`);
    expect(Folders.read(place)).toEqual({ 'Lamp.fluidproj': Buffer.from('older') });
    vi.restoreAllMocks();

    const abort = new AbortController();
    const stopped = ProjectExport.write(root, file, {
      signal: abort.signal,
      onPacked: () => {
        abort.abort();
        expect(fs.readdirSync(place)).toEqual(['Lamp.fluidproj']);
      },
    });
    await expect(stopped).rejects.toThrow(/abort/i);
    expect(Folders.read(place)).toEqual({ 'Lamp.fluidproj': Buffer.from('older') });

    await ProjectExport.write(root, file);
    expect((await packed(file)).files.size).toBe(2);
  });

  it('writes through a link, which stays one', async () => {
    const root = Folders.write(Folders.make(), { 'a.part.js': 'a' });
    const place = Folders.write(Folders.make(), { 'real.fluidproj': 'older' });
    fs.symlinkSync('real.fluidproj', path.join(place, 'link.fluidproj'));
    await ProjectExport.write(root, path.join(place, 'link.fluidproj'));
    expect(fs.lstatSync(path.join(place, 'link.fluidproj')).isSymbolicLink()).toBe(true);
    expect((await packed(path.join(place, 'real.fluidproj'))).files.size).toBe(1);
  });

  it('says which name no project file can have, and what is too large for one', async () => {
    const root = Folders.write(Folders.make(), { 'a.part.js': 'a', 'odd\\name.js': 'x' });
    const file = path.join(Folders.make(), 'a.fluidproj');
    await expect(ProjectExport.write(root, file)).rejects.toThrow('odd\\name.js has a name that cannot be in a project file. Rename it');
    fs.rmSync(path.join(root, 'odd\\name.js'));
    fs.truncateSync(path.join(root, 'a.part.js'), 2 ** 31);
    await expect(ProjectExport.write(root, file)).rejects.toThrow('is too large for a project file, which holds up to 2 GB in 65,534 files.');
    expect(fs.existsSync(file)).toBe(false);
  });
});
