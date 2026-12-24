import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectImport } from '../../src/project-file/project-import';
import { Folders } from './folders';

const LAMP = { 'fluidcad.json': '{ "engine": "0.0.42" }\n', 'lamp.part.js': '\uFEFFlamp\r\n', 'packages/@acme/kit/1.0.0/manifest.json': '{}' };

async function fileOf(folder: string, files: Record<string, string | null>, name = 'Lamp.zip'): Promise<string> {
  const zip = new JSZip();
  Object.entries(files).forEach(([file, content]) => (content === null ? zip.file(`${file}/`, null, { dir: true }) : zip.file(file, content, { createFolders: false })));
  const place = path.join(folder, name);
  fs.writeFileSync(place, await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }));
  return place;
}

const unpack = async (file: string, target: string, options = {}) => (await ProjectImport.open(file)).unpackTo(target, options);

afterEach(() => vi.restoreAllMocks());

describe('opening a project file', () => {
  it('makes a folder of it, bytes, empty folders and pinned engine as they are', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, { ...LAMP, drawings: null });
    const steps: [number, number][] = [];
    await unpack(file, path.join(folder, 'Lamp'), { onWritten: (written: number, total: number) => steps.push([written, total]) });
    const made = Folders.read(path.join(folder, 'Lamp'));
    expect(made['drawings']).toBeNull();
    Object.entries(LAMP).forEach(([name, content]) => expect(made[name], name).toEqual(Buffer.from(content)));
    expect(steps).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(fs.readdirSync(folder).sort()).toEqual(['Lamp', 'Lamp.zip']);
  });

  it('refuses what is no project before anything is asked or written', async () => {
    const folder = Folders.make();
    fs.writeFileSync(path.join(folder, 'letter.zip'), 'Dear all');
    await expect(ProjectImport.open(path.join(folder, 'letter.zip'))).rejects.toThrow('“letter.zip” is not a ZIP file, or it is damaged.');
    for (const files of [{ 'notes.txt': 'x' }, { 'Photos/1.jpg': 'x', 'Photos/2.jpg': 'y' }]) {
      await expect(ProjectImport.open(await fileOf(folder, files))).rejects.toThrow('There is no FluidCAD project in “Lamp.zip”: it has no model file at its top.');
    }
    await expect(ProjectImport.open(await fileOf(folder, { ...LAMP, '../out.js': 'x' }))).rejects.toThrow('it has files that do not belong inside a project');
    await expect(ProjectImport.open(path.join(folder, 'gone.zip'))).rejects.toThrow('“gone.zip” could not be read. It is no longer there.');
    expect(fs.readdirSync(folder).sort()).toEqual(['Lamp.zip', 'letter.zip']);
  });

  it('refuses one that is larger than a project file can be, without reading it', async () => {
    const folder = Folders.make();
    const file = path.join(folder, 'huge.zip');
    fs.writeFileSync(file, '');
    fs.truncateSync(file, 2 ** 31);
    await expect(ProjectImport.open(file)).rejects.toThrow('“huge.zip” is too large: the ZIP file of a project holds up to 2 GB in 65,534 files.');
  });

  it('refuses names Windows cannot have, on Windows only', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, { ...LAMP, 'parts/aux.js': 'x', 'a?.js': 'x', 'end.': null });
    await expect(ProjectImport.open(file, 'win32')).rejects.toThrow('names Windows does not allow: parts/aux.js, a?.js, end.. Rename them');
    await expect(ProjectImport.open(file, 'linux')).resolves.toBeInstanceOf(ProjectImport);
    await expect(ProjectImport.open(await fileOf(folder, LAMP), 'win32')).resolves.toBeInstanceOf(ProjectImport);
  });

  it('refuses names that are one to the disk, only where they are', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, { ...LAMP, 'Parts/a.js': '1', 'parts/b.js': '2' });
    await unpack(file, path.join(folder, 'Exact'));
    expect(fs.readdirSync(path.join(folder, 'Exact')).filter((name) => /parts/i.test(name))).toHaveLength(2);

    const exists = fs.existsSync;
    vi.spyOn(fs, 'existsSync').mockImplementation((place) => /FLUIDCAD-UNPACKING/.test(String(place)) || exists(place));
    await expect(unpack(file, path.join(folder, 'Lamp'))).rejects.toThrow('names this disk takes for one: Parts and parts.');
    expect(fs.readdirSync(folder).sort()).toEqual(['Exact', 'Lamp.zip']);
  });

  it('finds damage in any file before it writes the first', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, { ...LAMP, 'z.js': 'intact as can be' });
    const bytes = fs.readFileSync(file);
    bytes.write('broken', bytes.indexOf('intact'), 'latin1');
    fs.writeFileSync(file, bytes);
    const mkdir = vi.spyOn(fs.promises, 'mkdir');
    await expect(unpack(file, path.join(folder, 'Lamp'))).rejects.toThrow('“Lamp.zip” is damaged. Download or copy it again.');
    expect(mkdir).not.toHaveBeenCalled();
    expect(fs.readdirSync(folder)).toEqual(['Lamp.zip']);
  });

  it('leaves nothing when the disk is full halfway', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, LAMP);
    const write = fs.promises.writeFile;
    let writes = 0;
    vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...args) => {
      if (++writes === 2) {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      }
      return write(...args);
    });
    await expect(unpack(file, path.join(folder, 'Lamp'))).rejects.toThrow(`“Lamp.zip” could not be unpacked in ${folder}. There is no room left on the disk.`);
    expect(fs.readdirSync(folder)).toEqual(['Lamp.zip']);
  });

  it('leaves nothing when it is cancelled halfway, at once', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, LAMP);
    const abort = new AbortController();
    const onWritten = () => {
      abort.abort();
      expect(fs.readdirSync(folder)).toEqual(['Lamp.zip']);
    };
    await expect(unpack(file, path.join(folder, 'Lamp'), { signal: abort.signal, onWritten })).rejects.toThrow(/abort/i);
    expect(fs.readdirSync(folder)).toEqual(['Lamp.zip']);
  });

  it('never puts anything into what has the name already, a link that leads nowhere included', async () => {
    const folder = Folders.make();
    const file = await fileOf(folder, LAMP);
    fs.mkdirSync(path.join(folder, 'Lamp'));
    fs.symlinkSync(path.join(folder, 'elsewhere'), path.join(folder, 'Link'));
    for (const name of ['Lamp', 'Link']) {
      await expect(unpack(file, path.join(folder, name))).rejects.toThrow('was made by another program in the meantime');
    }
    expect(fs.readdirSync(folder).sort()).toEqual(['Lamp', 'Lamp.zip', 'Link']);
    expect(fs.readdirSync(path.join(folder, 'Lamp'))).toEqual([]);
  });
});
