// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/api', () => ({ getPartCatalogFiles: vi.fn(), scanPartCatalogFile: vi.fn() }));
vi.mock('../src/ui/insert-part/part-thumbnails', () => ({
  PartThumbnailRenderer: class {
    static made: { size?: number }[] = [];
    static disposed = 0;
    constructor(options: { size?: number } = {}) {
      (this.constructor as any).made.push(options);
    }
    get lastBounds() { return null; }
    render(_objects: unknown, rootId: string) { return `data:image/png;base64,PART-${rootId}`; }
    renderAssembly() { return 'data:image/png;base64,ASSEMBLY'; }
    dispose() { (this.constructor as any).disposed += 1; }
  },
}));
import type { PartPick, PartPickRequest, PartPickSession } from '../src/workspace/workspace-picks';

// The tests share one module registry (isolate: false), and the Insert
// dialog's test imports the same grid (part-picker.ts) over its own mock of
// the api: each file must evaluate the grid over its own mock. So this file
// loads its modules after a reset, and resets again when it is done.
let api: typeof import('../src/api');
let PartThumbnailRenderer: any;
let PartDescriptions: typeof import('../src/ui/insert-part/part-descriptions').PartDescriptions;
let PartPickerDialog: typeof import('../src/ui/insert-part/part-picker-dialog').PartPickerDialog;
type PartPickerDialog = import('../src/ui/insert-part/part-picker-dialog').PartPickerDialog;

beforeAll(async () => {
  vi.resetModules();
  api = await import('../src/api');
  ({ PartThumbnailRenderer } = await import('../src/ui/insert-part/part-thumbnails'));
  ({ PartDescriptions } = await import('../src/ui/insert-part/part-descriptions'));
  ({ PartPickerDialog } = await import('../src/ui/insert-part/part-picker-dialog'));
});

afterAll(() => {
  vi.resetModules();
});

// The part picker for workspaces (docs/workspace-panels-plan.md, WP 5.10): the
// Insert dialog's grid (PartPicker, which the Insert dialog's own tests
// cover as it is there) in a dialog of its own that a framed workspace opens
// from a click, and the description of what the user chose. The catalog's
// routes and the thumbnail renderer are fakes; the grid, the tiles and the
// dialog are the real ones over jsdom.

const SCHEMA = {
  kind: 'part', definitionKind: 'generated', id: 'gear', label: 'Gear', icon: '../icons/gear.svg',
  params: { teeth: { type: 'number', label: 'Teeth', default: 12 } }, layout: ['teeth'], connectors: [], assetBase: { layout: 'definition' },
};
const FILES = [
  { absPath: '/ws/parts/bracket.part.js', path: 'parts/bracket.part.js' },
  { absPath: '/ws/frame.assembly.js', path: 'frame.assembly.js' },
  { absPath: '/lib/@acme/kit/0.1.0/spacer.part.js', path: '@acme/kit/spacer.part.js', package: { name: '@acme/kit', version: '0.1.0', availability: 'dependency' } },
  { absPath: '/lib/@zeta/rails/1.0.0/rail.part.js', path: '@zeta/rails/rail.part.js', package: { name: '@zeta/rails', version: '1.0.0', availability: 'library' } },
];
const LENGTH = { label: 'Length', controlType: 'number', defaultValue: 50, currentValue: 50, min: 10, description: 'Along the rail' };
const SIDE = { label: 'Side', controlType: 'select', defaultValue: 'left', currentValue: 'left', options: [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }] };

