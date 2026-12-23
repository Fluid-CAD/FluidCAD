import { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { PickedFolders } from '../../server/src/project-store/picked-folders.ts';
import { StorageUnavailableError, StoredProjects } from '../../server/src/project-store/stored-projects.ts';
import { StartScreen } from '../../ui/src/start/start-screen';
import { EngineVersions } from './engine-versions.ts';
import { WebStartHost } from './web-start-host.ts';

/** The version built with this page, which the build fills in. */
declare const FLUIDCAD_VERSION: string;

/** The folder picker, which TypeScript's DOM library lacks: only Chromium has it. */
type DirectoryPicker = (options: { id: string; mode: 'readwrite'; startIn: 'documents' }) => Promise<FileSystemDirectoryHandle>;

/** How long a download is given to begin before its file is let go. */
const DOWNLOAD_MS = 60_000;

function save(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), DOWNLOAD_MS);
}

/**
 * The start page of the web app, a static file at the root of its site: the
 * start screen, with a host that runs in the page. What the browser can do is
 * found out by asking it, never by its name.
 */
async function boot(): Promise<void> {
  const showDirectoryPicker = (window as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
  const stored = await StoredProjects.open().catch((error) => {
    if (error instanceof StorageUnavailableError) {
      return error;
    }
    throw error;
  });
  const host = new WebStartHost({
    stored,
    folders: showDirectoryPicker ? new PickedFolders() : null,
    preferences: new AppPreferences(),
    versions: new EngineVersions([FLUIDCAD_VERSION]),
    pickFolder: () => showDirectoryPicker.call(window, { id: 'fluidcad-projects', mode: 'readwrite', startIn: 'documents' }),
    go: (address) => location.assign(new URL(address, location.href)),
    save,
    persistence: navigator.storage,
  });
  // Back from a project, the browser may show this page as it was left.
  window.addEventListener('pageshow', ({ persisted }) => persisted && host.returned());
  await new StartScreen(document.getElementById('fluidcad-start'), host).start();
}

void boot();
