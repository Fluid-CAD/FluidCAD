import path from 'path';
import { inspectFolder, isValidFolderName } from '../../../launcher/src/projects/scaffold';
import { Disk } from './disk';

export type PlaceAnswer = 'other-name' | 'open-existing' | 'cancel';

/** A native message box, described. `answers[i]` is what pressing `buttons[i]` means; the last one is Cancel. */
export type PlaceQuestion = {
  message: string;
  detail: string;
  buttons: string[];
  answers: PlaceAnswer[];
};

/** Which folder a project from a file becomes, in the one the user picked. */
export class ProjectPlace {
  /** The folder of a project called `name`, or the next best where no folder can be called that. */
  static folderNameOf(name: string): string {
    const possible = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '');
    return isValidFolderName(possible) ? possible : 'Project';
  }

  /** "Lamp", or the first of "Lamp 2", "Lamp 3"… that nothing in `parent` is called. */
  static freeIn(parent: string, folderName: string): string {
    let place = path.join(parent, folderName);
    for (let number = 2; Disk.isTaken(place); number++) {
      place = path.join(parent, `${folderName} ${number}`);
    }
    return place;
  }

  /** What to ask when something is called that already. */
  static question(taken: string, free: string): PlaceQuestion {
    const name = path.basename(taken);
    const isProject = inspectFolder(taken) === 'project';
    return {
      message: isProject ? `There is already a project “${name}” in this folder.` : `There is already a “${name}” in this folder.`,
      detail: `${taken}\n\nIt stays as it is. The project file can go into a new folder “${path.basename(free)}” beside it.`,
      buttons: [`Use “${path.basename(free)}”`, ...(isProject ? ['Open existing project'] : []), 'Cancel'],
      answers: ['other-name', ...(isProject ? ['open-existing' as const] : []), 'cancel'],
    };
  }
}
