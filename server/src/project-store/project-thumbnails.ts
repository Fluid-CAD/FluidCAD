import { IndexedDbTable, type RecordTable } from './record-table.ts';

/** The picture of one project, by the project's id. */
export interface ThumbnailRecord {
  id: string;
  picture: Blob;
  /** In milliseconds since the epoch. */
  takenAt: number;
}

/** What the start page shows of each project: its model as it last was on screen. */
export class ProjectThumbnails {
  /** @param table Where they are kept; a parameter for the tests. */
  constructor(private readonly table: RecordTable<ThumbnailRecord> = new IndexedDbTable('thumbnails')) {}

  /** Every picture there is, by project; none where the browser keeps nothing, as a list of projects does without. */
  async all(): Promise<Map<string, ThumbnailRecord>> {
    const records = await this.table.all().catch((): ThumbnailRecord[] => []);
    return new Map(records.map((record) => [record.id, record]));
  }

  async keep(project: string, picture: Blob): Promise<void> {
    await this.table.update(project, () => ({ id: project, picture, takenAt: Date.now() }));
  }

  async drop(project: string): Promise<void> {
    await this.table.update(project, () => null);
  }
}
