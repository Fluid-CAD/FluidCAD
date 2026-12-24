// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from '../src/ui/settings/settings-modal';
import { packageSettings } from '../src/ui/settings/package-settings';
import { PackagesState } from '../src/ui/packages/packages-state';
import type { UserPreferences } from '../src/api';
import { FakePackagesClient, settle } from './fixtures/fake-packages-client';

// Settings → Packages: the library folder (a text field the engine checks
// on Save, Browse… in the desktop app), "New packages go to", the library's
// packages with Remove, and the copy offered after the folder changed. No
// install button: packages install only from the hub (HD31) until the Hub
// panel (H11). Drafts like every tab; Remove and the copy act at once.

afterEach(() => {
  packageSettings.update({ libraryPath: '', installTarget: 'library' });
  delete (window as any).fluidcadDesktop;
  document.body.innerHTML = '';
});

function mount(client = new FakePackagesClient()) {
  const state = new PackagesState(client);
  const onLibraryChanged = vi.fn();
  const savePreference = vi.fn();
  const modal = new SettingsModal(document.body, {
    savePreference,
    resetPreferences: vi.fn(async (): Promise<UserPreferences | null> => null),
    applyPreferences: vi.fn(),
    packages: { state, onLibraryChanged },
  });
  modal.show('packages');
  const overlay = document.body.querySelector<HTMLElement>('[aria-label="Settings"]')!;
  const tab = overlay.querySelector<HTMLElement>('[data-panel="packages"]')!;
  const ref = <T extends HTMLElement>(name: string) => tab.querySelector<T>(`[data-ref="${name}"]`)!;
  const dot = () => !overlay.querySelector('[data-tab="packages"] [data-dirty]')!.classList.contains('hidden');
  const save = () => overlay.querySelector<HTMLButtonElement>('[data-ref="save"]')!;
  const type = (value: string) => {
    const input = ref<HTMLInputElement>('library-path');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  return { client, state, modal, overlay, tab, ref, dot, save, type, onLibraryChanged, savePreference };
}

describe('Settings → Packages', () => {
  it('lists the library with versions, contents and sizes, and the folder in use', async () => {
    const client = new FakePackagesClient(FakePackagesClient.overview({
      library: {
        path: '/home/me/.fluidcad/packages', source: 'default',
        packages: [FakePackagesClient.installed('@acme/kit', '0.1.0'), FakePackagesClient.installed('@acme/kit', '0.2.0'), FakePackagesClient.installed('@other/x', '1.0.0', { manifest: null, problem: "Its manifest.json can't be read." })],
      },
    }));
    const h = mount(client);
    await settle();
    const rows = [...h.ref('library-list').querySelectorAll<HTMLElement>('[data-package]')];
    expect(rows.map((row) => row.dataset.package)).toEqual(['@acme/kit@0.1.0', '@acme/kit@0.2.0', '@other/x@1.0.0']);
    expect(rows[0].textContent).toContain('2 features, 1 part · 48.6 kB');
    expect(rows[2].textContent).toContain("Its manifest.json can't be read.");
    expect(h.ref('library-hint').textContent).toContain('In use: /home/me/.fluidcad/packages (the default');
    expect(h.ref('library-path').getAttribute('placeholder')).toBe('Default folder');
  });

  it('marks the tab dirty on an edit and drops the draft on Cancel', () => {
    const h = mount();
    expect(h.dot()).toBe(false);
    h.type('/data/packages');
    expect(h.dot()).toBe(true);
    expect(h.save().disabled).toBe(false);
    h.overlay.querySelector<HTMLButtonElement>('[data-ref="cancel"]')!.click();
    h.modal.show('packages');
    expect(h.ref<HTMLInputElement>('library-path').value).toBe('');
    expect(h.dot()).toBe(false);
  });

  it('saves the library folder through the engine and follows it; the target through the preference', async () => {
    const h = mount();
    h.type('  /data/packages ');
    h.ref<HTMLSelectElement>('install-target').value = 'project';
    h.ref<HTMLSelectElement>('install-target').dispatchEvent(new Event('change'));
    h.save().click();
    expect(h.savePreference).toHaveBeenCalledWith('packageInstallTarget', 'project');
    expect(h.client.savePreferences).toHaveBeenCalledWith({ packageLibraryPath: '/data/packages' });
    await settle();
    expect(packageSettings.current).toEqual({ libraryPath: '/data/packages', installTarget: 'project' });
    expect(h.dot()).toBe(false);
    expect(h.ref('library-error').classList.contains('hidden')).toBe(true);
    expect(h.onLibraryChanged).toHaveBeenCalledTimes(1);
    // The library path never goes through the fire-and-forget save.
    expect(h.savePreference).not.toHaveBeenCalledWith('packageLibraryPath', expect.anything());
  });

  it("shows the engine's refusal of a folder and keeps the draft and the dot", async () => {
    const client = new FakePackagesClient();
    client.savePreferences.mockResolvedValueOnce({ ok: false, status: 400, error: 'The library folder must be an absolute path, not "pkgs".' } as any);
    const h = mount(client);
    h.type('pkgs');
    h.save().click();
    await settle();
    const error = h.ref('library-error');
    expect(error.classList.contains('hidden')).toBe(false);
    expect(error.textContent).toBe('The library folder must be an absolute path, not "pkgs".');
    expect(packageSettings.current.libraryPath).toBe('');
    expect(h.ref<HTMLInputElement>('library-path').value).toBe('pkgs');
    expect(h.dot()).toBe(true);
    expect(h.onLibraryChanged).not.toHaveBeenCalled();
    // Typing again clears the refusal.
    h.type('/abs/pkgs');
    expect(error.classList.contains('hidden')).toBe(true);
  });

  it('says when FLUIDCAD_PACKAGES holds the library in place', async () => {
    const h = mount(new FakePackagesClient(FakePackagesClient.overview({ library: { path: '/ci/lib', source: 'env', packages: [] } })));
    await settle();
    expect(h.ref('library-hint').textContent).toBe("FLUIDCAD_PACKAGES is set, so this engine uses /ci/lib; the folder here applies once it isn't.");
    expect(h.ref('library-list').textContent).toContain('No packages in your library yet.');
  });

  it('removes a package only after the confirmation, and refetches', async () => {
    const h = mount();
    await settle();
    const row = () => h.ref('library-list').querySelector<HTMLElement>('[data-package="@acme/kit@0.1.0"]')!;
    row().querySelector<HTMLButtonElement>('[data-action="remove"]')!.click();
    expect(h.client.remove).not.toHaveBeenCalled();
    expect(row().textContent).toContain('Projects using it will ask for it again.');
    row().querySelector<HTMLButtonElement>('[data-action="keep"]')!.click();
    expect(row().querySelector('[data-action="confirm-remove"]')).toBeNull();

    row().querySelector<HTMLButtonElement>('[data-action="remove"]')!.click();
    const fetches = h.client.overview.mock.calls.length;
    row().querySelector<HTMLButtonElement>('[data-action="confirm-remove"]')!.click();
    await settle();
    expect(h.client.remove).toHaveBeenCalledWith('@acme/kit', '0.1.0', 'library');
    expect(h.client.overview.mock.calls.length).toBeGreaterThan(fetches);
    expect(h.ref('list-status').textContent).toBe('Removed @acme/kit 0.1.0.');
    expect(h.onLibraryChanged).toHaveBeenCalled();
  });

  it('offers the old folder\'s packages after the folder changed, and copies or leaves them', async () => {
    const client = new FakePackagesClient(FakePackagesClient.overview({
      library: { path: '/new', source: 'preference', packages: [] },
      libraryOffer: { path: '/old', packages: [{ name: '@acme/kit', version: '0.1.0' }, { name: '@acme/other', version: '1.0.0' }] },
    }));
    const h = mount(client);
    await settle();
    const offer = h.ref('offer');
    expect(offer.classList.contains('hidden')).toBe(false);
    expect(offer.textContent).toContain('The folder you left, /old, still holds 2 packages (@acme/kit 0.1.0, @acme/other 1.0.0).');
    client.overviewValue = FakePackagesClient.overview({ library: { path: '/new', source: 'preference', packages: [] }, libraryOffer: null });
    offer.querySelector<HTMLButtonElement>('[data-action="copy-offer"]')!.click();
    await settle();
    expect(client.copyLibraryOffer).toHaveBeenCalledTimes(1);
    expect(h.ref('list-status').textContent).toBe('Copied 1 package into your library.');
    expect(offer.classList.contains('hidden')).toBe(true);
  });

  it('has no install button (HD31), and says where an install puts a package', async () => {
    const h = mount();
    await settle();
    expect(h.tab.querySelector('[data-ref="install"]')).toBeNull();
    expect(h.tab.textContent).not.toMatch(/Install package/);
    expect(h.tab.textContent).toContain('Where a package goes when you install it, unless you choose otherwise. This project: a copy in its packages/ folder.');
  });

  it('offers Browse… only in the desktop app, asking for a folder it may create', async () => {
    expect(mount().tab.querySelector('[data-ref="browse"]')).toBeNull();
    document.body.innerHTML = '';
    const showOpenDialog = vi.fn(async () => ['/Volumes/Team/packages']);
    (window as any).fluidcadDesktop = { isDesktop: true, showOpenDialog };
    const h = mount();
    await settle();
    h.ref<HTMLButtonElement>('browse').click();
    await settle();
    expect(showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: ['openDirectory', 'createDirectory'], defaultPath: '/lib' }));
    expect(h.ref<HTMLInputElement>('library-path').value).toBe('/Volumes/Team/packages');
    expect(h.dot()).toBe(true);
  });
});

