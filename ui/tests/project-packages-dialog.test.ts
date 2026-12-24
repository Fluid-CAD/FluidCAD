// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectPackagesDialog } from '../src/ui/packages/project-packages-dialog';
import { PackagesState } from '../src/ui/packages/packages-state';
import { ErrorBanner } from '../src/ui/error-banner';
import { FakePackagesClient, settle } from './fixtures/fake-packages-client';

// The project's Packages dialog: the pins with where each loads from, Copy
// into project / Use from library, a missing pin's row naming the command
// that downloads it (packages install only from the hub, HD31; no install
// button until H11), and the "update available" chip. Then the render's
// own missing-package banner (the error banner's action).

const opened: ProjectPackagesDialog[] = [];

afterEach(() => {
  for (const dialog of opened.splice(0)) {
    dialog.destroy();
  }
  document.body.innerHTML = '';
});

const PINS = FakePackagesClient.overview({
  pins: [
    { name: '@acme/feature-tests', version: '0.1.0', integrity: 'sha256-a', availability: 'library', directory: '/lib/@acme/feature-tests/0.1.0' },
    { name: '@acme/kit', version: '0.1.0', integrity: 'sha256-b', availability: 'project', directory: '/ws/packages/@acme/kit/0.1.0' },
    { name: '@beta/gears', version: '1.2.0', integrity: 'sha256-c', availability: 'missing', directory: null },
  ],
  updates: { '@acme/feature-tests': '0.2.0' },
});

async function mount(overview = PINS) {
  const client = new FakePackagesClient(overview);
  const state = new PackagesState(client);
  const onChanged = vi.fn();
  const dialog = new ProjectPackagesDialog(document.body, { state, onChanged });
  opened.push(dialog);
  dialog.show();
  await settle();
  const overlay = document.body.querySelector<HTMLElement>('[data-role="project-packages"]')!;
  const pin = (name: string) => overlay.querySelector<HTMLElement>(`[data-pin="${name}"]`)!;
  return { client, state, dialog, overlay, pin, onChanged };
}

