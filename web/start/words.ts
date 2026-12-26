import { ProjectTooLargeError } from '../../server/src/project-store/directory-files.ts';
import { ProjectArchiveError } from '../../server/src/project-store/project-archive.ts';
import type { StorageRefusal } from '../../server/src/project-store/stored-projects.ts';
import { ProjectInUseError } from '../../server/src/project-store/writer-lock.ts';
import type { Question, StartProjectList } from '../../ui/src/start/host';
import { Refusal } from '../../ui/src/start/problem';
import { FolderNotEmptyError } from './project-folder.ts';

/** What the start page tells the user in a browser, in one place. */
export class Words {
  static unavailable(reason: StorageRefusal): StartProjectList['unavailable'] {
    return reason === 'refused'
      ? {
          title: 'This window cannot keep projects',
          text: 'Your browser gives a page no storage in a private window, or when site data is blocked. Open this page in a normal window, or allow site data for it.',
        }
      : {
          title: 'This browser cannot keep projects',
          text: 'It lacks the file storage FluidCAD needs. Update your browser (Safari has it from version 26), use a current Chrome, Edge or Firefox, or get the FluidCAD desktop app.',
        };
  }

  /** `error`, from doing something with `name`, for the user; one that is not foreseen stays what it is. */
  static of(error: unknown, name: string): unknown {
    const text = Words.textOf(error, name);
    return text === null ? error : new Refusal(text, { cause: error });
  }

  private static textOf(error: unknown, name: string): string | null {
    if (error instanceof ProjectInUseError) {
      return `“${name}” is open in another tab. Close it there first.`;
    }
    if (error instanceof ProjectTooLargeError) {
      return `“${name}” is too large for a browser. The desktop app can open it.`;
    }
    if (error instanceof FolderNotEmptyError) {
      return `“${name}” already has other files in it (${Words.some(error.paths)}). Pick an empty folder, or make a new one.`;
    }
    if (error instanceof ProjectArchiveError) {
      switch (error.code) {
        case 'not-a-zip':
          return `“${name}” is not a ZIP file, or it is damaged.`;
        case 'unsafe-path':
          return `“${name}” was not opened: it has files that do not belong inside a project.`;
        case 'too-large':
          return `“${name}” is too large for a browser. The desktop app can open it.`;
        case 'damaged':
          return `“${name}” is damaged. Download or copy it again.`;
        case 'empty':
          return `“${name}” has no files in it.`;
        case 'in-the-way':
          return `There are other files of these names: ${Words.some(error.paths)}.`;
      }
    }
    switch ((error as DOMException | null)?.name) {
      case 'QuotaExceededError':
        return `There is no room left for “${name}”. Free some disk space, or download and delete projects you no longer need here.`;
      case 'NotAllowedError':
      case 'SecurityError':
        return `The browser was not allowed to use “${name}”. Try again, and allow it when the browser asks.`;
      case 'NoModificationAllowedError':
        return `“${name}” cannot be written to. Check that it is not read-only or used by another program.`;
      default:
        return null;
    }
  }

  private static some(paths: string[]): string {
    return `${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ', …' : ''}`;
  }

  static notAProjectFile(name: string): Refusal {
    return new Refusal(`There is no FluidCAD project in “${name}”: it has no model file at its top.`);
  }

  static notAProjectFolder(name: string, isEmpty: boolean): Refusal {
    return new Refusal(isEmpty
      ? `“${name}” is empty. New Project sets a project up in an empty folder.`
      : `“${name}” is not a FluidCAD project: it has no model file at its top. Pick the folder that holds the model files.`);
  }

  static newNeedsEmptyFolder(name: string): Refusal {
    return new Refusal(`“${name}” is not empty. A new project needs an empty folder: pick another one, or make one in the dialog.`);
  }

  static tooNew(name: string, pin: string, latest: string): Refusal {
    return new Refusal(`“${name}” was made with FluidCAD ${pin}, and the newest version here is ${latest}. Open it with the desktop app, or here once this site is updated.`);
  }

  static sampleNotLoaded(title: string, cause: unknown): Refusal {
    return new Refusal(`“${title}” could not be loaded. Check your internet connection, then try again.`, { cause });
  }

  static notMoved(name: string): Refusal {
    return new Refusal(`“${name}” stays with its version: its fluidcad.json could not be saved.`);
  }

  static brokenConfig(name: string): Refusal {
    return new Refusal(`The fluidcad.json of “${name}” is not valid JSON. Repair it before the project is moved to another version.`);
  }

  static alreadyAProject(name: string): Question {
    return { title: 'This folder already holds a FluidCAD project', text: `Open “${name}” instead?`, action: 'Open project' };
  }

  static folderGone(name: string): Question {
    return {
      title: `“${name}” was not found`,
      text: 'The folder was moved, renamed or deleted, or its drive is not connected. If you know where it is, Open Project opens it from there. Removing it from the recent projects deletes nothing.',
      action: 'Remove from recent',
    };
  }

  static folderForFile(name: string): Question {
    return {
      title: `Where should “${name}” go?`,
      text: 'Pick an empty folder, or make a new one in the dialog. The files of the project are put in it, and it opens from there.',
      action: 'Choose folder',
    };
  }

  static moveEngine(name: string, pin: string, version: string): Question {
    return {
      title: `Open with FluidCAD ${version}?`,
      text: `“${name}” is pinned to FluidCAD ${pin}, which is not available here. It can be moved to ${version} for good.\n\nIts models may come out different, and this page cannot compare them. The desktop app can, before you move it.`,
      action: `Move to ${version}`,
    };
  }

  /** HTML, as the page's notices are. */
  static readonly NOT_PERSISTENT =
    '<p>Your browser may remove the projects stored in it when space runs low, or when you have not been here for some time. Download the ones you want to keep.</p>';
}
