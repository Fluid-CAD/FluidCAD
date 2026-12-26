import { IndexedDbTable, type RecordTable } from './record-table.ts';

/** Text the user typed into a file and did not save. */
export interface Draft {
  /** Of the file, relative to its project. */
  path: string;
  text: string;
  /** What the file held when the typing began. It holds something else once another program changed it. */
  base: string;
}

/** A draft as it is kept, `id` being its project and path. */
export interface DraftRecord extends Draft {
  id: string;
  project: string;
}

/**
 * The unsaved text of every project, kept in the browser as it is typed: a
 * tab can be gone at any moment. It is no part of the project, whose files
 * change only when they are saved.
 */
export class ProjectDrafts {
  /** @param table Where they are kept; a parameter for the tests. */
  constructor(private readonly table: RecordTable<DraftRecord> = new IndexedDbTable('drafts')) {}

  async of(project: string): Promise<Draft[]> {
    return (await this.table.all())
      .filter((record) => record.project === project)
      .map(({ path, text, base }) => ({ path, text, base }));
  }

  async keep(project: string, draft: Draft): Promise<void> {
    const id = ProjectDrafts.idOf(project, draft.path);
    await this.table.update(id, () => ({ id, project, ...draft }));
  }

  async drop(project: string, path: string): Promise<void> {
    await this.table.update(ProjectDrafts.idOf(project, path), () => null);
  }

  /** The project is no longer in this browser. */
  async dropAll(project: string): Promise<void> {
    for (const { path } of await this.of(project)) {
      await this.drop(project, path);
    }
  }

  private static idOf(project: string, path: string): string {
    return `${project}/${path}`;
  }
}
