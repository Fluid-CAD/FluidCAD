import { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { PickedFolders } from '../../server/src/project-store/picked-folders.ts';
import { ProjectDrafts } from '../../server/src/project-store/project-drafts.ts';
import { ProjectThumbnails } from '../../server/src/project-store/project-thumbnails.ts';
import { StorageUnavailableError, StoredProjects } from '../../server/src/project-store/stored-projects.ts';
import { StartScreen } from '../../ui/src/start/start-screen';
import { SampleAddresses } from '../samples/catalog.ts';
import { UsageCollector } from '../usage/usage-collector.ts';
import { UsageNote } from '../usage/usage-note.ts';
import { UsageReporter } from '../usage/usage-reporter.ts';
import { EarlyTheme } from './early-theme.ts';
import { EngineVersions } from './engine-versions.ts';
import { OfflineCopy } from './offline-copy.ts';
import { saveFile } from './save-file.ts';
import { WebStartHost } from './web-start-host.ts';

/** The versions of the app the site has, which the build fills in. */
declare const FLUIDCAD_VERSIONS: string[];

/** The folder picker, which TypeScript's DOM library lacks: only Chromium has it. */
type DirectoryPicker = (options: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<FileSystemDirectoryHandle>;

/**
 * The start page of the web app, a static file at the root of its site: the
 * start screen, with a host that runs in the page. What the browser can do is
 * found out by asking it, never by its name.
 */
async function boot(): Promise<void> {
  EarlyTheme.follow();
  const showDirectoryPicker = (window as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  const stored = await StoredProjects.open().catch((error) => {
    if (error instanceof StorageUnavailableError) {
      return error;
    }
    throw error;
  });
  const preferences = new AppPreferences();
  const versions = new EngineVersions(FLUIDCAD_VERSIONS);
  const usage = UsageReporter.start('start', preferences, UsageCollector.ofPage(versions.latest));
  const host = new WebStartHost({
    stored,
    folders: showDirectoryPicker ? new PickedFolders() : null,
    thumbnails: new ProjectThumbnails(),
    drafts: new ProjectDrafts(),
    preferences,
    versions,
    sampleFiles: async (id) => {
      const reply = await fetch(SampleAddresses.filesOf(id));
      if (!reply.ok) {
        throw new Error(`The site answered ${reply.status}.`);
      }
      return reply.json();
    },
    pickFolder: () => showDirectoryPicker.call(window, { id: 'fluidcad-projects', mode: 'readwrite', startIn: 'documents' }),
    go: (address) => location.assign(new URL(address, location.href)),
    save: saveFile,
    persistence: navigator.storage,
    opened: (origin) => usage?.note('project opened', origin),
  });
  const offline = new OfflineCopy(new URL('./', location.href).href);
  // Back from a project, the browser may show this page as it was left.
  window.addEventListener('pageshow', ({ persisted }) => persisted && host.returned());
  await new StartScreen(document.getElementById('fluidcad-start'), host).start();
  void UsageNote.show(usage, new URL('privacy/', location.href).href);
  await offline.keep('');
  await offline.notePins(await host.pinnedVersions());
}

void boot();
