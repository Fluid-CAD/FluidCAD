import type { Clash } from '../editor/drafts';
import { ConflictDialog } from './conflict-dialog';
import type { KeepingState, KeptProject, UnsavedFile } from './kept-project';
import { ProjectHeader, type OpenIssue } from './project-header';
import { ProjectMenu, type ProjectMenuOptions } from './project-menu';
import { ProjectNotice, type Notice } from './project-notice';

export interface ProjectUiOptions {
  container: HTMLElement;
  project: KeptProject;
  /** Puts the project's name and state in the top bar. */
  mount(header: HTMLElement): void;
  /** Tells the editor which text stays of a file that changed under an unsaved one. */
  settleClash(clash: Clash, keep: 'mine' | 'theirs'): void;
  toast(message: string): void;
  /** What of its own the page puts in the project's menu. */
  menu: Omit<ProjectMenuOptions, 'download' | 'leave'>;
}

/** What a file could not be stored for often passes within seconds, by the next try. */
const PASSING_MS = 4_000;

/**
 * Everything the user sees of where their project is kept, on a page that
 * keeps it itself: the header, and one notice at a time of what needs them.
 */
export class ProjectUi {
  private readonly project: KeptProject;
  private readonly header: ProjectHeader;
  private readonly notice: ProjectNotice;
  private readonly dialog: ConflictDialog;
  private clashes: Clash[] = [];
  private failingSince: number | null = null;
  private timer = 0;

  constructor(private readonly options: ProjectUiOptions) {
    this.project = options.project;
    const menu = new ProjectMenu({ ...options.menu, download: () => void this.download(), leave: () => void this.project.leave() });
    menu.listen();
    this.header = new ProjectHeader(this.project.name, menu);
    options.mount(this.header.element);
    this.notice = new ProjectNotice(options.container);
    this.dialog = new ConflictDialog(options.container);
    this.project.onChange(() => this.update());
    this.project.onTell(options.toast);
    this.update();
  }

  /** The files that changed on disk under an unsaved text. */
  showClashes(clashes: Clash[]): void {
    this.clashes = clashes;
    this.update();
  }

  /** Asks which text stays of a file, and has it so. */
  async settle(clash: Clash): Promise<void> {
    const keep = await this.dialog.ask(clash);
    if (keep !== null) {
      this.options.settleClash(clash, keep);
    }
  }

  tellRestored(paths: string[]): void {
    this.options.toast(paths.length === 1
      ? `Your unsaved changes to ${paths[0]} are back.`
      : `Your unsaved changes to ${paths.length} files are back.`);
  }

  private update(): void {
    const { state } = this.project;
    this.header.update(state, this.issuesOf(state));
    this.notice.show(this.noticeOf(state));
  }

  private issuesOf({ blocked, unsaved }: KeepingState): OpenIssue[] {
    return [
      ...(blocked ? [{ path: null, text: blocked.why, action: { label: blocked.action, run: () => void this.project.retry() } }] : []),
      ...this.clashes.map((clash) => ({
        path: clash.path,
        text: `${clash.path} changed on disk, and you have unsaved changes to it.`,
        action: { label: 'Compare', run: () => void this.settle(clash) },
      })),
      ...(blocked ? [] : unsaved.map((file) => ({
        path: file.path,
        text: `${file.path}: ${file.why}`,
        action: file.conflict
          ? { label: 'Compare', run: () => void this.settleStored(file) }
          : { label: 'Try again', run: () => void this.project.retry() },
      }))),
    ];
  }

  private noticeOf(state: KeepingState): Notice | null {
    window.clearTimeout(this.timer);
    const [issue] = this.issuesOf(state);
    const isPassing = issue !== undefined && state.blocked === null && this.clashes.length === 0 && !state.unsaved.some(({ conflict }) => conflict !== null);
    this.failingSince = isPassing ? this.failingSince ?? Date.now() : null;
    if (isPassing && Date.now() - this.failingSince! < PASSING_MS) {
      this.timer = window.setTimeout(() => this.update(), PASSING_MS);
      return null;
    }
    if (issue) {
      return { tone: 'warning', text: issue.text, action: issue.action };
    }
    if (state.isReminderDue) {
      return {
        tone: 'quiet',
        text: `“${this.project.name}” is only in this browser. Download it now and then to have a copy.`,
        action: { label: 'Download as ZIP', run: () => this.download() },
        onDismiss: () => this.project.snooze(),
      };
    }
    return null;
  }

  private async settleStored({ path, conflict }: UnsavedFile): Promise<void> {
    const keep = await this.dialog.ask({ path, mine: conflict!.ours, theirs: conflict!.theirs });
    if (keep !== null) {
      await this.project.settle(path, keep === 'mine' ? 'ours' : 'theirs');
    }
  }

  private async download(): Promise<void> {
    try {
      await this.project.download();
    } catch (error) {
      this.options.toast(`The project could not be downloaded: ${(error as Error).message}`);
    }
  }
}
