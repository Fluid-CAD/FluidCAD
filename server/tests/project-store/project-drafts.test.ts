import { describe, expect, it } from 'vitest';
import { ProjectDrafts, type DraftRecord } from '../../src/project-store/project-drafts.ts';
import { MemoryTable } from '../fixtures/memory-table.ts';

describe('the unsaved text of a project', () => {
  const draft = (path: string, text = 'typed') => ({ path, text, base: 'saved' });

  it('is there for the next page, by project and file', async () => {
    const table = new MemoryTable<DraftRecord>();
    const drafts = new ProjectDrafts(table);
    await drafts.keep('one', draft('a.js'));
    await drafts.keep('one', draft('parts/a.js'));
    await drafts.keep('one', draft('a.js', 'typed on'));
    await drafts.keep('other', draft('a.js'));
    expect(await new ProjectDrafts(table).of('one')).toEqual([draft('a.js', 'typed on'), draft('parts/a.js')]);
  });

  it('is dropped file by file, and with its project', async () => {
    const drafts = new ProjectDrafts(new MemoryTable<DraftRecord>());
    await drafts.keep('one', draft('a.js'));
    await drafts.keep('one', draft('b.js'));
    await drafts.keep('other', draft('a.js'));
    await drafts.drop('one', 'a.js');
    expect(await drafts.of('one')).toEqual([draft('b.js')]);
    await drafts.dropAll('one');
    expect(await drafts.of('one')).toEqual([]);
    expect(await drafts.of('other')).toEqual([draft('a.js')]);
  });
});
