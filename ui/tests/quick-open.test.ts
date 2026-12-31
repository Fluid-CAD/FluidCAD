// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// The `+` picker's row order: a bare name that is neither an existing part
// nor an existing assembly is something new, so its Create rows lead the
// list (and Enter creates); one that already is a part or an assembly keeps
// the matching files on top.

const listProjectFiles = vi.fn();
vi.mock('../src/editor/editor-api', () => ({
  listProjectFiles: (...args: unknown[]) => listProjectFiles(...args),
}));

import { QuickOpen } from '../src/editor/quick-open';
import { FileKinds } from '../src/editor/file-kinds';

function entry(path: string, kind: 'model' | 'module' = 'model') {
  return { path, absPath: `/ws/${path}`, kind };
}

async function openWith(paths: Array<ReturnType<typeof entry>>, query: string, activePart: string | null = null) {
  listProjectFiles.mockResolvedValue({ files: paths, folders: [] });
  const handlers = {
    onOpen: vi.fn(),
    onCreate: vi.fn(),
    onCreateFolder: vi.fn(async () => {}),
    drawingSubject: () => (activePart ? { path: activePart, absPath: `/ws/${activePart}` } : null),
    onCreateDrawing: vi.fn(),
  };
  const picker = new QuickOpen(handlers);
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  await picker.open(anchor);
  const input = document.querySelector('input') as HTMLInputElement;
  input.value = query;
  input.dispatchEvent(new Event('input'));
  const rows = [...document.querySelectorAll('button')]
    .filter((row) => row !== anchor)
    .map((row) => (row.textContent ?? '').trim());
  const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  return { handlers, rows, enter, type, picker };
}

/** The list's rows as they stand now (a redraw replaces them). */
function rowButtons(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-row-index]')];
}

/** The pointer moving to (x, y) over `row`. */
function pointerMove(row: HTMLElement, x: number, y: number): void {
  row.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
}

