import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectFromArgv } from '../src/argv-project';

const APP = '/opt/FluidCAD/resources/app.asar';
const EXEC = '/opt/FluidCAD/fluidcad-desktop';

describe('the project of a command line', () => {
  let folder: string;
  let lamp: string;
  let file: string;

  beforeEach(() => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-argv-')));
    lamp = path.join(folder, 'cad/my lamp');
    file = path.join(lamp, 'lamp.part.js');
    fs.mkdirSync(lamp, { recursive: true });
    fs.writeFileSync(file, '');
  });

  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  const from = (...args: string[]) => projectFromArgv([EXEC, ...args], { appPath: APP, execPath: EXEC, cwd: folder });

  it('is that of a folder or of a file in it, by its path, a relative one or an address', () => {
    for (const arg of [lamp, file, 'cad/my lamp', './cad/my lamp/lamp.part.js', pathToFileURL(lamp).href, pathToFileURL(file).href]) {
      expect(from(arg), arg).toBe(lamp);
    }
  });

  it('is never of a switch, the app itself, or what is not there', () => {
    expect(from('--inspect', APP, EXEC, 'gone.part.js', 'file://elsewhere/lamp.part.js')).toBeNull();
    expect(from('--allow-file-access', APP, 'cad/my lamp')).toBe(lamp);
    expect(from()).toBeNull();
  });
});
