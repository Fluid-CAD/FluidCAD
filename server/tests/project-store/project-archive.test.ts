import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { ProjectArchive } from '../../src/project-store/project-archive.ts';
import { ProjectUnpacking } from '../../src/project-store/project-unpacking.ts';
import { FakeDisk } from '../fixtures/fake-directory.ts';
import { openStored } from '../fixtures/stored-project.ts';

const encoder = new TextEncoder();
const text = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

async function zipOf(files: Record<string, string>, change: (zip: JSZip) => void = () => {}): Promise<Uint8Array> {
  const zip = new JSZip();
  Object.entries(files).forEach(([name, content]) => zip.file(name, content, { createFolders: false }));
  change(zip);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', platform: 'UNIX' });
}

/** `archive` with every `from` in it made `to`, as only a hand can make one. */
function patched(archive: Uint8Array, from: string, to: string): Uint8Array {
  const bytes = Buffer.from(archive);
  for (let at = bytes.indexOf(from, 0, 'latin1'); at !== -1; at = bytes.indexOf(from, at + 1, 'latin1')) {
    bytes.write(to, at, 'latin1');
  }
  return bytes;
}

const read = async (archive: Uint8Array | Blob) => {
  const { files, directories } = await ProjectArchive.read(archive);
  return { files: Object.fromEntries([...files].map(([name, bytes]) => [name, text(bytes)])), directories: [...directories].sort() };
};

