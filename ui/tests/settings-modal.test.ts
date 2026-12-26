// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsModal } from '../src/ui/settings/settings-modal';
import { densityPreference, setDensityPreference } from '../src/ui/density';
import { viewerSettings } from '../src/scene/viewer-settings';
import { editorPrefs } from '../src/editor/editor-prefs';
import { newProjectDefaults } from '../src/ui/settings/new-project-defaults';
import { engineSettings } from '../src/ui/settings/engine-settings';
import { setKeptProject, type KeptProject } from '../src/project/kept-project';
import type { UserPreferences } from '../src/api';

// The Settings dialog: a gear-opened modal with one vertical tab per area.
// Tabs edit drafts; Save applies them to the live stores AND persists the
// changed keys, Cancel drops them, and a tab with an unsaved edit shows a
// dot. Reset re-applies the server's defaults through the page's own routine.

const initialWorkers = engineSettings.current.maxWorkers;

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-theme');
  // The density is the page's, and the page is every test file's: back to
  // Auto, then unmarked, so nothing here sizes another file's menus.
  setDensityPreference('auto');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.removeAttribute('data-fluidcad-app');
  localStorage.removeItem('fluidcad-density');
  sessionStorage.removeItem('fluidcad-density-touch');
  viewerSettings.update({ snapRadiusPx: 15, pickRadiusPx: 12, timelineSketchChildren: 'all', timelineShowConstraints: true, timelineShowRegions: false });
  editorPrefs.update({ fontFamily: '', fontSize: 13, wordWrap: false, openAtStartup: false });
  newProjectDefaults.update({ unit: 'mm' });
  engineSettings.update({ maxWorkers: initialWorkers });
  // Drop a pinned CPU count; the prototype's getter answers again.
  delete (navigator as { hardwareConcurrency?: number }).hardwareConcurrency;
});

/** Pin the CPU count the page sees (it bounds the workers field). */
function pinCpus(count: number): void {
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: count, configurable: true });
}

function mount() {
  const savePreference = vi.fn();
  const resetPreferences = vi.fn(async (): Promise<UserPreferences | null> => ({
    theme: 'fluidcad-dark', showGrid: true, cameraMode: 'orthographic', showBuildTimings: false,
    editorFontFamily: '', editorFontSize: 13, editorWordWrap: false, snapRadiusPx: 15, pickRadiusPx: 12, defaultProjectUnit: 'mm', editorOpen: false,
    maxWorkers: 3,
  }));
  const applyPreferences = vi.fn((prefs: UserPreferences) => {
    viewerSettings.update({ snapRadiusPx: prefs.snapRadiusPx!, pickRadiusPx: prefs.pickRadiusPx! });
    editorPrefs.update({ fontSize: prefs.editorFontSize!, fontFamily: prefs.editorFontFamily!, wordWrap: false, openAtStartup: false });
    newProjectDefaults.update({ unit: prefs.defaultProjectUnit! });
    engineSettings.update({ maxWorkers: prefs.maxWorkers! });
    document.documentElement.setAttribute('data-theme', prefs.theme);
  });
  const modal = new SettingsModal(document.body, { savePreference, resetPreferences, applyPreferences });
  const overlay = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  return { modal, overlay, savePreference, resetPreferences, applyPreferences };
}

function tabButton(overlay: HTMLElement, id: string): HTMLButtonElement {
  return overlay.querySelector<HTMLButtonElement>(`[data-tab="${id}"]`)!;
}

function dotVisible(overlay: HTMLElement, id: string): boolean {
  return !tabButton(overlay, id).querySelector('[data-dirty]')!.classList.contains('hidden');
}

function panel(overlay: HTMLElement, id: string): HTMLElement {
  return overlay.querySelector<HTMLElement>(`[data-panel="${id}"]`)!;
}

function saveButton(overlay: HTMLElement): HTMLButtonElement {
  return overlay.querySelector<HTMLButtonElement>('[data-ref="save"]')!;
}

function typeNumber(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('change'));
}

