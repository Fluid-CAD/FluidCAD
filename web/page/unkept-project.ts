import type { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import { ProjectArchive } from '../../server/src/project-store/project-archive.ts';
import { ProjectStore } from '../../server/src/project-store/project-store.ts';
import type { DeliveryResult, DesktopFileFilter } from '../../ui/src/desktop';
import type { DraftKeeper, KeepingState, KeptProject } from '../../ui/src/project/kept-project';
import { saveFile } from '../start/save-file.ts';
import type { ProjectFiles } from '../worker/messages.ts';
import { FileDelivery } from './file-delivery.ts';
import { ProjectMirror } from './project-mirror.ts';

/** A project a script hands the page before it runs, as the browser tests do. It is kept nowhere. */
export class UnkeptProject implements KeptProject {
  readonly mirror: ProjectMirror;
  readonly state: KeepingState = { place: { kind: 'memory' }, status: 'saved', waiting: 0, unsaved: [], blocked: null, copy: null, isReminderDue: false };
  readonly drafts: DraftKeeper = {
    all: async () => [],
    keep: async () => {},
    drop: async () => {},
    isStored: () => true,
    onStored: () => {},
    beforeLeaving: () => {},
  };

  constructor(readonly name: string, contents: ProjectFiles, private readonly files: MemoryFiles, private readonly goToStart: () => void) {
    this.mirror = new ProjectMirror(files, ProjectStore.rootOf(name));
    files.loadDirectory(this.mirror.root);
    for (const [path, { content, mtimeMs }] of Object.entries(contents)) {
      files.load(`${this.mirror.root}/${path}`, content, mtimeMs);
    }
    // No store takes them.
    files.onChange(() => files.takeChanges());
  }

  async download(): Promise<void> {
    saveFile(await ProjectArchive.pack(this.files, this.mirror.root), ProjectArchive.fileNameOf(this.name));
  }

  async leave(): Promise<void> {
    this.goToStart();
  }

  deliver(file: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult> {
    return FileDelivery.deliver(file, name, filters);
  }

  onChange(): void {}
  onTell(): void {}
  snooze(): void {}
  shown(): void {}
  async retry(): Promise<void> {}
  async settle(): Promise<void> {}
}