function highlightedIndex(): number {
  return rowButtons().findIndex((row) => row.classList.contains('bg-base-content/[0.08]'));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('QuickOpen create rows', () => {
  it('lead the list when the name is neither a part nor an assembly', async () => {
    const { rows, enter, handlers } = await openWith(
      [entry('desk-box.assembly.js'), entry('desk-box.part.js'), entry('desk.params.js', 'module')],
      'desk',
    );
    expect(rows[0]).toContain('Create part "desk"');
    expect(rows.slice(0, 4).every((row) => row.startsWith('Create'))).toBe(true);
    expect(rows[2]).toContain('Create drawing "desk"');
    expect(rows.slice(4)).toEqual([
      'desk-box.assembly.jsdesk-box.assembly.js',
      'desk-box.part.jsdesk-box.part.js',
      'desk.params.jsdesk.params.js',
    ]);
    enter();
    expect(handlers.onCreate).toHaveBeenCalledWith('desk.part.js');
  });

  it('follow the matches when the name is an existing assembly', async () => {
    const { rows, enter, handlers } = await openWith(
      [entry('desk-box.part.js'), entry('desk.assembly.js')],
      'desk',
    );
    expect(rows[0].startsWith('Create')).toBe(false);
    expect(rows.at(-1)).toContain('Create feature "desk"');
    enter();
    expect(handlers.onOpen).toHaveBeenCalled();
    expect(handlers.onCreate).not.toHaveBeenCalled();
  });

  it('follow the matches when the name is an existing part', async () => {
    const { rows } = await openWith([entry('desk.part.js'), entry('desk-box.part.js')], 'desk');
    expect(rows[0].startsWith('Create')).toBe(false);
    expect(rows.at(-1)).toContain('Create feature "desk"');
  });

  it('offer each kind of file the server says a new one has a template for, in its order and by its name', async () => {
    // The core kinds as the server lists them — an HTML page among them, with
    // no template, so not offered — and a document kind of a package's.
    expect(FileKinds.CORE.find((kind) => kind.id === 'html')).toMatchObject({ role: 'document', workspace: 'html-page', template: false });
    FileKinds.use([
      ...FileKinds.CORE,
      { id: 'guide', suffix: '.guide.js', role: 'document', title: 'Assembly guide', workspace: 'guide', template: true },
    ]);
    try {
      const { rows, handlers, type, enter } = await openWith([], 'desk');
      expect(rows.map((row) => row.replace(/desk\..*$/, ''))).toEqual([
        'Create part "desk"', 'Create assembly "desk"', 'Create drawing "desk"', 'Create global params "desk"', 'Create feature "desk"', 'Create assembly guide "desk"',
      ]);
      type('desk.guide.js');
      enter();
      expect(handlers.onCreate).toHaveBeenCalledWith('desk.guide.js');
    } finally {
      FileKinds.reset();
    }
  });
});

// "Create drawing…" was only in a part tab's right-click menu. With a part's
// tab active the picker's drawing row is a drawing of that part, asked for
// in the same dialog.
describe('QuickOpen and the part on the active tab', () => {
  const files = [entry('bracket.part.js'), entry('rig.assembly.js')];

  it('offers a drawing of it before anything is typed, after the files, and Enter still opens the first file', async () => {
    const { rows, enter, handlers } = await openWith(files, '', 'parts/bracket.part.js');
    expect(rows).toEqual([
      'bracket.part.jsbracket.part.js',
      'rig.assembly.jsrig.assembly.js',
      'Create drawing of "bracket"…parts/bracket.part.js',
    ]);
    enter();
    expect(handlers.onOpen).toHaveBeenCalled();
    expect(handlers.onCreateDrawing).not.toHaveBeenCalled();
  });

  it('asks for the drawing of that part where a bare name would have made an empty drawing', async () => {
    const { rows, handlers } = await openWith(files, 'desk', 'bracket.part.js');
    expect(rows.slice(0, 3).map((row) => row.replace(/(desk|bracket)\..*$/, ''))).toEqual([
      'Create part "desk"', 'Create assembly "desk"', 'Create drawing of "bracket"…',
    ]);
    expect(rows.some((row) => row.includes('Create drawing "desk"'))).toBe(false);
    rowButtons()[2].click();
    expect(handlers.onCreateDrawing).toHaveBeenCalledWith('/ws/bracket.part.js');
    expect(handlers.onCreate).not.toHaveBeenCalled();
    expect(document.querySelector('input')).toBeNull();
  });

  it('still offers it when the name typed is a drawing that exists', async () => {
    const { rows } = await openWith([...files, entry('bracket.drawing.js')], 'bracket', 'bracket.part.js');
    expect(rows.some((row) => row.startsWith('Create drawing of "bracket"…'))).toBe(true);
  });

  it('makes the file as typed when the name is spelled out', async () => {
    const { rows, enter, handlers } = await openWith(files, 'desk.drawing.js', 'bracket.part.js');
    expect(rows).toEqual(['Create desk.drawing.js']);
    enter();
    expect(handlers.onCreate).toHaveBeenCalledWith('desk.drawing.js');
  });

  it('offers nothing of the kind without a part on the active tab: an empty drawing under the name typed', async () => {
    expect((await openWith(files, '')).rows.some((row) => row.startsWith('Create'))).toBe(false);
    document.body.replaceChildren();
    const { rows, handlers } = await openWith(files, 'desk');
    expect(rows[2]).toContain('Create drawing "desk"');
    rowButtons()[2].click();
    expect(handlers.onCreate).toHaveBeenCalledWith('desk.drawing.js');
    expect(handlers.onCreateDrawing).not.toHaveBeenCalled();
  });
});

describe('QuickOpen create rows for a package\'s kind (WP 4.3)', () => {
  it('offers a pinned package\'s data document with a template, keyed by its package, named by its title', async () => {
    FileKinds.use([
      ...FileKinds.CORE,
      { id: '@acme/nest:job', suffix: '.job.json', role: 'document', title: 'Nesting job', workspace: '@acme/nest:sheets', subject: 'field', template: true },
      { id: '@acme/nest:report', suffix: '.report.js', role: 'document', title: 'Cut report', workspace: '@acme/nest:report', subject: 'none', template: false },
    ]);
    try {
      const { rows, handlers, enter, type } = await openWith([], 'plate');
      expect(rows.at(-1)).toBe('Create nesting job "plate"plate.job.json');
      expect(rows.some((row) => row.includes('report'))).toBe(false);
      type('plate.job.json');
      enter();
      expect(handlers.onCreate).toHaveBeenCalledWith('plate.job.json');
    } finally {
      FileKinds.reset();
    }
  });
});

describe('QuickOpen pointer highlight', () => {
  const files = [entry('desk-box.assembly.js'), entry('desk-box.part.js')];

  it('moves to the row under the pointer, and Enter acts on it', async () => {
    const { enter, handlers } = await openWith(files, 'desk');
    expect(highlightedIndex()).toBe(0);
    // Below the five rows that offer to create a file: a drawing is one of them.
    pointerMove(rowButtons()[5], 20, 200);
    expect(highlightedIndex()).toBe(5);
    enter();
    expect(handlers.onOpen).toHaveBeenCalledWith(expect.objectContaining({ path: 'desk-box.assembly.js' }));
    expect(handlers.onCreate).not.toHaveBeenCalled();
  });

  it('stays on the top row when the list redraws under a resting pointer', async () => {
    const { enter, type, handlers } = await openWith(files, 'desk');
    pointerMove(rowButtons()[4], 20, 200);
    type('desks');
    expect(highlightedIndex()).toBe(0);
    // The browser re-reports the resting pointer over whatever row now sits under it.
    pointerMove(rowButtons()[2], 20, 200);
    expect(highlightedIndex()).toBe(0);
    enter();
    expect(handlers.onCreate).toHaveBeenCalledWith('desks.part.js');
  });
});

describe('QuickOpen list height', () => {
  /** jsdom lays nothing out: stand in the list's content height. */
  function withContentHeight(height: number) {
    return vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(height);
  }

  function listMaxHeight(): string {
    const list = document.querySelector('input')!.nextElementSibling as HTMLElement;
    return list.style.maxHeight;
  }

  it('grows to fit rows that run only a sliver past the cap, so no scrollbar shows', async () => {
    const spy = withContentHeight(281);
    await openWith([entry('desk-box.part.js')], 'desk');
    expect(listMaxHeight()).toBe('');
    spy.mockRestore();
  });

  it('caps and scrolls once a row is hidden', async () => {
    const spy = withContentHeight(400);
    await openWith([entry('desk-box.part.js')], 'desk');
    expect(listMaxHeight()).toBe('280px');
    spy.mockRestore();
  });
});