function scanOf(absPath: string): unknown {
  if (absPath.endsWith('bracket.part.js')) {
    return {
      file: absPath, unit: 'mm', errors: [], assemblies: [],
      parts: [
        { exportName: 'bracket', partName: 'Bracket', kind: 'value', rootId: 'b', objects: [], params: [LENGTH, SIDE], configurations: [{ name: 'Long', values: { Length: 80 } }] },
        { exportName: 'gear', partName: 'Gear', kind: 'value', rootId: 'g', objects: [], params: [], definitionKind: 'generated', schema: SCHEMA, assetUrls: { definition: {}, class: {} } },
      ],
    };
  }
  if (absPath.endsWith('frame.assembly.js')) {
    return {
      file: absPath, unit: 'mm', errors: [], parts: [],
      assemblies: [{ exportName: 'frame', kind: 'assembly', exportKind: 'value', assemblyName: 'Frame', instances: [], mates: [], objects: [], params: [] }],
    };
  }
  const name = absPath.includes('spacer') ? 'spacer' : 'rail';
  return {
    file: absPath, unit: 'mm', errors: [], assemblies: [],
    parts: [{ exportName: name, partName: name[0].toUpperCase() + name.slice(1), kind: 'value', rootId: name, objects: [], params: [] }],
  };
}

let root: HTMLElement;
let dialog: PartPickerDialog;
let session: PartPickSession | null;

beforeEach(() => {
  vi.clearAllMocks();
  root = document.createElement('div');
  document.body.append(root);
  vi.mocked(api.getPartCatalogFiles).mockResolvedValue(FILES as any);
  vi.mocked(api.scanPartCatalogFile).mockImplementation(async (absPath: string) => scanOf(absPath) as any);
  dialog = new PartPickerDialog(root);
  session = null;
});

afterEach(() => {
  session?.cancel();
  root.remove();
});

const overlay = () => root.querySelector<HTMLElement>('[data-ref="part-picker"]')!;
const ref = <T extends HTMLElement>(name: string) => overlay().querySelector<T>(`[data-ref="${name}"]`)!;
const tiles = () => [...overlay().querySelectorAll<HTMLButtonElement>('[data-kind]')].filter(tile => !tile.classList.contains('hidden'));
const names = () => tiles().map(tile => tile.querySelector('span.text-xs')!.textContent);
const tile = (name: string) => tiles().find(each => each.querySelector('span.text-xs')!.textContent === name)!;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** Open the picker for `over` and wait for the grid; the answer is in `result` (wrapped, as an async function would wait on a promise it returns). */
async function open(over: Partial<PartPickRequest> = {}, expected = ['Bracket', 'Frame', 'Spacer']): Promise<{ result: Promise<PartPick[] | null> }> {
  session = dialog.open({ workspace: 'Sheets', kinds: ['part', 'assembly'], multiple: false, quantities: false, hint: null, ...over });
  await vi.waitFor(() => expect(names()).toEqual(expected));
  return { result: session.result };
}

describe('PartPickerDialog: what it says', () => {
  it('names the workspace that asks, shows its hint as the workspace\'s words, as text, and says what the workspace can do with a pick', async () => {
    await open({ multiple: true, hint: '<b>The parts</b> to nest' });
    expect(overlay().classList.contains('hidden')).toBe(false);
    expect(ref('title').textContent).toBe('Choose parts and assemblies for Sheets');
    expect(ref('hint').classList.contains('hidden')).toBe(false);
    expect(ref('hint').textContent!.replace(/\s+/g, ' ').trim()).toBe('Sheets: <b>The parts</b> to nest');
    expect(ref('hint').querySelector('b')).toBeNull();
    expect(ref('grant').textContent).toBe('Sheets can then see what you choose, read its parameters, and build it with other values to read the results. '
      + 'It keeps them until you remove them from its title bar. Your files are not changed.');
    expect(ref('grant').textContent).toBe(PartPickerDialog.grant('Sheets'));
    // The keyboard is the dialog's, so Esc reaches it from the workspace's frame.
    expect(document.activeElement).toBe(ref('box'));
  });

  it('titles what is asked for: one or several, parts, assemblies or both; no hint line without a hint', async () => {
    expect(PartPickerDialog.title({ workspace: 'Sheets', kinds: ['part', 'assembly'], multiple: false })).toBe('Choose a part or an assembly for Sheets');
    expect(PartPickerDialog.title({ workspace: 'Sheets', kinds: ['part'], multiple: false })).toBe('Choose a part for Sheets');
    expect(PartPickerDialog.title({ workspace: 'Sheets', kinds: ['assembly'], multiple: false })).toBe('Choose an assembly for Sheets');
    expect(PartPickerDialog.title({ workspace: 'Sheets', kinds: ['part'], multiple: true })).toBe('Choose parts for Sheets');
    expect(PartPickerDialog.title({ workspace: 'Sheets', kinds: ['assembly'], multiple: true })).toBe('Choose assemblies for Sheets');
    await open();
    expect(ref('hint').classList.contains('hidden')).toBe(true);
  });
});