describe('the project\'s Packages', () => {
  it('lists each pin with where it loads from, and an update chip for a newer library version', async () => {
    const h = await mount();
    expect([...h.overlay.querySelectorAll<HTMLElement>('[data-pin]')].map((row) => row.dataset.pin))
      .toEqual(['@acme/feature-tests', '@acme/kit', '@beta/gears']);
    expect(h.pin('@acme/feature-tests').querySelector('[data-ref="where"]')!.textContent).toBe('From your library');
    expect(h.pin('@acme/kit').querySelector('[data-ref="where"]')!.textContent).toBe("Copied into this project's packages/ folder");
    expect(h.pin('@beta/gears').querySelector('[data-ref="where"]')!.textContent).toBe('Not installed');
    expect(h.pin('@acme/feature-tests').querySelector('[data-ref="update"]')!.textContent).toBe('0.2.0 available');
    expect(h.pin('@acme/feature-tests').querySelector<HTMLElement>('[data-ref="update"]')!.title).toMatch(/^Your library holds /);
    expect(h.pin('@acme/kit').querySelector('[data-ref="update"]')).toBeNull();
    expect(h.pin('@acme/feature-tests').querySelector('[data-action="copy-into-project"]')).not.toBeNull();
    expect(h.pin('@acme/kit').querySelector('[data-action="use-from-library"]')).not.toBeNull();
    expect(h.pin('@beta/gears').querySelector('button')).toBeNull();
  });

  it("says where an update is: the library's, or the hub's (H10)", async () => {
    const h = await mount({ ...PINS, updates: { '@acme/feature-tests': '0.2.0', '@acme/kit': '0.3.0' }, updatesFrom: { '@acme/feature-tests': 'library', '@acme/kit': 'hub' } });
    const library = h.pin('@acme/feature-tests').querySelector<HTMLElement>('[data-ref="update"]')!;
    const fromHub = h.pin('@acme/kit').querySelector<HTMLElement>('[data-ref="update"]')!;
    expect(fromHub.textContent).toBe('0.3.0 available');
    expect(library.title).toMatch(/^Your library holds /);
    expect(fromHub.title).toMatch(/ is on the hub\. Moving this project to it/);
  });

  it('marks a pin whose package the hub lists as deprecated with its message, set as text (H12)', async () => {
    const h = await mount({
      ...PINS,
      hubMarks: {
        '@acme/kit': { deprecated: 'Use the <b>@acme/other</b> kit.' },
      },
    });
    const deprecated = h.pin('@acme/kit');
    expect(deprecated.querySelector('[data-ref="deprecated"]')!.textContent).toBe('deprecated');
    const message = deprecated.querySelector<HTMLElement>('[data-ref="deprecation"]')!;
    expect(message.textContent).toBe('Deprecated: Use the <b>@acme/other</b> kit.');
    expect(message.querySelector('b')).toBeNull();
    for (const name of ['@acme/feature-tests', '@beta/gears']) {
      expect(h.pin(name).querySelector('[data-ref="deprecated"], [data-ref="deprecation"]')).toBeNull();
    }
  });

  it('says in a missing pin\'s own row that it is not installed, with the command that downloads it, and no button (HD31)', async () => {
    const h = await mount();
    const row = h.pin('@beta/gears');
    expect(row.querySelector('[data-ref="where"]')!.parentElement!.className).toContain('text-error');
    expect(row.querySelector('[data-ref="install-command"]')!.textContent).toBe('fluidcad install @beta/gears@1.2.0');
    expect(row.querySelector('button')).toBeNull();
    // The rows carry it: no alert above the list, and installed pins name no command.
    expect(h.overlay.querySelector('[data-missing]')).toBeNull();
    expect(h.overlay.querySelectorAll('[data-ref="install-command"]')).toHaveLength(1);
    // No Install package… either: the Hub panel (H11) brings installs to the page.
    expect(h.overlay.querySelector('[data-ref="install"]')).toBeNull();
    expect(h.overlay.textContent).not.toMatch(/Install (package|from file)/);
  });

  it('closes on Escape', async () => {
    const h = await mount();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.dialog.isOpen()).toBe(false);
  });

  it('copies a library pin into the project, then refetches and lets the scene follow', async () => {
    const h = await mount();
    h.pin('@acme/feature-tests').querySelector<HTMLButtonElement>('[data-action="copy-into-project"]')!.click();
    await settle();
    expect(h.client.copy).toHaveBeenCalledWith('@acme/feature-tests', '0.1.0', 'project');
    expect(h.onChanged).toHaveBeenCalledTimes(1);
    expect(h.overlay.querySelector('[data-ref="status"]')!.textContent).toContain('Copied @acme/feature-tests 0.1.0 into packages/.');
  });

  it('uses a project copy from the library: the library gets the tree first, then the copy goes', async () => {
    const h = await mount();
    h.pin('@acme/kit').querySelector<HTMLButtonElement>('[data-action="use-from-library"]')!.click();
    await settle();
    expect(h.client.copy).toHaveBeenCalledWith('@acme/kit', '0.1.0', 'library');
    expect(h.client.remove).toHaveBeenCalledWith('@acme/kit', '0.1.0', 'project');
    expect(h.client.copy.mock.invocationCallOrder[0]).toBeLessThan(h.client.remove.mock.invocationCallOrder[0]);
    expect(h.onChanged).toHaveBeenCalledTimes(1);
  });

  it('keeps the project copy when the library holds other contents under that version', async () => {
    const h = await mount();
    h.client.copy.mockResolvedValueOnce({ ok: false, status: 409, code: 'conflict', error: '@acme/kit 0.1.0 is already in your library with different contents.' } as any);
    h.pin('@acme/kit').querySelector<HTMLButtonElement>('[data-action="use-from-library"]')!.click();
    await settle();
    expect(h.client.remove).not.toHaveBeenCalled();
    const status = h.overlay.querySelector<HTMLElement>('[data-ref="status"]')!;
    expect(status.textContent).toBe('@acme/kit 0.1.0 is already in your library with different contents. The copy in this project stays.');
    expect(status.className).toContain('text-error');
  });

  it('says so when the project uses no packages', async () => {
    const h = await mount(FakePackagesClient.overview({ pins: [] }));
    expect(h.overlay.querySelector('[data-ref="empty"]')!.textContent).toContain('This project uses no packages yet.');
  });
});

