import path from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it } from 'vitest';
import { osTargetFromArgv, osTargetOf } from '../src/os-target';
import { Folders } from './project-file/folders';

const APP = '/opt/FluidCAD/resources/app.asar';
const EXEC = '/opt/FluidCAD/fluidcad-desktop';

function disk() {
  const cwd = Folders.write(Folders.make(), { 'cad/lamp/lamp.part.js': 'x', 'Lamp No 1.fluidproj': 'x', 'folder.fluidproj/a.part.js': 'x' });
  const from = (...args: string[]) => osTargetFromArgv([EXEC, ...args], { appPath: APP, execPath: EXEC, cwd });
  return { cwd, from, at: (...names: string[]) => path.join(cwd, ...names) };
}

describe('what the operating system asks to open', () => {
  it('is a project file, by its path, a relative one or an address', () => {
    const { from, at } = disk();
    const file = { kind: 'project-file', path: at('Lamp No 1.fluidproj') };
    expect(from(file.path)).toEqual(file);
    expect(from('Lamp No 1.fluidproj')).toEqual(file);
    expect(from(pathToFileURL(file.path).href)).toEqual(file);
    expect(osTargetOf(file.path)).toEqual(file);
  });

  it('is the project of a folder, or of a file in it, as before', () => {
    const { from, at } = disk();
    const project = { kind: 'project', path: at('cad/lamp') };
    expect(from(at('cad/lamp'))).toEqual(project);
    expect(from(at('cad/lamp/lamp.part.js'))).toEqual(project);
    expect(from(pathToFileURL(at('cad/lamp/lamp.part.js')).href)).toEqual(project);
    expect(from(at('folder.fluidproj'))).toEqual({ kind: 'project', path: at('folder.fluidproj') });
  });

  it('is never a switch, the app itself, or what is not there', () => {
    const { from, at } = disk();
    expect(from('--inspect', APP, EXEC, at('gone.fluidproj'))).toBeNull();
    expect(from('--allow-file-access', APP, at('Lamp No 1.fluidproj'))).toMatchObject({ kind: 'project-file' });
    expect(osTargetFromArgv([EXEC], { appPath: APP, execPath: EXEC, cwd: at() })).toBeNull();
  });
});
