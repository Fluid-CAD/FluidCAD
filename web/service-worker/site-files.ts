/**
 * What the build writes beside the start page and into each version's folder
 * ({@link SITE_FILES}), for the service worker to know a whole copy from half
 * a one. The worker is always the newest release's and the folders are of
 * every release there was, so nothing here ever changes its meaning.
 */
export interface SiteFiles {
  /** Made from the contents: another build has another one, of the same version too. */
  build: string;
  /** The size of each file in bytes, by its path from the folder; of a page null, as a server may write into it. The page of a folder is at the folder's own path, the empty one for the first. */
  files: Record<string, number | null>;
}

export const SITE_FILES = 'files.json';

/** At the root of the site. */
export const SERVICE_WORKER = 'service-worker.js';

/** What a page of the site, of any release, says to the service worker, with a port to be answered at. */
export type ToServiceWorker =
  /** Keep a whole copy of `folder`, a version's or the start page's own, which is the empty name. Answered with {@link CopyState}. */
  | { type: 'keep'; folder: string }
  /** The versions the user's projects are pinned to, all of them. */
  | { type: 'pins'; versions: string[] }
  /** The projects need the space: give up every copy no tab is using. Answered with `true`. */
  | { type: 'make-room' };

export type CopyState =
  | 'whole'
  /** There is more to come: ask again. */
  | 'part'
  /** The site was not reached, or did not give a file as it should. */
  | 'failed'
  /** The browser has no room for it. */
  | 'full';