describe('SettingsModal', () => {
  it('lists the nine tabs, opens on Appearance, switches on click, and has a fixed-height box', () => {
    const { modal, overlay } = mount();
    expect(Array.from(overlay.querySelectorAll('[data-tab]')).map((b) => b.textContent)).toEqual([
      'Appearance', 'Editor', 'Sketch', 'Timeline', 'Units', 'Materials', 'Packages', 'Agent', 'Advanced',
    ]);
    expect(overlay.querySelector('[data-ref="box"]')!.className).toMatch(/\bh-\[480px\]/);
    expect(modal.isOpen()).toBe(false);
    modal.show();
    expect(modal.isOpen()).toBe(true);
    expect(panel(overlay, 'appearance').classList.contains('hidden')).toBe(false);
    tabButton(overlay, 'sketch').click();
    expect(panel(overlay, 'sketch').classList.contains('hidden')).toBe(false);
    expect(tabButton(overlay, 'sketch').getAttribute('aria-selected')).toBe('true');
    expect(saveButton(overlay).disabled).toBe(true);
  });

  it('closes on Escape, the close button and a click on the backdrop', () => {
    const { modal, overlay } = mount();
    modal.show();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(modal.isOpen()).toBe(false);
    modal.show();
    overlay.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(modal.isOpen()).toBe(false);
    modal.show();
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(modal.isOpen()).toBe(false);
  });

  it('an edit marks its tab with a dot and enables Save; nothing is applied until Save', () => {
    const { modal, overlay, savePreference } = mount();
    modal.show('sketch');
    const snap = panel(overlay, 'sketch').querySelector<HTMLInputElement>('input[type="number"]')!;
    typeNumber(snap, '25');
    expect(dotVisible(overlay, 'sketch')).toBe(true);
    expect(dotVisible(overlay, 'editor')).toBe(false);
    expect(saveButton(overlay).disabled).toBe(false);
    expect(viewerSettings.current.snapRadiusPx).toBe(15);
    expect(savePreference).not.toHaveBeenCalled();

    tabButton(overlay, 'appearance').click();
    overlay.querySelector<HTMLButtonElement>('[data-theme="fluidcad-light"]')!.click();
    expect(dotVisible(overlay, 'appearance')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBeNull();

    saveButton(overlay).click();
    expect(viewerSettings.current.snapRadiusPx).toBe(25);
    expect(savePreference).toHaveBeenCalledWith('snapRadiusPx', 25);
    expect(savePreference).not.toHaveBeenCalledWith('pickRadiusPx', expect.anything());
    expect(document.documentElement.getAttribute('data-theme')).toBe('fluidcad-light');
    expect(savePreference).toHaveBeenCalledWith('theme', 'fluidcad-light');
    expect(dotVisible(overlay, 'sketch')).toBe(false);
    expect(dotVisible(overlay, 'appearance')).toBe(false);
    expect(saveButton(overlay).disabled).toBe(true);
  });

  it('Appearance sets the control size: Automatic by default, applied and saved on Save, dropped on Cancel', () => {
    // One of the app's own pages: the density marks no other (ui/density.ts).
    document.documentElement.setAttribute('data-fluidcad-app', '');
    // Marked now: where another file has already started the density, it is not worked out again by itself.
    setDensityPreference('auto');
    const density = () => document.documentElement.getAttribute('data-density');
    // What Automatic comes to is density.test.ts's subject. Compact, unless an
    // earlier file had a finger on this page, which is not taken back. The
    // size chosen below is the other one, so that taking it shows.
    const automatic = density()!;
    expect(['compact', 'comfortable']).toContain(automatic);
    const chosen = automatic === 'compact' ? 'comfortable' : 'compact';
    const { modal, overlay, savePreference } = mount();
    modal.show('appearance');
    const select = panel(overlay, 'appearance').querySelector<HTMLSelectElement>('select[data-ref="ui-density"]')!;
    expect([...select.options].map(option => [option.value, option.textContent])).toEqual([
      ['auto', 'Automatic'], ['compact', 'Compact'], ['comfortable', 'Comfortable'],
    ]);
    expect(select.value).toBe('auto');
    // Labelled, and its hint says what the larger size is for: the app's page no longer pinch-zooms.
    expect(panel(overlay, 'appearance').querySelector<HTMLLabelElement>(`label[for="${select.id}"]`)!.textContent).toBe('Control size');
    expect(panel(overlay, 'appearance').textContent).toContain('Comfortable makes buttons, fields, rows and menus larger');
    expect(density()).toBe(automatic);

    select.value = chosen;
    select.dispatchEvent(new Event('change'));
    expect(dotVisible(overlay, 'appearance')).toBe(true);
    expect(saveButton(overlay).disabled).toBe(false);
    // A draft until Save.
    expect(density()).toBe(automatic);
    expect(savePreference).not.toHaveBeenCalled();

    saveButton(overlay).click();
    expect(density()).toBe(chosen);
    expect(densityPreference()).toBe(chosen);
    expect(savePreference).toHaveBeenCalledWith('uiDensity', chosen);
    // The theme was not touched, so it is not saved again.
    expect(savePreference).not.toHaveBeenCalledWith('theme', expect.anything());
    expect(dotVisible(overlay, 'appearance')).toBe(false);

    // The first size said outright, then cancelled: the page keeps what was saved.
    select.value = automatic;
    select.dispatchEvent(new Event('change'));
    expect(modal.hasUnsavedChanges()).toBe(true);
    overlay.querySelector<HTMLButtonElement>('[data-ref="cancel"]')!.click();
    expect(density()).toBe(chosen);
    modal.show('appearance');
    expect(select.value).toBe(chosen);
    expect(savePreference).toHaveBeenCalledTimes(1);

    // Back to Automatic, and to its size.
    select.value = 'auto';
    select.dispatchEvent(new Event('change'));
    saveButton(overlay).click();
    expect(savePreference).toHaveBeenLastCalledWith('uiDensity', 'auto');
    expect(density()).toBe(automatic);
  });

  it('Cancel drops the drafts and re-reads the stores', () => {
    const { modal, overlay, savePreference } = mount();
    modal.show('sketch');
    const snap = panel(overlay, 'sketch').querySelector<HTMLInputElement>('input[type="number"]')!;
    typeNumber(snap, '500');
    expect(snap.value).toBe('80');
    expect(modal.hasUnsavedChanges()).toBe(true);
    overlay.querySelector<HTMLButtonElement>('[data-ref="cancel"]')!.click();
    expect(modal.isOpen()).toBe(false);
    expect(modal.hasUnsavedChanges()).toBe(false);
    expect(viewerSettings.current.snapRadiusPx).toBe(15);
    expect(savePreference).not.toHaveBeenCalled();
    modal.show('sketch');
    expect(snap.value).toBe('15');
    expect(dotVisible(overlay, 'sketch')).toBe(false);
  });

  it('Editor offers "Editor default" plus installed fonts, keeps an unknown stored font visible, and saves size, wrap and startup', () => {
    editorPrefs.update({ fontFamily: 'Somewhere Else Mono' });
    const { modal, overlay, savePreference } = mount();
    modal.show('editor');
    const editor = panel(overlay, 'editor');
    const select = editor.querySelector<HTMLSelectElement>('select')!;
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels[0]).toBe('Editor default');
    expect(labels).toContain('Somewhere Else Mono (not installed here)');
    expect(select.value).toBe('Somewhere Else Mono');

    select.value = '';
    select.dispatchEvent(new Event('change'));
    typeNumber(editor.querySelector<HTMLInputElement>('input[type="number"]')!, '16');
    const [wrap, startup] = Array.from(editor.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(wrap.checked).toBe(false);
    expect(startup.checked).toBe(false);
    wrap.checked = true;
    wrap.dispatchEvent(new Event('change'));
    startup.checked = true;
    startup.dispatchEvent(new Event('change'));
    expect(editorPrefs.current.fontSize).toBe(13);

    saveButton(overlay).click();
    expect(editorPrefs.current).toEqual({ fontFamily: '', fontSize: 16, wordWrap: true, openAtStartup: true });
    expect(savePreference).toHaveBeenCalledWith('editorFontFamily', '');
    expect(savePreference).toHaveBeenCalledWith('editorFontSize', 16);
    expect(savePreference).toHaveBeenCalledWith('editorWordWrap', true);
    expect(savePreference).toHaveBeenCalledWith('editorOpen', true);
  });

  it('Timeline offers the sketch-children choice and the constraints and regions switches, and saves only what changed', () => {
    const { modal, overlay, savePreference } = mount();
    modal.show('timeline');
    const timeline = panel(overlay, 'timeline');
    const select = timeline.querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Show all', 'Show only editable features']);
    expect(select.value).toBe('all');
    const [constraints, regions] = Array.from(timeline.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(constraints.checked).toBe(true);
    expect(regions.checked).toBe(false);

    select.value = 'editable';
    select.dispatchEvent(new Event('change'));
    regions.checked = true;
    regions.dispatchEvent(new Event('change'));
    expect(dotVisible(overlay, 'timeline')).toBe(true);
    expect(viewerSettings.current.timelineSketchChildren).toBe('all');
    expect(viewerSettings.current.timelineShowRegions).toBe(false);

    saveButton(overlay).click();
    expect(viewerSettings.current.timelineSketchChildren).toBe('editable');
    expect(viewerSettings.current.timelineShowConstraints).toBe(true);
    expect(viewerSettings.current.timelineShowRegions).toBe(true);
    expect(savePreference).toHaveBeenCalledWith('timelineSketchChildren', 'editable');
    expect(savePreference).toHaveBeenCalledWith('timelineShowRegions', true);
    expect(savePreference).not.toHaveBeenCalledWith('timelineShowConstraints', expect.anything());
    expect(dotVisible(overlay, 'timeline')).toBe(false);
  });

  it('Units lists every unit and saves the pick for new projects', () => {
    const { modal, overlay, savePreference } = mount();
    modal.show('units');
    const select = panel(overlay, 'units').querySelector<HTMLSelectElement>('select')!;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['mm', 'cm', 'm', 'in', 'ft']);
    select.value = 'in';
    select.dispatchEvent(new Event('change'));
    expect(newProjectDefaults.current.unit).toBe('mm');
    saveButton(overlay).click();
    expect(newProjectDefaults.current.unit).toBe('in');
    expect(savePreference).toHaveBeenCalledWith('defaultProjectUnit', 'in');
  });

  it('Advanced drafts the maximum workers count, at least one and at most one per CPU, and saves it', () => {
    pinCpus(6);
    engineSettings.update({ maxWorkers: 4 });
    const { modal, overlay, savePreference } = mount();
    modal.show('advanced');
    const advanced = panel(overlay, 'advanced');
    expect(advanced.textContent).toContain('Maximum workers count');
    const workers = advanced.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(workers.value).toBe('4');
    expect([workers.min, workers.max]).toEqual(['1', '6']);

    typeNumber(workers, '99');
    expect(workers.value).toBe('6');
    typeNumber(workers, '0');
    expect(workers.value).toBe('1');
    expect(dotVisible(overlay, 'advanced')).toBe(true);
    expect(engineSettings.current.maxWorkers).toBe(4);
    expect(savePreference).not.toHaveBeenCalled();

    saveButton(overlay).click();
    expect(engineSettings.current.maxWorkers).toBe(1);
    expect(savePreference).toHaveBeenCalledWith('maxWorkers', 1);
    expect(dotVisible(overlay, 'advanced')).toBe(false);
  });

  it('Advanced asks first, then resets on the server at once, re-applies the defaults and drops every draft', async () => {
    const { modal, overlay, resetPreferences, applyPreferences } = mount();
    modal.show('sketch');
    typeNumber(panel(overlay, 'sketch').querySelector<HTMLInputElement>('input[type="number"]')!, '40');
    expect(dotVisible(overlay, 'sketch')).toBe(true);

    tabButton(overlay, 'advanced').click();
    const advanced = panel(overlay, 'advanced');
    const workers = advanced.querySelector<HTMLInputElement>('input[type="number"]')!;
    typeNumber(workers, '2');
    expect(dotVisible(overlay, 'advanced')).toBe(true);
    const buttons = () => Array.from(advanced.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.closest('.hidden'));
    expect(buttons().map((b) => b.textContent)).toEqual(['Reset all to defaults']);
    buttons()[0].click();
    expect(resetPreferences).not.toHaveBeenCalled();
    buttons().find((b) => b.textContent === 'Reset')!.click();
    await vi.waitFor(() => expect(applyPreferences).toHaveBeenCalledTimes(1));
    expect(resetPreferences).toHaveBeenCalledTimes(1);
    expect(viewerSettings.current.snapRadiusPx).toBe(15);
    expect(panel(overlay, 'sketch').querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe('15');
    expect(dotVisible(overlay, 'sketch')).toBe(false);
    expect(workers.value).toBe('3');
    expect(dotVisible(overlay, 'advanced')).toBe(false);
    expect(advanced.textContent).toContain('Every setting is back to its default.');
  });
});

describe('the switch for the analytics', () => {
  const usageSwitch = (overlay: HTMLElement) => panel(overlay, 'advanced').querySelector<HTMLInputElement>('input[type="checkbox"]');

  afterEach(() => setKeptProject(null as unknown as KeptProject, null as never));

  it('is not there where nothing is counted', () => {
    expect(usageSwitch(mount().overlay)).toBeNull();
  });

  it('acts on Save, and is no setting of the engine', () => {
    const usage = { shares: true, share: vi.fn((isShared: boolean) => { usage.shares = isShared; }) };
    setKeptProject({} as KeptProject, { restartEngine: async () => {}, privacy: '', usage });
    const { modal, overlay, savePreference } = mount();
    modal.show();
    const input = usageSwitch(overlay)!;
    expect(input.checked).toBe(true);
    input.click();
    expect([dotVisible(overlay, 'advanced'), usage.shares]).toEqual([true, true]);
    saveButton(overlay).click();
    expect(usage.share).toHaveBeenCalledExactlyOnceWith(false);
    expect(savePreference).not.toHaveBeenCalled();
    modal.show();
    expect(input.checked).toBe(false);
  });
});
