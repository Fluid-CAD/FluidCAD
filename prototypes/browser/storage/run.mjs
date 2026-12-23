// node run.mjs <part>...                       ENGINES=chromium,firefox narrows the engines
// node run.mjs --webkit-container <part>...    WebKit with a profile on disk, inside Playwright's image
import { storageFacts } from './lib/facts.mjs';
import { foreignArchives } from './lib/foreign-archives.mjs';
import { installedFirefox } from './lib/installed-firefox.mjs';
import { folderConflicts, folderCrash, folderGrants, folderTimes, folderWrites } from './lib/folder.mjs';
import { webKitGtkFacts } from './lib/installed-webkitgtk.mjs';
import { observerLimit, observerRecords, observerScale, watcherConvergence } from './lib/observer.mjs';
import { manual } from './lib/manual.mjs';
import { opfsTimes, projectFile } from './lib/opfs.mjs';
import { picker } from './lib/picker.mjs';
import { safeBrowsing } from './lib/safe-browsing.mjs';
import { tabs } from './lib/tabs.mjs';
import { runInContainer } from './lib/webkit-container.mjs';

const PARTS = {
  'opfs-small': () => opfsTimes('small'),
  'opfs-packages': () => opfsTimes('packages'),
  'opfs-asset': () => opfsTimes('asset'),
  'project-file-small': () => projectFile('small'),
  'project-file-packages': () => projectFile('packages'),
  'project-file-asset': () => projectFile('asset'),
  'foreign-archives': foreignArchives,
  facts: storageFacts,
  'installed-firefox': installedFirefox,
  'webkitgtk-facts': webKitGtkFacts,
  'folder-times': folderTimes,
  'safe-browsing': safeBrowsing,
  'folder-writes': folderWrites,
  'folder-crash': folderCrash,
  'folder-conflicts': folderConflicts,
  'folder-grants': folderGrants,
  picker,
  'observer-records': observerRecords,
  watcher: watcherConvergence,
  'observer-scale': observerScale,
  'observer-limit': observerLimit,
  tabs,
  manual,
};

const inContainer = process.argv[2] === '--webkit-container';
const asked = process.argv.slice(inContainer ? 3 : 2);
if (asked.length === 0 || asked.some((part) => !PARTS[part])) {
  console.log(`Parts: ${Object.keys(PARTS).join(', ')}`);
  process.exit(asked.length === 0 ? 0 : 1);
}
if (inContainer) {
  process.exit(runInContainer(asked));
}
for (const part of asked) {
  await PARTS[part]();
}
process.exit(0);
