// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectDialogs, Question, StartProject, StartScreenHost } from '../../src/start/host';
import { Refusal } from '../../src/start/problem';
import { StartScreen } from '../../src/start/start-screen';
import { StoredCopy } from '../../src/start/stored-copy';
import { closePopupMenu } from '../../src/ui/popup-menu';

/**
 * The start screen with a host that is no launcher: it keeps the projects
 * itself, takes them as files, and has no other engines, packages or windows.
 */

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

/** One for all, or a list read again would not be the same. */
const OPENED = ago(1);

function project(overrides: Partial<StartProject> = {}): StartProject {
  return {
    path: 'id-1',
    name: 'Lamp',
    engine: '0.3.0',
    engineSource: 'pin',
    latest: true,
    upgradeTo: null,
    lastOpenedAt: OPENED,
    open: false,
    thumbnail: null,
    stored: { downloadedAt: null, hasUndownloadedWork: true },
    ...overrides,
  };
}

function fakeHost(overrides: Partial<StartScreenHost> = {}) {
  const asking: { ask?: (question: Question) => Promise<boolean> } = {};
  const host = {
    hello: vi.fn(async () => ({ ok: true, appVersion: '0.3.0', platform: 'web', home: '', projectsRoot: null })),
    windowState: vi.fn(async () => ({ phase: 'home' as const })),
    onWindowState: vi.fn(),
    cancelOpen: vi.fn(async () => undefined),
    retryOpen: vi.fn(async () => undefined),
    appearance: vi.fn(async () => ({ theme: 'fluidcad-dark' })),
    list: vi.fn(async () => ({ projects: [project()] })),
    feed: vi.fn(async () => ({ tutorials: [], notifications: [] })),
    dismissNotification: vi.fn(async () => undefined),
    open: vi.fn(async () => undefined),
    dialogs: { kind: 'name' as const, create: vi.fn(async () => undefined) } as ProjectDialogs,
    close: vi.fn(async () => ({ ok: true })),
    forget: vi.fn(async () => undefined),
    openLink: vi.fn(async () => undefined),
    engineOptions: vi.fn(),
    previewUpgrade: vi.fn(),
    applyPin: vi.fn(),
    onUpgradeProgress: vi.fn(),
    onChanged: vi.fn(),
    onCommand: vi.fn(),
    lacks: new Set(['engine-choice', 'packages', 'closing'] as const),
    projectFiles: { accept: '.zip', open: vi.fn(async () => undefined) },
    storage: { download: vi.fn(async () => undefined), rename: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) },
    onQuestion: vi.fn((ask) => void (asking.ask = ask)),
    ...overrides,
  };
  return { host, asking };
}

async function start(overrides: Partial<StartScreenHost> = {}) {
  const { host, asking } = fakeHost(overrides);
  const root = document.createElement('div');
  document.body.appendChild(root);
  await new StartScreen(root, host).start();
  const button = (label: string) => [...root.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === label && !candidate.closest('.hidden'))!;
  const dialog = () => [...root.querySelectorAll<HTMLElement>('[role="dialog"]')].find((candidate) => !candidate.classList.contains('hidden')) ?? null;
  const menu = async (item: string) => {
    root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((row) => row.textContent.trim() === item)!.click();
    await Promise.resolve();
  };
  const alert = root.querySelector<HTMLElement>('[role="alert"]')!;
  return { root, host, asking, button, dialog, menu, alert };
}

/** What a browser tells of a file held over the page, which jsdom has no events for. */
function drag(type: string, files: File[], { isFolder = false } = {}): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    relatedTarget: null,
    dataTransfer: { types: ['Files'], files, items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory: isFolder }) })) },
  });
}

// A screen listens to the window as long as its page lives: those of earlier tests would redraw, and close the menu of this one.
beforeEach(() => void vi.spyOn(window, 'addEventListener'));

afterEach(() => {
  const listening = vi.mocked(window.addEventListener);
  listening.mock.calls.forEach(([type, listener]) => window.removeEventListener(type, listener));
  listening.mockRestore();
  closePopupMenu();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
});