describe('packing a project', () => {
  const files = new MemoryFiles();
  const modified = new Date(2024, 5, 3, 14, 30, 20).getTime();
  files.load('/p/plate.part.js', '\uFEFFplate\r\n', modified);
  files.load('/p/parts/lid.js', 'lid', 0);
  files.load('/p/parts/photo.png', new Uint8Array([0, 255, 128]), modified);
  files.loadDirectory('/p/empty/inner');
  files.load('/p/.gitignore', 'out\n', modified);
  files.load('/p/node_modules/x/index.js', 'x', modified);
  files.load('/p/packages/.tmp/1/a.js', 'x', modified);

  it('gives back the project, bytes and empty folders too, without what is never edited', async () => {
    const { files: read, directories } = await ProjectArchive.read(await ProjectArchive.pack(files, '/p'));
    expect([...read.keys()].sort()).toEqual(['.gitignore', 'parts/lid.js', 'parts/photo.png', 'plate.part.js']);
    expect(text(read.get('plate.part.js'))).toBe('\uFEFFplate\r\n');
    expect([...read.get('parts/photo.png')]).toEqual([0, 255, 128]);
    expect([...directories].sort()).toEqual(['empty', 'empty/inner', 'packages', 'parts']);
  });

  it('packs streams as it comes to them, one after another', async () => {
    const turns: string[] = [];
    const streamOf = (name: string) => Readable.from((async function* () {
      turns.push(`${name} begins`);
      yield Buffer.from(name);
      yield Buffer.alloc(100_000, name);
      turns.push(`${name} ends`);
    })(), { objectMode: false });
    const archive = await ProjectArchive.packStream([
      { path: 'parts', mtimeMs: modified, content: null },
      { path: 'parts/a.js', mtimeMs: modified, content: streamOf('a') },
      { path: 'b.png', mtimeMs: modified, content: streamOf('b') },
    ]);
    const chunks: Buffer[] = [];
    for await (const chunk of new Readable().wrap(archive)) {
      chunks.push(chunk as Buffer);
    }
    expect(turns).toEqual(['a begins', 'a ends', 'b begins', 'b ends']);
    expect(await read(Buffer.concat(chunks))).toEqual({ files: { 'parts/a.js': 'a'.repeat(100_001), 'b.png': 'b'.repeat(100_001) }, directories: ['parts'] });
  });

  it('names the file after the project, and the project after the file', () => {
    expect(ProjectArchive.fileNameOf('Lamp: v2/3')).toBe('Lamp- v2-3.fluidproj');
    expect(['Lamp.fluidproj', 'Lamp (1).fluidproj', 'Lamp.ZIP', '.fluidproj'].map((name) => ProjectArchive.projectNameOf(name))).toEqual(['Lamp', 'Lamp', 'Lamp', 'Project']);
  });

  it.skipIf(spawnSync('unzip', ['-v']).status !== 0)('makes a ZIP that other tools open, with the local time of each file', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-project-file-'));
    try {
      fs.writeFileSync(path.join(directory, 'p.fluidproj'), new Uint8Array(await (await ProjectArchive.pack(files, '/p')).arrayBuffer()));
      expect(spawnSync('unzip', ['-q', 'p.fluidproj', '-d', 'out'], { cwd: directory }).status).toBe(0);
      expect(fs.readFileSync(path.join(directory, 'out/plate.part.js'), 'utf8')).toBe('\uFEFFplate\r\n');
      expect(fs.statSync(path.join(directory, 'out/plate.part.js')).mtimeMs).toBe(modified);
      expect(fs.statSync(path.join(directory, 'out/parts/lid.js')).mtime.getFullYear()).toBe(1980);
      expect(fs.readdirSync(path.join(directory, 'out/empty'))).toEqual(['inner']);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('reading a project file', () => {
  it('takes a folder zipped by hand, out of its own name and without what a system adds', async () => {
    const zipped = { 'lamp/fluidcad.json': '{}', 'lamp/parts/a.js': 'a', '__MACOSX/lamp/._a.js': 'x', 'lamp/.DS_Store': 'x', 'lamp/.git/config': 'x', 'lamp/node_modules/x.js': 'x' };
    expect(await read(await zipOf(zipped))).toEqual({ files: { 'fluidcad.json': '{}', 'parts/a.js': 'a' }, directories: ['parts'] });
    expect((await read(await zipOf({ 'lamp/init.js': '', 'lamp/a.js': 'a' }))).files).toEqual({ 'init.js': '', 'a.js': 'a' });
    // A project may consist of one folder.
    expect((await read(await zipOf({ 'parts/a.js': 'a' }))).files).toEqual({ 'parts/a.js': 'a' });
    expect((await read(await zipOf({ './a.js': 'a' }))).files).toEqual({ 'a.js': 'a' });
  });

  it('refuses a path that leaves the project, whatever the unzipping library makes of it', async () => {
    const plain = await zipOf({ 'fluidcad.json': '{}', 'xxxxxx/evil.js': 'evil' });
    for (const name of ['../../', 'a/../.', '/xxxxx', 'C:/xxx', '..\\..\\', 'a\\xxxx', 'xxxxx\0']) {
      await expect(ProjectArchive.read(patched(plain, 'xxxxxx', name.slice(0, 6)))).rejects.toMatchObject({ code: 'unsafe-path' });
    }
  });

  it('refuses a link, and a file in the place of a folder', async () => {
    const linked = await zipOf({ 'a.js': 'a' }, (zip) => zip.file('b.js', '/etc/passwd', { unixPermissions: 0o120777 }));
    await expect(ProjectArchive.read(linked)).rejects.toMatchObject({ code: 'unsafe-path' });
    await expect(ProjectArchive.read(await zipOf({ 'a/b.js': 'b', a: 'a' }))).rejects.toMatchObject({ code: 'damaged' });
  });

  it('refuses what is no ZIP, is empty, or is too large, by what it claims', async () => {
    await expect(ProjectArchive.read(encoder.encode('not a zip'))).rejects.toMatchObject({ code: 'not-a-zip' });
    await expect(ProjectArchive.read(await zipOf({ '.git/config': 'x' }))).rejects.toMatchObject({ code: 'empty' });
    const large = await zipOf({ 'a.js': 'a'.repeat(5_000), 'b.js': 'b'.repeat(5_000) });
    await expect(ProjectArchive.read(large, { maxFiles: 10, maxBytes: 9_000 })).rejects.toMatchObject({ code: 'too-large' });
    await expect(ProjectArchive.read(large, { maxFiles: 1, maxBytes: 90_000 })).rejects.toMatchObject({ code: 'too-large' });
    const huge = patched(await zipOf({ 'a.js': 'a'.repeat(0x5678), 'empty.js': '' }), '\x78\x56\x00\x00', '\x00\x00\x00\xf0');
    await expect(ProjectArchive.read(huge)).rejects.toMatchObject({ code: 'too-large' });
    await expect(ProjectArchive.read(large, { maxFiles: 10, maxBytes: 10 })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('refuses a file that unpacks to more or less than the archive says, or to something else', async () => {
    const archive = await zipOf({ 'a.js': 'a'.repeat(0x5678) });
    for (const size of ['\x10\x00\x00\x00', '\x79\x56\x00\x00']) {
      await expect(ProjectArchive.read(patched(archive, '\x78\x56\x00\x00', size))).rejects.toMatchObject({ code: 'damaged' });
    }
    const stored = await new JSZip().file('a.js', 'content').generateAsync({ type: 'uint8array' });
    await expect(ProjectArchive.read(patched(stored, 'content', 'c0ntent'))).rejects.toMatchObject({ code: 'damaged' });
  });
});

describe('unpacking into a folder', () => {
  it('stores every file, beside others that are there', async () => {
    const disk = new FakeDisk();
    disk.outside.write('README.md', 'mine');
    const { store } = await openStored(disk);
    ProjectUnpacking.into(store, await ProjectArchive.read(await zipOf({ 'fluidcad.json': '{}', 'parts/a.js': '\uFEFFa\r\n', 'parts/none.js': '' }, (zip) => zip.folder('empty'))));
    expect((await store.flush()).status).toBe('saved');
    expect(disk.outside.tree()).toEqual({ 'README.md': 'mine', empty: null, 'fluidcad.json': '{}', 'parts/a.js': '\uFEFFa\r\n', 'parts/none.js': '' });
  });

  it('is refused whole when another file has one of the names, also when only the case differs', async () => {
    const contents = await ProjectArchive.read(await zipOf({ 'a.js': 'a', 'parts/b.js': 'b' }));
    for (const taken of ['a.js', 'A.js', 'Parts/B.js', 'parts', 'a.js/c.js']) {
      const disk = new FakeDisk();
      disk.outside.write(taken, 'mine');
      const { store } = await openStored(disk);
      expect(() => ProjectUnpacking.into(store, contents)).toThrow(expect.objectContaining({ code: 'in-the-way' }));
      await store.flush();
      expect(disk.outside.tree()).toEqual({ [taken]: 'mine' });
    }
  });

  it('is completed by doing it again after the tab ended in the middle', async () => {
    const files = { 'a.js': 'a', 'b.js': 'b', 'fluidcad.json': '{}', 'parts/c.js': 'c' };
    const contents = await ProjectArchive.read(await zipOf(files));
    for (let operation = 1, isWhole = false; !isWhole; operation += 3) {
      const disk = new FakeDisk();
      const { store } = await openStored(disk);
      disk.killAt = disk.operations + operation;
      ProjectUnpacking.into(store, contents);
      isWhole = await Promise.race([store.flush().then(() => true), new Promise<boolean>((resolve) => setTimeout(resolve, 20, false))]);
      disk.kill();
      const again = await openStored(disk);
      ProjectUnpacking.into(again.store, contents);
      expect((await again.store.flush()).status).toBe('saved');
      expect(Object.fromEntries(Object.entries(disk.outside.tree()).filter(([name]) => !name.endsWith('.crswap')))).toEqual(files);
    }
  });
});