describe('PartPickerDialog: what it lists', () => {
  it('lists what the Insert dialog lists: the project\'s parts and assemblies, the pinned packages\', the library\'s behind the toggle; never a generated definition', async () => {
    await open();
    expect(overlay().querySelector('[data-generated]')).toBeNull();
    expect(api.scanPartCatalogFile).not.toHaveBeenCalledWith('/lib/@zeta/rails/1.0.0/rail.part.js', expect.anything());
    const toggle = ref<HTMLInputElement>('show-library');
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(names()).toEqual(['Bracket', 'Frame', 'Spacer', 'Rail']));
    expect(overlay().querySelector('[data-ref="library-heading"]')!.classList.contains('hidden')).toBe(false);
    // The filter chips, a radio group of this picker's own.
    const chips = [...overlay().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(chips.map(chip => chip.dataset.filter)).toEqual(['all', 'parts', 'assemblies']);
    expect(chips.every(chip => chip.name !== 'insert-filter')).toBe(true);
    chips[2].checked = true;
    chips[2].dispatchEvent(new Event('change'));
    expect(names()).toEqual(['Frame']);
  });

  it('lists only the kinds asked for, without the chips', async () => {
    await open({ kinds: ['part'] }, ['Bracket', 'Spacer']);
    expect(overlay().querySelectorAll('input[type="radio"]')).toHaveLength(0);
    session!.cancel();
    await open({ kinds: ['assembly'] }, ['Frame']);
  });

  it('draws each tile from the scan, with its picture, its name and its file', async () => {
    await open();
    expect(tile('Bracket').querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,PART-b');
    expect(tile('Bracket').textContent).toContain('parts/bracket.part.js');
    expect(tile('Bracket').title).toBe('Choose Bracket');
    expect(tile('Frame').querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,ASSEMBLY');
  });
});

describe('PartPickerDialog: choosing', () => {
  it('one export without multiple: choosing another lets the first go, a second click lets it go, Choose is off until something is chosen', async () => {
    const { result: answer } = await open();
    expect(ref<HTMLButtonElement>('choose-btn').disabled).toBe(true);
    tile('Bracket').click();
    expect(tile('Bracket').getAttribute('aria-pressed')).toBe('true');
    expect(tile('Bracket').textContent).toContain('Chosen');
    tile('Frame').click();
    expect(tile('Bracket').getAttribute('aria-pressed')).toBe('false');
    expect(tile('Frame').getAttribute('aria-pressed')).toBe('true');
    expect(ref('chosen-note').textContent).toBe('1 chosen');
    tile('Frame').click();
    expect(ref<HTMLButtonElement>('choose-btn').disabled).toBe(true);
    tile('Spacer').click();
    ref<HTMLButtonElement>('choose-btn').click();
    await expect(answer).resolves.toEqual([{
      absPath: '/lib/@acme/kit/0.1.0/spacer.part.js', path: '@acme/kit/spacer.part.js', exportName: 'spacer', kind: 'part', name: 'Spacer',
      package: { name: '@acme/kit', version: '0.1.0' },
    }]);
    expect(overlay().classList.contains('hidden')).toBe(true);
    expect(dialog.isOpen).toBe(false);
  });

  it('several with multiple: each tile in or out, answered in the order chosen, each once, with no count', async () => {
    const { result: answer } = await open({ multiple: true });
    tile('Frame').click();
    tile('Spacer').click();
    tile('Bracket').click();
    tile('Spacer').click();
    expect(ref('chosen-note').textContent).toBe('2 chosen');
    ref<HTMLButtonElement>('choose-btn').click();
    const picked = await answer;
    expect(picked!.map(pick => [pick.path, pick.exportName, pick.kind, pick.name])).toEqual([
      ['frame.assembly.js', 'frame', 'assembly', 'Frame'],
      ['parts/bracket.part.js', 'bracket', 'part', 'Bracket'],
    ]);
    expect(picked!.every(pick => !('quantity' in pick))).toBe(true);
  });

  it('counts with quantities: each click adds one, the − takes one back, answered with the count', async () => {
    const { result: answer } = await open({ multiple: true, quantities: true });
    tile('Bracket').click();
    tile('Bracket').click();
    tile('Bracket').click();
    tile('Frame').click();
    expect(tile('Bracket').textContent).toContain('× 3');
    tile('Bracket').querySelector<HTMLButtonElement>('button')!.click();
    expect(tile('Bracket').textContent).toContain('× 2');
    expect(ref('chosen-note').textContent).toBe('2 chosen, 3 in all');
    expect(tile('Bracket').title).toBe('Add one Bracket');
    ref<HTMLButtonElement>('choose-btn').click();
    expect((await answer)!.map(pick => [pick.exportName, pick.quantity])).toEqual([['bracket', 2], ['frame', 1]]);
  });

  // The − was laid out by the tile's
  // hover alone, and a finger does not hover.
  it('the − is there for a finger whenever the tile has an instance to take back, and never otherwise', async () => {
    await open({ multiple: true, quantities: true });
    const minus = () => tile('Bracket').querySelector<HTMLButtonElement>('button')!;
    // Laid out without hover where the pointer is coarse, but only while it shows...
    expect(minus().classList.contains('pointer-coarse:not-[.hidden]:flex')).toBe(true);
    // ...which it does not on a tile with nothing chosen,
    expect(minus().classList.contains('hidden')).toBe(true);
    tile('Bracket').click();
    expect(minus().classList.contains('hidden')).toBe(false);
    // and no longer once the last instance is taken back.
    minus().click();
    expect(minus().classList.contains('hidden')).toBe(true);
  });

  it('counts one export without multiple: another tile starts over at one', async () => {
    const { result: answer } = await open({ quantities: true });
    tile('Bracket').click();
    tile('Bracket').click();
    tile('Frame').click();
    tile('Frame').click();
    ref<HTMLButtonElement>('choose-btn').click();
    expect((await answer)!.map(pick => [pick.exportName, pick.quantity])).toEqual([['frame', 2]]);
  });
});

describe('PartPickerDialog: closing', () => {
  for (const [how, close] of [
    ['Cancel', () => ref<HTMLButtonElement>('cancel-btn').click()],
    ['the close button', () => ref<HTMLButtonElement>('close-btn').click()],
    ['Esc', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['a click beside it', () => overlay().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))],
    ['the workspace going away', () => session!.cancel()],
  ] as const) {
    it(`answers null on ${how}, with what was chosen dropped`, async () => {
      const { result: answer } = await open({ multiple: true });
      tile('Bracket').click();
      close();
      await expect(answer).resolves.toBeNull();
      expect(dialog.isOpen).toBe(false);
      expect(overlay().classList.contains('hidden')).toBe(true);
    });
  }

  it('one at a time: a second open while one is up answers null at once and changes nothing; the next one after it starts clean', async () => {
    const { result: first } = await open({ multiple: true });
    tile('Bracket').click();
    const second = dialog.open({ workspace: 'Other', kinds: ['part'], multiple: false, quantities: false, hint: null });
    await expect(second.result).resolves.toBeNull();
    expect(ref('title').textContent).toBe('Choose parts and assemblies for Sheets');
    expect(dialog.isOpen).toBe(true);
    ref<HTMLButtonElement>('choose-btn').click();
    expect((await first)!.map(pick => pick.exportName)).toEqual(['bracket']);
    await open();
    expect(tile('Bracket').getAttribute('aria-pressed')).toBe('false');
  });

  it('frees the grid\'s thumbnail renderer when it closes', async () => {
    const disposed = (PartThumbnailRenderer as any).disposed;
    await open();
    ref<HTMLButtonElement>('cancel-btn').click();
    expect((PartThumbnailRenderer as any).disposed).toBeGreaterThan(disposed);
  });

  it('lends a framed workspace the picker and the descriptions', async () => {
    const parts = dialog.workspaceParts();
    expect(parts.picking()).toBe(false);
    const picked = parts.pick({ workspace: 'Sheets', kinds: ['part'], multiple: false, quantities: false, hint: null });
    expect(parts.picking()).toBe(true);
    await vi.waitFor(() => expect(names()).toEqual(['Bracket', 'Spacer']));
    picked.cancel();
    await expect(picked.result).resolves.toBeNull();
    expect(parts.picking()).toBe(false);
  });
});

describe('PartDescriptions', () => {
  const bracket: PartPick = { absPath: '/ws/parts/bracket.part.js', path: 'parts/bracket.part.js', exportName: 'bracket', kind: 'part', name: 'Bracket' };

  it('describes a pick from the catalog\'s scan: the unit, each parameter at its default with its limits, the rows, and a larger picture', async () => {
    const made = (PartThumbnailRenderer as any).made.length;
    const disposed = (PartThumbnailRenderer as any).disposed;
    await expect(PartDescriptions.describe(bracket)).resolves.toEqual({
      unit: 'mm',
      parameters: [
        { name: 'Length', value: 50, type: 'number', min: 10, description: 'Along the rail' },
        { name: 'Side', value: 'left', type: 'select', options: [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }] },
      ],
      configurations: [{ name: 'Long', values: { Length: 80 } }],
      thumbnail: 'data:image/png;base64,PART-b',
    });
    expect(api.scanPartCatalogFile).toHaveBeenCalledWith('/ws/parts/bracket.part.js', undefined);
    // A renderer of its own for the one picture, freed after it.
    expect((PartThumbnailRenderer as any).made.slice(made)).toEqual([{ size: 256 }]);
    expect((PartThumbnailRenderer as any).disposed).toBe(disposed + 1);
  });

  it('describes an assembly with its solved picture', async () => {
    const described = await PartDescriptions.describe({ absPath: '/ws/frame.assembly.js', path: 'frame.assembly.js', exportName: 'frame', kind: 'assembly', name: 'Frame' });
    expect(described).toMatchObject({ parameters: [], configurations: [], thumbnail: 'data:image/png;base64,ASSEMBLY' });
  });

  it('rejects with a sentence when the export is gone, does not build, or the server cannot answer', async () => {
    await expect(PartDescriptions.describe({ ...bracket, exportName: 'gone' })).rejects.toThrow('parts/bracket.part.js no longer exports the part gone.');
    vi.mocked(api.scanPartCatalogFile).mockResolvedValueOnce({ file: '', parts: [], assemblies: [], errors: [{ exportName: 'bracket', message: 'Boom' }] } as any);
    await expect(PartDescriptions.describe(bracket)).rejects.toThrow('parts/bracket.part.js · bracket does not build: Boom');
    vi.mocked(api.scanPartCatalogFile).mockResolvedValueOnce(null);
    await expect(PartDescriptions.describe(bracket)).rejects.toThrow('FluidCAD could not read parts/bracket.part.js now.');
    await settle();
  });
});

describe('PartPickerDialog: without a library', () => {
  it('has no way to show library parts, asked each time it opens', async () => {
    let hasLibrary = false;
    root.replaceChildren();
    dialog = new PartPickerDialog(root, { hasLibrary: () => hasLibrary });
    await open();
    const option = () => ref('library-option').classList.contains('hidden');
    expect(option()).toBe(true);
    session!.cancel();
    hasLibrary = true;
    await open();
    expect(option()).toBe(false);
  });
});