describe('Settings → Packages: the workspaces a library package adds (WP 5.4)', () => {
  const SHEETS = { id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' };

  function withWorkspaces(workspaces: unknown[], extra: Record<string, unknown> = {}) {
    return FakePackagesClient.installed('@acme/nest', '0.3.0', {
      manifest: FakePackagesClient.manifest({ name: '@acme/nest', version: '0.3.0', workspaceApi: 1, workspaces, ...extra }),
    });
  }

  async function rowsOf(...packages: ReturnType<typeof FakePackagesClient.installed>[]) {
    const h = mount(new FakePackagesClient(FakePackagesClient.overview({ library: { path: '/lib', source: 'default', packages } })));
    await settle();
    return (key: string) => h.ref('library-list').querySelector<HTMLElement>(`[data-package="${key}"]`)!;
  }

  it('lists a package\'s workspaces beside its features and parts, with what their pages may do, and nothing for one without', async () => {
    const row = await rowsOf(withWorkspaces([SHEETS], { permissions: ['scene:read', 'selection'] }), FakePackagesClient.installed('@acme/kit', '0.1.0'));
    const nest = row('@acme/nest@0.3.0');
    expect(nest.textContent).toContain('2 features, 1 part, 1 workspace · 48.6 kB');
    expect(nest.querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Cut sheets');
    expect([...nest.querySelector('[data-ref="permissions"]')!.children].map((line) => line.textContent)).toEqual([
      'Its workspace can read the model on screen: which file is open, the name and type of each feature, '
        + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.',
      'Its workspace can see what you point at and select in the 3D view, clear the selection, '
        + 'light up faces and edges there, and ask you to click on the model to pick something.',
    ]);
    expect(nest.querySelector('[data-ref="workspace-api"]')).toBeNull();
    const kit = row('@acme/kit@0.1.0');
    expect(kit.querySelector('[data-ref="package-workspaces"]')).toBeNull();
    expect(kit.textContent).toContain('2 features, 1 part · 48.6 kB');
  });

  it('says the workspaces keep files of their own in the package\'s folder of the project, by its name, and read no other file', async () => {
    const row = await rowsOf(withWorkspaces([SHEETS, { ...SHEETS, id: 'stock', title: 'Stock' }], { permissions: ['files'] }));
    expect([...row('@acme/nest@0.3.0').querySelector('[data-ref="permissions"]')!.children].map((line) => line.textContent)).toEqual([
      'Its workspaces can keep files of their own in this project (data/@acme/nest/) and in your FluidCAD folder. They cannot read your other files.',
    ]);
  });

  it('says the workspaces read nothing when they ask for nothing, and stay off when they need a newer FluidCAD', async () => {
    const row = await rowsOf(withWorkspaces([SHEETS, { ...SHEETS, id: 'stock', title: 'Stock' }], { workspaceApi: 2 }));
    const nest = row('@acme/nest@0.3.0');
    expect(nest.querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspaces: Cut sheets, Stock');
    expect(nest.querySelector('[data-ref="workspace-api"]')!.textContent)
      .toBe('Its workspaces need a newer FluidCAD (workspace API 2; this one has 1); the rest of the package works.');
    expect(nest.querySelector('[data-ref="permissions"]')!.textContent).toBe('Its workspaces draw in their own frame and read nothing of the model.');
  });

  it('says a package\'s code runs whenever a project is open when it has providers or outputs, with workspaces or without', async () => {
    const PROVIDER_CODE = 'Its code runs in FluidCAD whenever a project is open, to work out what its workspaces and exports show.';
    const providers = [{ id: 'sheets', exportName: 'sheets', module: 'providers/sheets.provider.js', fact: true }];
    const outputsOnly = FakePackagesClient.installed('@acme/csv', '1.0.0', {
      manifest: FakePackagesClient.manifest({ name: '@acme/csv', version: '1.0.0', outputs: [{ id: 'csv' }] }),
    });
    const row = await rowsOf(withWorkspaces([SHEETS], { providers }), outputsOnly, FakePackagesClient.installed('@acme/kit', '0.1.0'));
    expect(row('@acme/nest@0.3.0').querySelector('[data-ref="provider-code"]')!.textContent).toBe(PROVIDER_CODE);
    expect(row('@acme/nest@0.3.0').querySelector('[data-ref="workspaces"]')!.textContent).toBe('Workspace: Cut sheets');
    const csv = row('@acme/csv@1.0.0');
    expect(csv.querySelector('[data-ref="provider-code"]')!.textContent).toBe(PROVIDER_CODE);
    expect(csv.querySelector('[data-ref="workspaces"]')).toBeNull();
    expect(row('@acme/kit@0.1.0').querySelector('[data-ref="provider-code"]')).toBeNull();
  });

  it('shows a workspace title with markup as text', async () => {
    const title = '<img src=x onerror="window.pwned=1">Sheets';
    const row = await rowsOf(withWorkspaces([{ ...SHEETS, title }]));
    const workspaces = row('@acme/nest@0.3.0').querySelector<HTMLElement>('[data-ref="workspaces"]')!;
    expect(workspaces.textContent).toBe(`Workspace: ${title}`);
    expect(workspaces.querySelector('img')).toBeNull();
    expect((window as any).pwned).toBeUndefined();
  });
});

describe('Settings → Packages: the hub (H11)', () => {
  function mountWithHub(status: import('../src/api').HubStatus | null) {
    const state = new PackagesState(new FakePackagesClient());
    const onFindPackages = vi.fn();
    const modal = new SettingsModal(document.body, {
      savePreference: vi.fn(),
      resetPreferences: vi.fn(async (): Promise<UserPreferences | null> => null),
      applyPreferences: vi.fn(),
      packages: { state, onLibraryChanged: vi.fn(), hub: { status: async () => status, onFindPackages } },
    });
    modal.show('packages');
    const tab = document.body.querySelector<HTMLElement>('[data-panel="packages"]')!;
    return { tab, onFindPackages, ref: (name: string) => tab.querySelector<HTMLElement>(`[data-ref="${name}"]`)! };
  }

  it('shows the hub address and who is signed in, read only', async () => {
    const h = mountWithHub({ hubUrl: 'https://hub.fluidcad.io', reachable: true, signedIn: { handle: 'acme' }, engine: '0.0.46', sdk: 1 });
    await settle();
    expect(h.ref('hub-url').textContent).toBe('https://hub.fluidcad.io');
    expect(h.ref('hub-account').textContent!.trim()).toBe('Signed in as @acme');
    expect(h.ref('hub-hint').textContent).toContain('Sign out from your handle in the Hub panel, or with fluidcad logout in a terminal.');
    expect(h.ref('hub').querySelector('input, select, textarea')).toBeNull();
  });

  it('says so when signed out, and Find packages opens the Hub panel', async () => {
    const h = mountWithHub({ hubUrl: 'http://localhost:8787', reachable: false, signedIn: null, engine: '0.0.46', sdk: 1 });
    await settle();
    expect(h.ref('hub-account').textContent).toBe('Not signed in');
    expect(h.ref('hub-hint').textContent).toContain('fluidcad login');
    expect(h.ref('hub-hint').textContent).toContain("The hub doesn't answer right now.");
    h.ref('find-packages').click();
    expect(h.onFindPackages).toHaveBeenCalledTimes(1);
  });
});

describe('Settings → Packages and the hub’s address', () => {
  it('asks the hub once the tab is shown, and not for a dialog that is closed or on another tab', async () => {
    const status = vi.fn(async () => null);
    const modal = new SettingsModal(document.body, {
      savePreference: vi.fn(), resetPreferences: vi.fn(async () => null), applyPreferences: vi.fn(),
      packages: { state: new PackagesState(new FakePackagesClient()), onLibraryChanged: vi.fn(), hub: { status, onFindPackages: vi.fn() } },
    });
    modal.show('units');
    modal.hide();
    modal.show('units');
    expect(status).not.toHaveBeenCalled();
    [...document.body.querySelectorAll<HTMLElement>('[aria-label="Settings"]')].at(-1)!.querySelector<HTMLElement>('[data-tab="packages"]')!.click();
    expect(status).toHaveBeenCalledTimes(1);
    modal.hide();
    expect(status).toHaveBeenCalledTimes(1);
    modal.show();
    expect(status).toHaveBeenCalledTimes(2);
  });
});

describe('Settings → Packages without a library', () => {
  it('leaves out the folder, where packages go and the list, and says where a package installs', async () => {
    const h = mount(new FakePackagesClient(FakePackagesClient.withoutLibrary()));
    await settle();
    const hidden = (name: string) => h.ref(name).closest('.hidden') !== h.tab.closest('.hidden');
    expect(['library-path', 'install-target', 'library-list', 'offer'].map(hidden)).toEqual([true, true, true, true]);
    const shown = h.tab.cloneNode(true) as HTMLElement;
    shown.querySelectorAll('.hidden').forEach((el) => el.remove());
    expect(shown.textContent).not.toMatch(/my library|your library/i);
    expect(shown.textContent).toContain('A package installs into the project that uses it');
    expect(h.dot()).toBe(false);

    h.client.overviewValue = FakePackagesClient.overview();
    await h.state.refresh();
    expect(['library-path', 'install-target', 'library-list'].map(hidden)).toEqual([false, false, false]);
  });

  it('says nothing of accounts or a terminal where nobody can sign in', async () => {
    const state = new PackagesState(new FakePackagesClient(FakePackagesClient.withoutLibrary()));
    const status = async () => ({ hubUrl: 'https://hub.example.com', reachable: true, signedIn: null, engine: '1.0.0', sdk: 1 });
    const modal = new SettingsModal(document.body, {
      savePreference: vi.fn(), resetPreferences: vi.fn(async () => null), applyPreferences: vi.fn(),
      packages: { state, onLibraryChanged: vi.fn(), hub: { hasAccount: () => false, status, onFindPackages: vi.fn() } },
    });
    await state.refresh();
    modal.show('packages');
    await settle();
    const hub = [...document.body.querySelectorAll<HTMLElement>('[aria-label="Settings"]')].at(-1)!.querySelector('[data-ref="hub"]')!;
    expect(hub.textContent).toContain('https://hub.example.com');
    expect(hub.textContent).toContain('Packages are found and installed from here.');
    expect(hub.textContent).not.toMatch(/sign|terminal|FLUIDCAD/i);
  });

  it('leaves out the hub where the engine has none, and the whole tab where there is no library either', async () => {
    for (const library of [true, false]) {
      const state = new PackagesState(new FakePackagesClient(library ? undefined : FakePackagesClient.withoutLibrary()));
      const status = vi.fn(async () => null);
      const modal = new SettingsModal(document.body, {
        savePreference: vi.fn(), resetPreferences: vi.fn(async () => null), applyPreferences: vi.fn(),
        packages: { state, onLibraryChanged: vi.fn(), hub: { isAvailable: () => false, status, onFindPackages: vi.fn() } },
      });
      await state.refresh();
      modal.show('packages');
      const overlay = [...document.body.querySelectorAll<HTMLElement>('[aria-label="Settings"]')].at(-1)!;
      const hidden = (selector: string) => overlay.querySelector(selector)!.classList.contains('hidden');
      expect(hidden('[data-tab="packages"]')).toBe(!library);
      expect(hidden('[data-panel="packages"]')).toBe(!library);
      expect(hidden('[data-ref="hub"]')).toBe(true);
      expect(hidden('[data-ref="find-packages"]')).toBe(true);
      expect(status).not.toHaveBeenCalled();
    }
  });
});