describe('the project\'s Packages: which packages add workspaces, and what each may do (WP 5.4, D21)', () => {
  const SHEETS = { id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' };
  const SCENE_READ = 'Its workspace can read the model on screen: which file is open, the name and type of each feature, '
    + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.';
  /** `files`, naming the folder of the pin's own name: the one its workspaces keep files in. */
  const FILES = 'Its workspace can keep files of its own in this project (data/@acme/nest/) and in your FluidCAD folder. It cannot read your other files.';

  /** `name@version` installed in `target`, adding `workspaces` that ask for `permissions`. */
  function installed(name: string, version: string, workspaces: unknown[], permissions: string[] = [], target: 'library' | 'project' = 'library') {
    return FakePackagesClient.installed(name, version, {
      target,
      manifest: FakePackagesClient.manifest({ name, version, workspaceApi: 1, workspaces, permissions }),
    });
  }

  it('lists a pin\'s workspaces with what their pages may do, read from where it loads, in the library or the project\'s copy', async () => {
    const h = await mount(FakePackagesClient.overview({
      library: { path: '/lib', source: 'default', packages: [installed('@acme/nest', '0.3.0', [SHEETS], ['files', 'scene:read'])] },
      project: { path: '/ws/packages', packages: [installed('@acme/kit', '0.1.0', [{ ...SHEETS, id: 'stock', title: 'Stock' }], [], 'project')] },
      pins: [
        { name: '@acme/nest', version: '0.3.0', integrity: 'sha256-a', availability: 'library', directory: '/lib/@acme/nest/0.3.0' },
        { name: '@acme/kit', version: '0.1.0', integrity: 'sha256-b', availability: 'project', directory: '/ws/packages/@acme/kit/0.1.0' },
        { name: '@beta/gears', version: '1.2.0', integrity: 'sha256-c', availability: 'missing', directory: null },
      ],
    }));
    const nest = h.pin('@acme/nest');
    expect(nest.querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Cut sheets');
    expect([...nest.querySelector('[data-ref="permissions"]')!.children].map((line) => line.textContent)).toEqual([SCENE_READ, FILES]);
    const kit = h.pin('@acme/kit');
    expect(kit.querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Stock');
    expect(kit.querySelector('[data-ref="permissions"]')!.textContent).toBe('Its workspace draws in its own frame and reads nothing of the model.');
    // Installed nowhere: nothing to read.
    expect(h.pin('@beta/gears').querySelector('[data-ref="package-workspaces"]')).toBeNull();
    // Every package that adds workspaces is pinned: no library list.
    expect(h.overlay.querySelector<HTMLElement>('[data-ref="library-workspaces"]')!.classList.contains('hidden')).toBe(true);
  });

  it('lists the library\'s packages the project does not pin that add workspaces here too: the newest version of each, not the project\'s own', async () => {
    const h = await mount(FakePackagesClient.overview({
      library: {
        path: '/lib',
        source: 'default',
        packages: [
          installed('@acme/nest', '0.2.0', [SHEETS], ['selection']),
          installed('@acme/nest', '0.10.0', [{ ...SHEETS, title: 'Cut sheets 2' }], ['scene:read']),
          installed('@acme/pinned', '1.0.0', [SHEETS]),
          installed('@acme/own', '1.0.0', [SHEETS]),
          FakePackagesClient.installed('@acme/plain', '1.0.0'),
        ],
      },
      pins: [{ name: '@acme/pinned', version: '1.0.0', integrity: 'sha256-a', availability: 'library', directory: '/lib/@acme/pinned/1.0.0' }],
      package: { name: '@acme/own', version: '1.0.0' },
    }));
    const block = h.overlay.querySelector<HTMLElement>('[data-ref="library-workspaces"]')!;
    expect(block.classList.contains('hidden')).toBe(false);
    expect(block.textContent).toContain('Workspaces from your library');
    expect(block.textContent).toContain("This project doesn't pin these packages; from your library, each adds its workspaces to every project.");
    const rows = [...block.querySelectorAll<HTMLElement>('[data-library-package]')];
    expect(rows.map((row) => row.dataset.libraryPackage)).toEqual(['@acme/nest']);
    expect(rows[0].textContent).toContain('0.10.0');
    expect(rows[0].querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Cut sheets 2');
    expect(rows[0].querySelector('[data-ref="permissions"]')!.textContent).toBe(SCENE_READ);
    // The pinned one is in its own row, with its workspaces.
    expect(h.pin('@acme/pinned').querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Cut sheets');
  });

  it('shows a workspace title with markup as text, in a pin\'s row and in the library\'s list', async () => {
    const title = '<img src=x onerror="window.pwned=1">Sheets';
    const h = await mount(FakePackagesClient.overview({
      library: {
        path: '/lib',
        source: 'default',
        packages: [installed('@acme/nest', '0.3.0', [{ ...SHEETS, title }]), installed('@acme/other', '1.0.0', [{ ...SHEETS, title }])],
      },
      pins: [{ name: '@acme/nest', version: '0.3.0', integrity: 'sha256-a', availability: 'library', directory: '/lib/@acme/nest/0.3.0' }],
    }));
    const lines = [
      h.pin('@acme/nest').querySelector<HTMLElement>('[data-ref="workspaces"]')!,
      h.overlay.querySelector<HTMLElement>('[data-library-package="@acme/other"] [data-ref="workspaces"]')!,
    ];
    for (const line of lines) {
      expect(line.textContent).toBe(`Workspace: ${title}`);
      expect(line.querySelector('img')).toBeNull();
    }
    expect((window as any).pwned).toBeUndefined();
  });

  it('lists no library workspaces without an open project', async () => {
    const h = await mount(FakePackagesClient.overview({
      library: { path: '/lib', source: 'default', packages: [installed('@acme/nest', '0.3.0', [SHEETS])] },
      project: null,
      pins: null,
    }));
    expect(h.overlay.querySelector<HTMLElement>('[data-ref="library-workspaces"]')!.classList.contains('hidden')).toBe(true);
  });
});

describe('the render\'s missing-package banner', () => {
  it('shows the engine\'s sentence, naming the command, and no button while no install handler is set (HD31, as main wires it)', () => {
    const banner = new ErrorBanner(document.body, () => {});
    const button = document.body.querySelector<HTMLButtonElement>('[data-ref="install-missing"]')!;
    const sentence = "This project uses `@acme/feature-tests` 0.1.0, which isn't installed: `fluidcad install @acme/feature-tests@0.1.0` downloads it from the hub.";
    banner.update([], {
      message: sentence,
      packageProblems: [{ code: 'missing', name: '@acme/feature-tests', version: '0.1.0', message: sentence }],
    });
    expect(document.body.querySelector('[data-ref="message"]')!.textContent).toBe(sentence);
    expect(button.classList.contains('hidden')).toBe(true);
    expect(button.textContent).not.toMatch(/file/);
  });

  it('offers its install action on a compile error naming a missing pin once a handler is set (H11), and nothing on other errors', () => {
    const banner = new ErrorBanner(document.body, () => {});
    const install = vi.fn();
    banner.setInstallMissingHandler(install);
    const button = document.body.querySelector<HTMLButtonElement>('[data-ref="install-missing"]')!;
    banner.update([], {
      message: "This project uses `@acme/feature-tests` 0.1.0, which isn't installed.",
      packageProblems: [{ code: 'missing', name: '@acme/feature-tests', version: '0.1.0', message: '…' }],
    });
    expect(button.classList.contains('hidden')).toBe(false);
    expect(button.textContent).toBe('Install from the hub');
    button.click();
    expect(install).toHaveBeenCalledWith({ name: '@acme/feature-tests', version: '0.1.0' });
    // While the download runs, the button waits and says so.
    banner.setInstallBusy(true);
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Downloading…');
    banner.setInstallBusy(false);
    expect(button.textContent).toBe('Install from the hub');

    banner.update([], { message: 'SyntaxError: Unexpected token' });
    expect(button.classList.contains('hidden')).toBe(true);
    banner.update([], { message: 'integrity', packageProblems: [{ code: 'integrity', name: '@acme/x', version: '1.0.0', message: '…' }] });
    expect(button.classList.contains('hidden')).toBe(true);
  });
});

describe("the project's Packages: the hub (H11)", () => {
  it('offers Install from the hub on a missing pin and Find packages in the Hub panel, each closing the dialog first', async () => {
    const client = new FakePackagesClient(PINS);
    const state = new PackagesState(client);
    const onInstallMissing = vi.fn();
    const onFindPackages = vi.fn();
    const dialog = new ProjectPackagesDialog(document.body, { state, onChanged: vi.fn(), onInstallMissing, onFindPackages });
    opened.push(dialog);
    dialog.show();
    await settle();
    const overlay = document.body.querySelector<HTMLElement>('[data-role="project-packages"]')!;
    // The missing row's action; the installed rows keep theirs.
    expect(overlay.querySelectorAll('[data-ref="install-missing"]')).toHaveLength(1);
    expect(overlay.querySelector('[data-pin="@acme/feature-tests"] [data-action="copy-into-project"]')).not.toBeNull();
    overlay.querySelector<HTMLButtonElement>('[data-pin="@beta/gears"] [data-ref="install-missing"]')!.click();
    expect(onInstallMissing).toHaveBeenCalledWith({ name: '@beta/gears', version: '1.2.0' });
    expect(dialog.isOpen()).toBe(false);
    dialog.show();
    overlay.querySelector<HTMLButtonElement>('[data-ref="find-packages"]')!.click();
    expect(onFindPackages).toHaveBeenCalledTimes(1);
    expect(dialog.isOpen()).toBe(false);
  });

  it('offers neither where the engine has no hub', async () => {
    const state = new PackagesState(new FakePackagesClient(PINS));
    const dialog = new ProjectPackagesDialog(document.body, { state, onChanged: vi.fn(), onInstallMissing: vi.fn(), onFindPackages: vi.fn(), hasHub: () => false });
    opened.push(dialog);
    dialog.show();
    await settle();
    const overlay = document.body.querySelector<HTMLElement>('[data-role="project-packages"]')!;
    expect(overlay.querySelector('[data-pin="@beta/gears"]')).not.toBeNull();
    expect(overlay.querySelector('[data-ref="install-missing"]')).toBeNull();
    expect(overlay.querySelector('[data-ref="find-packages"]')!.classList.contains('hidden')).toBe(true);
  });
});

describe('the project\'s Packages without a library', () => {
  it('names no library, and offers no way into one', async () => {
    const [, kit, missing] = PINS.pins!;
    const h = await mount(FakePackagesClient.withoutLibrary({ pins: [kit, missing] }));
    expect([...h.pin('@acme/kit').querySelectorAll<HTMLElement>('[data-action]')].map((el) => el.dataset.action)).toEqual(['remove']);
    expect(h.pin('@beta/gears').querySelector('[data-ref="install-command"]')).toBeNull();
    expect(h.pin('@acme/kit').querySelector('[data-ref="where"]')!.textContent).toBe("Copied into this project's packages/ folder");
    const shown = h.overlay.cloneNode(true) as HTMLElement;
    shown.querySelectorAll('.hidden').forEach((el) => el.remove());
    expect(shown.textContent!.replace(/\s+/g, ' ')).toContain("A package loads from the project's packages/ folder.");
    expect(shown.textContent).not.toMatch(/library/);
  });

  it('removes a package from the project once it was asked for twice', async () => {
    const [, kit] = PINS.pins!;
    const h = await mount(FakePackagesClient.withoutLibrary({ pins: [kit] }));
    const press = (action: string) => h.pin('@acme/kit').querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
    const said = () => h.overlay.querySelector('[data-ref="status"]')!.textContent;
    press('remove');
    expect(h.client.drop).not.toHaveBeenCalled();
    expect(said()).toBe('Models in this project that use @acme/kit stop rendering without it.');
    press('confirm-remove');
    await settle();
    expect(h.client.drop).toHaveBeenCalledWith('@acme/kit');
    expect(h.onChanged).toHaveBeenCalledTimes(1);
    expect(said()).toBe('Removed @acme/kit 0.1.0 from this project.');
  });

  it('points an update at the Hub panel, which can make it', async () => {
    const [, kit] = PINS.pins!;
    const h = await mount(FakePackagesClient.withoutLibrary({ pins: [kit], updates: { '@acme/kit': '0.2.0' }, updatesFrom: { '@acme/kit': 'hub' } }));
    expect(h.pin('@acme/kit').querySelector<HTMLElement>('[data-ref="update"]')!.title)
      .toBe('@acme/kit 0.2.0 is on the hub. Its page in the Hub panel moves this project to it.');
  });
});
