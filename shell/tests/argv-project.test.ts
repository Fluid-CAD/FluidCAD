import path from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it } from 'vitest';
import { projectFromArgv } from '../src/argv-project';
import { Folders } from './project-file/folders';

const APP = '/opt/FluidCAD/resources/app.asar';
const EXEC = '/opt/FluidCAD/fluidcad-desktop';

describe('the project of a command line', () => {
  const cwd = () => Folders.write(Folders.make(), { 'cad/lamp/lamp.part.js': 'x' });
  const from = (folder: string, ...args: string[]) => projectFromArgv([EXEC, ...args], { appPath: APP, execPath: EXEC, cwd: folder });

  it('is that of a folder or of a file in it, by its path, a relative one or an address', () => {
    const folder = cwd();
    const lamp = path.join(folder, 'cad/lamp');
    const file = path.join(lamp, 'lamp.part.js');
    for (const arg of [lamp, file, 'cad/lamp', 'cad/lamp/lamp.part.js', pathToFileURL(file).href]) {
      expect(from(folder, arg), arg).toBe(lamp);
    }
  });

  it('is never of a switch, the app itself, or what is not there', () => {
    const folder = cwd();
    expect(from(folder, '--inspect', APP, EXEC, 'gone.part.js')).toBeNull();
    expect(from(folder, '--allow-file-access', APP, 'cad/lamp')).toBe(path.join(folder, 'cad/lamp'));
    expect(from(folder)).toBeNull();
  });
});