describe('what the page offers', () => {
  it('is what the host has', async () => {
    const { root } = await start();
    expect([...root.querySelectorAll('header button')].map((entry) => entry.textContent)).toEqual(['Open ZIP', 'New Project']);
    root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    expect([...root.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent.trim())).toEqual(['Download as ZIP', 'Rename…', 'Delete…']);
  });

  it('has folders beside project files where the host can pick them, and only forgets those', async () => {
    const dialogs: ProjectDialogs = { kind: 'native', open: vi.fn(async () => undefined), create: vi.fn(async () => undefined) };
    const { root, button } = await start({ dialogs, list: async () => ({ projects: [project({ stored: undefined, folder: 'gone', open: true })] }) });
    expect([...root.querySelectorAll('header button')].map((entry) => entry.textContent)).toEqual(['Open Project', 'Open ZIP', 'New Project']);
    root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    expect([...root.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent.trim())).toEqual(['Remove from recent']);
    expect(root.querySelector('[data-chip="gone"]')!.textContent).toBe('not found');
    button('New Project').click();
    expect(dialogs.kind === 'native' && dialogs.create).toHaveBeenCalled();
  });

  it('is a notice alone where there can be no projects', async () => {
    const { root } = await start({ list: async () => ({ projects: [], unavailable: { title: 'No room', text: 'Use another window.' } }) });
    expect(root.querySelector('[data-empty]')!.textContent).toBe('No roomUse another window.');
    expect([...root.querySelectorAll('header button')].every((entry) => entry.classList.contains('hidden'))).toBe(true);
  });
});

describe('the samples', () => {
  const all = [{ id: 'lantern', title: 'Lantern', description: 'A roof.', picture: 'samples/lantern.png' }];
  const samples = () => ({ all, open: vi.fn(async (_id: string) => undefined) });
  const section = (root: HTMLElement) => root.querySelector<HTMLElement>('[aria-label="Samples"]');
  const hidden = (element: Element | null) => element!.closest('.hidden') !== null;

  it('take the place of the empty list before the first project', async () => {
    const offered = samples();
    const { root } = await start({ samples: offered, list: async () => ({ projects: [] }) });
    expect(hidden(section(root))).toBe(false);
    expect(hidden(root.querySelector('[data-empty]'))).toBe(true);
    expect(section(root)!.querySelector('img')!.getAttribute('src')).toBe('samples/lantern.png');
    const card = section(root)!.querySelector<HTMLElement>('[role="button"]')!;
    card.click();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(offered.open.mock.calls).toEqual([['lantern'], ['lantern']]);
  });

  it('wait, as the projects do, until it is known which there are', () => {
    const root = document.createElement('div');
    new StartScreen(root, fakeHost({ samples: samples() }).host);
    expect(hidden(section(root))).toBe(true);
    expect(hidden(root.querySelector('[data-project-grid]'))).toBe(true);
  });

  it('are below the projects there are', async () => {
    const { root } = await start({ samples: samples() });
    const grid = root.querySelector('[data-project-grid]')!;
    expect(hidden(grid)).toBe(false);
    expect(hidden(section(root))).toBe(false);
    expect(grid.compareDocumentPosition(section(root)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('are not offered where there can be no projects, nor by a host that has none', async () => {
    const { root } = await start({ samples: samples(), list: async () => ({ projects: [], unavailable: { title: 'No room', text: '' } }) });
    expect(hidden(section(root))).toBe(true);
    expect(hidden(root.querySelector('[data-empty]'))).toBe(false);
    expect(section((await start({ list: async () => ({ projects: [] }) })).root)).toBeNull();
  });
});

describe('a project the host keeps', () => {
  it('says where it is and when it was downloaded, and warns of work that was not', async () => {
    const { root } = await start();
    const card = root.querySelector<HTMLElement>('[data-project-path]')!;
    expect(card.textContent).toContain('Stored in this browser');
    expect(card.textContent).not.toContain('id-1');
    expect(card.title).toBe('Lamp');
    expect(card.querySelector('[data-copy="at-risk"]')!.textContent!.trim()).toBe('Not downloaded yet');

    const line = (downloadedAt: string | null, hasUndownloadedWork: boolean) => StoredCopy.line({ downloadedAt, hasUndownloadedWork });
    expect(line(null, false)).toMatchObject({ text: 'Not downloaded yet', isAtRisk: false });
    expect(line(ago(72), false)).toMatchObject({ text: 'Downloaded 3 days ago', isAtRisk: false });
    expect(line(ago(72), true)).toMatchObject({ text: 'Changes not downloaded', title: expect.stringContaining('Last downloaded 3 days ago.'), isAtRisk: true });
  });

  it('is made with a name', async () => {
    const { host, button, dialog } = await start();
    button('New Project').click();
    const field = dialog()!.querySelector('input')!;
    expect(document.activeElement).toBe(field);
    expect(button('Create').disabled).toBe(true);
    field.value = '  Desk ';
    field.dispatchEvent(new Event('input'));
    button('Create').click();
    await vi.waitFor(() => expect(host.dialogs.kind === 'name' && host.dialogs.create).toHaveBeenCalledWith('Desk'));
    expect(dialog()).toBeNull();
  });

  it('is renamed from its own name, and its card has the keyboard again', async () => {
    const { root, host, menu, dialog } = await start();
    await menu('Rename…');
    const field = dialog()!.querySelector('input')!;
    expect(field.value).toBe('Lamp');
    expect(root.querySelector('main')!.inert).toBe(true);
    field.value = 'Desk lamp';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(host.storage.rename).toHaveBeenCalledWith('id-1', 'Desk lamp'));
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('[data-project-path]')));
    expect(root.querySelector('main')!.inert).toBe(false);
  });

  it('is deleted only once the user was told what is lost', async () => {
    const { host, menu, dialog, button } = await start();
    await menu('Delete…');
    expect(dialog()!.textContent).toContain('Delete “Lamp”?');
    expect(dialog()!.textContent).toContain('It was never downloaded, so nothing of it will be left.');
    expect(document.activeElement!.textContent).toBe('Cancel');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(host.storage.delete).not.toHaveBeenCalled();

    await menu('Delete…');
    button('Delete').click();
    await vi.waitFor(() => expect(host.storage.delete).toHaveBeenCalledWith('id-1'));

    const loss = (downloadedAt: string, hasUndownloadedWork: boolean) => StoredCopy.loss({ downloadedAt, hasUndownloadedWork });
    expect(loss(ago(24), true)).toBe('The file you last downloaded, yesterday, does not have your latest changes. They will be lost.');
    expect(loss(ago(24), false)).toBe('The file you downloaded yesterday is then the only copy.');
  });
});

describe('a menu', () => {
  it('stays when the window comes forward, unless the projects are others now', async () => {
    const list = vi.fn(async () => ({ projects: [project()] }));
    const { root } = await start({ list });
    root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    const isOpen = () => root.querySelector('[role="menu"]') !== null;
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve));
    expect(isOpen()).toBe(true);
    list.mockImplementation(async () => ({ projects: [] }));
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(isOpen()).toBe(false));
  });

  it('is left alone by a screen that is no longer in the page', async () => {
    // The window outlives a page that was taken away, and still tells it of every focus.
    const gone = await start({ storage: undefined });
    gone.root.remove();
    const list = vi.fn(async () => ({ projects: [project()] }));
    const { root } = await start({ list });
    root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve));
    expect(root.querySelector('[role="menu"]')).not.toBeNull();
    expect(gone.host.list).toHaveBeenCalledTimes(1);
  });
});

