import { ago } from './format';
import type { StartProject } from './host';

type Stored = NonNullable<StartProject['stored']>;

/**
 * What the page says of the copy a user has of a project that is only in the
 * browser: on its card, and before it is deleted.
 */
export class StoredCopy {
  /** `isAtRisk`: there is work that no downloaded file has. */
  static line({ downloadedAt, hasUndownloadedWork }: Stored): { text: string; title: string; isAtRisk: boolean } {
    if (hasUndownloadedWork) {
      return {
        text: downloadedAt === null ? 'Not downloaded yet' : 'Changes not downloaded',
        title: `${downloadedAt === null ? 'This project was never downloaded.' : `${ago('Last downloaded', downloadedAt)}.`} Your work since is only in this browser.`,
        isAtRisk: true,
      };
    }
    return {
      text: downloadedAt === null ? 'Not downloaded yet' : ago('Downloaded', downloadedAt),
      title: downloadedAt === null ? 'There is no work in it yet.' : 'The file you have holds all of it.',
      isAtRisk: false,
    };
  }

  /** What deleting the project loses. */
  static loss({ downloadedAt, hasUndownloadedWork }: Stored): string {
    if (downloadedAt === null) {
      return 'It was never downloaded, so nothing of it will be left.';
    }
    const downloaded = ago('', downloadedAt).trim();
    return hasUndownloadedWork
      ? `The file you last downloaded, ${downloaded}, does not have your latest changes. They will be lost.`
      : `The file you downloaded ${downloaded} is then the only copy.`;
  }
}
