import { ProjectTooLargeError } from '../../server/src/project-store/directory-files.ts';
import type { FailureReason, StoreState } from '../../server/src/project-store/store-state.ts';
import type { StorageRefusal } from '../../server/src/project-store/stored-projects.ts';
import type { KeepingState } from '../../ui/src/project/kept-project';
import type { PageMessageContent } from '../../ui/src/project/page-message';
import { Words } from '../start/words.ts';

type Message = Omit<PageMessageContent, 'actions'>;

/** What an open project tells the user of how it is kept, in one place. */
export class KeepingWords {
  /** After the file's name. */
  static whyNotStored(reason: FailureReason, message: string): string {
    switch (reason) {
      case 'conflict':
        return 'another program changed it, so your version was not saved.';
      case 'quota':
        return 'there is no room left. Free some disk space.';
      case 'locked':
        return 'it is read-only, or another program is using it.';
      case 'refused':
        return 'the browser refused to write it.';
      case 'name':
        return 'the browser cannot write a file with this name. Rename it.';
      case 'in-the-way':
        return 'there is a folder where the file goes, or a file where its folder goes.';
      default:
        return `it could not be written (${message.replace(/\.$/, '')}).`;
    }
  }

  static blocked(blocked: StoreState['blocked'], folder: string): KeepingState['blocked'] {
    switch (blocked) {
      case 'permission':
        return { why: `The browser no longer lets this page save to the folder “${folder}”.`, action: 'Allow again' };
      case 'folder-gone':
        return { why: `The folder “${folder}” is not there. It was moved, renamed or deleted, or its drive is not connected. What you change now is only in this tab.`, action: 'Look again' };
      default:
        return null;
    }
  }

  static unknown(): Message {
    return { title: 'This project is not in this browser', text: 'It was deleted, or it belongs to another browser or computer. The start page lists the ones that are here.' };
  }

  static unavailable(reason: StorageRefusal): Message {
    return Words.unavailable(reason);
  }

  static notAllowed(name: string): Message {
    return { title: `Allow access to “${name}”`, text: 'The project is a folder on this computer. Your browser asks again before a page may read it and save to it.' };
  }

  static openElsewhere(name: string): Message {
    return { title: `“${name}” is open in another tab`, text: 'A project is open in one tab at a time, so that nothing is overwritten. Opening it here closes it there, once that tab has saved what it has.' };
  }

  static moveEngine(name: string, pin: string, version: string): Message & { action: string } {
    return Words.moveEngine(name, pin, version);
  }

  static tooNew(name: string, pin: string, latest: string): Message {
    return { title: `“${name}” needs a newer FluidCAD`, text: Words.tooNew(name, pin, latest).message };
  }

  static versionsUnknown(name: string, pin: string, own: string): Message {
    return {
      title: `“${name}” is pinned to FluidCAD ${pin}`,
      text: `This page is FluidCAD ${own}, and could not find out whether ${pin} is here too. You may be offline. Nothing in the project was changed.`,
    };
  }

  static takenOver(name: string, unsaved: string[]): Message {
    return {
      title: `“${name}” is open in another tab now`,
      text: unsaved.length === 0
        ? 'This tab no longer shows or saves it. Unsaved text went along.'
        : `This tab no longer saves it, and could not save these before:\n${unsaved.slice(0, 8).join('\n')}${unsaved.length > 8 ? '\n…' : ''}\n\nDownload the project as this tab has it, or they are lost when you leave.`,
    };
  }

  static didNotOpen(name: string, folder: string | null, error: unknown): Message {
    const { name: kind, message } = error as Error;
    if (error instanceof ProjectTooLargeError) {
      return { title: `“${name}” is too large for a browser`, text: 'The desktop app can open it.', detail: message };
    }
    if (kind === 'NotFoundError' && folder !== null) {
      return { title: `The folder “${folder}” was not found`, text: 'It was moved, renamed or deleted, or its drive is not connected. If you know where it is, open it from there on the start page.' };
    }
    return { title: `“${name}” could not be opened`, text: 'Nothing in it was changed.', detail: message };
  }
}