describe('a project file', () => {
  it('is dropped on the page, one at a time', async () => {
    const { root, host, alert } = await start();
    const file = new File(['x'], 'Lamp.zip');
    const shown = () => !root.querySelector('[data-drop]')!.classList.contains('hidden');
    const over = drag('dragover', [file]);
    root.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(shown()).toBe(true);
    root.dispatchEvent(drag('dragleave', [file]));
    expect(shown()).toBe(false);

    root.dispatchEvent(drag('drop', [file, file]));
    expect(alert.textContent).toBe('Drop one ZIP file at a time.');
    root.dispatchEvent(drag('drop', [file], { isFolder: true }));
    expect(alert.textContent).toContain('That is a folder.');
    expect(host.projectFiles.open).not.toHaveBeenCalled();
    root.dispatchEvent(drag('drop', [file]));
    expect(host.projectFiles.open).toHaveBeenCalledWith(file);
    expect(alert.classList.contains('hidden')).toBe(true);
  });

  it('is nothing to a launcher\'s page', async () => {
    const { root } = await start({ projectFiles: undefined });
    const over = drag('dragover', []);
    root.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
  });
});

describe('what the host has to say', () => {
  it('is shown as it is when it refuses, until the next thing asked of it', async () => {
    const open = vi.fn(async () => Promise.reject(new Refusal('“Lamp” is damaged.')));
    const { root, alert } = await start({ open });
    const card = () => root.querySelector<HTMLElement>('[data-project-path]')!;
    card().click();
    await vi.waitFor(() => expect(alert.textContent).toBe('“Lamp” is damaged.'));
    expect(alert.classList.contains('hidden')).toBe(false);
    open.mockImplementation(async () => undefined);
    await vi.waitFor(() => expect(card().dataset.busy).toBeUndefined());
    card().click();
    expect(alert.classList.contains('hidden')).toBe(true);
  });

  it('is asked in the page\'s own dialog', async () => {
    const { asking, dialog, button } = await start();
    const answer = asking.ask!({ title: 'Move?', text: 'For good.', action: 'Move' });
    expect(dialog()!.textContent).toContain('For good.');
    button('Move').click();
    expect(await answer).toBe(true);
    const second = asking.ask!({ title: 'Move?', text: '', action: 'Move' });
    button('Cancel').click();
    expect(await second).toBe(false);
  });
});
