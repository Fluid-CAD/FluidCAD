import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectFileDialogs } from '../../src/project-file/project-file-dialogs';
import { ProjectExport } from '../../src/project-file/project-export';
import { Folders } from './folders';

const dialog = vi.hoisted(() => ({ showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), showMessageBox: vi.fn() }));
vi.mock('electron', () => ({ dialog }));

const picks = (...filePaths: string[]) => dialog.showOpenDialog.mockResolvedValueOnce({ canceled: filePaths.length === 0, filePaths });
const presses = (label: string) =>
  dialog.showMessageBox.mockImplementationOnce(async ({ buttons }: { buttons: string[] }) => ({ response: buttons.indexOf(label) }));

async function lampFile(): Promise<string> {
  const folder = Folders.make();
  const file = path.join(folder, 'Lamp.fluidproj');
  await ProjectExport.write(Folders.write(Folders.make(), { 'a.part.js': 'a' }), file);
  return file;
}

beforeEach(() => Object.values(dialog).forEach((method) => method.mockReset()));

describe('the dialogs of a project file', () => {
  it('ask where the project goes, and start there the next time', async () => {
    const file = await lampFile();
    const place = Folders.make();
    picks(place);
    expect(await ProjectFileDialogs.choosePlace(null, file)).toEqual({ path: path.join(place, 'Lamp'), unpack: file });
    expect(dialog.showOpenDialog.mock.calls[0][0].title).toBe('Choose where to put the project folder “Lamp”');
    picks();
    expect(await ProjectFileDialogs.pickFile(null)).toBeNull();
    expect(dialog.showOpenDialog.mock.calls[1][0].defaultPath).toBe(place);
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: '' });
    expect(await ProjectFileDialogs.pickExport(null, '/cad/Vase')).toBeNull();
    expect(dialog.showSaveDialog.mock.calls[0][0].defaultPath).toBe(path.join(place, 'Vase.fluidproj'));
  });

  it('never choose a folder that is there, unless to open it as it is', async () => {
    const file = await lampFile();
    const place = Folders.write(Folders.make(), { 'Lamp/b.part.js': 'b' });
    const answer = async (label: string) => {
      picks(place);
      presses(label);
      return ProjectFileDialogs.choosePlace(null, file);
    };
    expect(await answer('Use “Lamp 2”')).toEqual({ path: path.join(place, 'Lamp 2'), unpack: file });
    expect(await answer('Open existing project')).toEqual({ path: path.join(place, 'Lamp') });
    expect(await answer('Cancel')).toBeNull();
  });

  it('say what is wrong with a file before they ask for a folder', async () => {
    const folder = Folders.write(Folders.make(), { 'letter.fluidproj': 'Dear all' });
    dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    expect(await ProjectFileDialogs.choosePlace(null, path.join(folder, 'letter.fluidproj'))).toBeNull();
    expect(dialog.showMessageBox.mock.calls[0][0].detail).toContain('is not a project file');
    expect(dialog.showOpenDialog).not.toHaveBeenCalled();
  });
});
