import type { DesktopMenuHandlers } from '../desktop';
import {
  ICON_BOOK, ICON_BUG, ICON_DOWNLOAD, ICON_FILE_CODE, ICON_FILE_EXPORT, ICON_FILE_IMPORT, ICON_HOME, ICON_LICENSE, ICON_PRIVACY, ICON_REFRESH, ICON_SAVE,
} from '../ui/icons';
import type { KeepingState, KeptPage } from './kept-project';

export interface ProjectMenuOptions {
  /** What the desktop's own menu sends to the page. */
  commands: DesktopMenuHandlers;
  page: KeptPage;
  openExternal(url: string): void;
  download(): void;
  leave(): void;
}

export interface ProjectMenuRow {
  icon: string;
  label: string;
  /** The keys that do the same, as the user reads them. */
  keys?: string;
  run(): void;
}

const DOCUMENTATION = 'https://fluidcad.io/docs/introduction/';

/** Ctrl or Command with this letter, and Alt or not. */
type Keys = { letter: string; alt?: boolean };

/**
 * What the desktop has in its native menu (`shell/src/menu.ts`), for a page in
 * a browser that has none. Its keys are the desktop's too, but for those a
 * browser never lets a page have, as Ctrl+N and Ctrl+W, and those of what the
 * browser does itself.
 */
export class ProjectMenu {
  private static readonly KEYS: Partial<Record<keyof DesktopMenuHandlers, Keys>> = {
    'save': { letter: 's' },
    'save-all': { letter: 's', alt: true },
    'quick-open': { letter: 'p' },
    'export': { letter: 'e' },
  };

  constructor(private readonly options: ProjectMenuOptions, private readonly isMac = /Mac|iPhone|iPad/.test(navigator.platform)) {}

  /** The rows, in groups. */
  rows({ place }: KeepingState): ProjectMenuRow[][] {
    const { commands, page, openExternal, download, leave } = this.options;
    return [
      [
        this.command(ICON_SAVE, 'Save', 'save'),
        this.command(ICON_SAVE, 'Save all', 'save-all'),
        this.command(ICON_FILE_CODE, 'New or open file…', 'quick-open'),
      ],
      [
        this.command(ICON_FILE_IMPORT, 'Import STEP…', 'import'),
        this.command(ICON_FILE_EXPORT, 'Export…', 'export'),
        // A folder is on the user's disk already.
        ...(place.kind === 'folder' ? [] : [{ icon: ICON_DOWNLOAD, label: 'Download project', run: download }]),
      ],
      [{ icon: ICON_REFRESH, label: 'Restart engine', run: () => void page.restartEngine() }],
      [
        { icon: ICON_BOOK, label: 'Documentation', run: () => openExternal(DOCUMENTATION) },
        { icon: ICON_BUG, label: 'Report a bug', run: () => commands['report-bug']?.() },
        { icon: ICON_LICENSE, label: 'Licences', run: () => openExternal(page.licences) },
        { icon: ICON_PRIVACY, label: 'Privacy', run: () => openExternal(page.privacy) },
      ],
      [{ icon: ICON_HOME, label: 'All projects', run: leave }],
    ];
  }

  /** Has the keys do what they say from now on, wherever the focus is, but where the editor did it already. */
  listen(): void {
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.shiftKey || !(this.isMac ? event.metaKey : event.ctrlKey)) {
        return;
      }
      for (const [name, { letter, alt = false }] of Object.entries(ProjectMenu.KEYS)) {
        // By the key's place as well: with Alt, some layouts have another letter there.
        if (event.altKey === alt && (event.key.toLowerCase() === letter || (alt && event.code === `Key${letter.toUpperCase()}`))) {
          event.preventDefault();
          this.options.commands[name as keyof DesktopMenuHandlers]?.();
          return;
        }
      }
    });
  }

  private command(icon: string, label: string, name: keyof DesktopMenuHandlers): ProjectMenuRow {
    const keys = ProjectMenu.KEYS[name];
    return { icon, label, keys: keys && this.nameOf(keys), run: () => this.options.commands[name]?.() };
  }

  private nameOf({ letter, alt = false }: Keys): string {
    return this.isMac ? `${alt ? '⌥' : ''}⌘${letter.toUpperCase()}` : `Ctrl+${alt ? 'Alt+' : ''}${letter.toUpperCase()}`;
  }
}
