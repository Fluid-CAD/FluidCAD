import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ProjectPlace } from '../../src/project-file/project-place';
import { Folders } from './folders';

describe('where a project from a file goes', () => {
  it('is a folder with its name, or as near as a folder comes to it', () => {
    const names = ['Lamp', 'Lamp: v2', '.hidden', 'Ends with. ', 'con', '..', ''];
    expect(names.map((name) => ProjectPlace.folderNameOf(name))).toEqual(['Lamp', 'Lamp- v2', 'hidden', 'Ends with', 'Project', 'Project', 'Project']);
  });

  it('is the first name nothing has, links that lead nowhere included', () => {
    const folder = Folders.write(Folders.make(), { 'Lamp/a.part.js': 'a' });
    fs.symlinkSync(path.join(folder, 'nowhere'), path.join(folder, 'Lamp 2'));
    expect(ProjectPlace.freeIn(folder, 'Lamp')).toBe(path.join(folder, 'Lamp 3'));
    expect(ProjectPlace.freeIn(folder, 'Vase')).toBe(path.join(folder, 'Vase'));
  });

  it('offers the project that is there only when it is one', () => {
    const folder = Folders.write(Folders.make(), { 'Lamp/a.part.js': 'a', 'Notes/a.txt': 'a', File: 'x' });
    const ask = (name: string) => ProjectPlace.question(path.join(folder, name), path.join(folder, `${name} 2`));
    expect(ask('Lamp')).toMatchObject({
      message: 'There is already a project “Lamp” in this folder.',
      buttons: ['Use “Lamp 2”', 'Open existing project', 'Cancel'],
      answers: ['other-name', 'open-existing', 'cancel'],
    });
    for (const name of ['Notes', 'File']) {
      expect(ask(name)).toMatchObject({ message: `There is already a “${name}” in this folder.`, answers: ['other-name', 'cancel'] });
    }
  });
});
