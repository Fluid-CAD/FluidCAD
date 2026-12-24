import fs from 'fs';
import { setTimeout as sleep } from 'timers/promises';

/** What a project file cannot be opened or made for, in words for the user. */
export class ProjectFileError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProjectFileError';
  }
}

/** Another program may look into what was just written, a virus scanner for one, and Windows lets nobody move it for that long. */
const MOVE_ATTEMPTS = 8;
const MOVE_PAUSE_MS = 100;

const PROBLEMS: Record<string, string> = {
  ENOSPC: 'There is no room left on the disk',
  EDQUOT: 'There is no room left for your files on this disk',
  EACCES: 'You are not allowed to use it',
  EPERM: 'You are not allowed to use it, or another program is using it',
  EBUSY: 'Another program is using it',
  EROFS: 'The disk is read-only',
  ENOENT: 'It is no longer there',
  ENAMETOOLONG: 'A name in it is too long for this disk',
};

export class Disk {
  /** `error` about `subject`, for the user; one that is ours already stays as it is. */
  static worded(error: unknown, subject: string): Error {
    if (error instanceof ProjectFileError || (error as Error)?.name === 'AbortError') {
      return error as Error;
    }
    const { code, message } = error as NodeJS.ErrnoException;
    return new ProjectFileError(`${subject} ${PROBLEMS[code ?? ''] ?? message}.`, { cause: error });
  }

  /** Renames, as soon as other programs let it. In one go, so that nothing here can discard what is being moved. */
  static async move(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        fs.renameSync(from, to);
        return;
      } catch (error) {
        const mayPass = process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '');
        if (!mayPass || attempt === MOVE_ATTEMPTS) {
          throw error;
        }
        await sleep(MOVE_PAUSE_MS * attempt);
      }
    }
  }

  /** Whether anything has this name, a link that leads nowhere included. */
  static isTaken(place: string): boolean {
    try {
      fs.lstatSync(place);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  }

  /** Removes something of ours, at once: the app may be about to quit. */
  static discard(place: string): void {
    try {
      fs.rmSync(place, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // It has a name that says what it is, and nothing takes it for a project.
    }
  }
}
