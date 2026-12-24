import { dialog, type BrowserWindow } from 'electron';
import path from 'path';
import { ProjectArchive } from '../../../server/src/project-store/project-archive';
import { inLastDirectory, rememberDirectory } from '../dialog-directory';
import { messageBox, report } from '../message-box';
import { ProjectExport } from './project-export';
import { ProjectImport } from './project-import';
import { ProjectPlace } from './project-place';

const EXTENSION = ProjectArchive.EXTENSION.slice(1);

export type ProjectFileChoice =
  /** Unpack the project file into this folder, which does not exist, then open it. */
  | { path: string; unpack: string }
  /** The user chose to open the project that has the folder's name. */
  | { path: string };

/** The native dialogs a project file is opened and exported with. */
export class ProjectFileDialogs {
  /** Which project file to open; null when the user picks none. */
  static async pickFile(parent: BrowserWindow | null): Promise<string | null> {
    const options = inLastDirectory<Electron.OpenDialogOptions>({
      title: 'Open a FluidCAD project file',
      buttonLabel: 'Open project file',
      properties: ['openFile'],
      filters: [{ name: 'FluidCAD project file', extensions: [EXTENSION, 'zip'] }],
    });
    const picked = await ProjectFileDialogs.open(parent, options);
    const file = picked.canceled ? null : picked.filePaths[0] ?? null;
    rememberDirectory(file);
    return file;
  }

  /**
   * Where the project of `file` goes: the user picks a folder, and the project
   * becomes one of its own in it. Null when they pick none, or when the file
   * is none to open, which they are told first.
   */
  static async choosePlace(parent: BrowserWindow | null, file: string): Promise<ProjectFileChoice | null> {
    try {
      await ProjectImport.open(file);
    } catch (error) {
      await report(parent, 'The project file could not be opened.', (error as Error).message);
      return null;
    }
    const folderName = ProjectPlace.folderNameOf(ProjectImport.nameOf(file));
    const folder = await ProjectFileDialogs.pickFolder(parent, folderName);
    if (folder === null) {
      return null;
    }
    const wanted = path.join(folder, folderName);
    const free = ProjectPlace.freeIn(folder, folderName);
    rememberDirectory(wanted);
    if (free === wanted) {
      return { path: wanted, unpack: file };
    }
    const { answers, ...question } = ProjectPlace.question(wanted, free);
    const { response } = await messageBox(parent, { type: 'question', ...question, defaultId: 0, cancelId: answers.length - 1, noLink: true });
    switch (answers[response]) {
      case 'other-name':
        return { path: free, unpack: file };
      case 'open-existing':
        return { path: wanted };
      default:
        return null;
    }
  }

  private static async pickFolder(parent: BrowserWindow | null, folderName: string): Promise<string | null> {
    const options = inLastDirectory<Electron.OpenDialogOptions>({
      title: `Choose where to put the project folder “${folderName}”`,
      message: `Choose where to put the project. FluidCAD makes a folder “${folderName}” there.`,
      buttonLabel: 'Put project here',
      properties: ['openDirectory', 'createDirectory'],
    });
    const picked = await ProjectFileDialogs.open(parent, options);
    return picked.canceled || !picked.filePaths[0] ? null : path.resolve(picked.filePaths[0]);
  }

  private static open(parent: BrowserWindow | null, options: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> {
    return parent && !parent.isDestroyed() ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
  }

  /** Where the project file of the project at `root` goes; null when the user cancels. */
  static async pickExport(parent: BrowserWindow | null, root: string): Promise<string | null> {
    const options = inLastDirectory<Electron.SaveDialogOptions>({
      title: 'Export project file',
      buttonLabel: 'Export',
      defaultPath: ProjectExport.fileNameOf(root),
      filters: [{ name: 'FluidCAD project file', extensions: [EXTENSION] }],
    });
    const picked = parent && !parent.isDestroyed() ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    const file = picked.canceled || !picked.filePath ? null : picked.filePath;
    rememberDirectory(file);
    return file;
  }
}
