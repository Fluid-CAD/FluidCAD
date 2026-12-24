// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FontChoice } from '../src/api';
import { FontPicker } from '../src/interactive/tools/font-picker';

// The Text dialog's font row: families under where they come from, and, where
// the engine cannot see the computer's fonts, fonts brought into the project
// from a file or, in Chromium, from the installed ones.

const BUNDLED: FontChoice[] = [{ family: 'Liberation Mono', source: 'bundled' }, { family: 'Liberation Sans', source: 'bundled' }];

/** An engine that reads a font of each file whose text is `font of <family>`. */
class FakeEngine {
  readonly files = new Map<string, string>();
  fonts = BUNDLED;

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.endsWith('api/fonts')) {
      return Response.json({ fonts: [...this.projectFonts(), ...this.fonts] });
    }
    if (url.endsWith('api/files/write-binary')) {
      this.files.set(body.path, atob(body.data));
      return Response.json({ path: body.path, absPath: `/p/${body.path}`, size: 1 });
    }
    if (url.endsWith('api/files/delete')) {
      this.files.delete(body.path);
      return Response.json({ success: true });
    }
    return Response.json({ error: 'no such route' }, { status: 404 });
  };

  private projectFonts(): FontChoice[] {
    const families = new Map<string, string[]>();
    for (const [path, content] of this.files) {
      const family = /^font of (.*)$/m.exec(content)?.[1];
      if (family) {
        families.set(family, [...(families.get(family) ?? []), path]);
      }
    }
    return [...families].map(([family, files]) => ({ family, source: 'project', files }));
  }
}

describe('the font row of the Text dialog', () => {
  let engine: FakeEngine;
  let select: HTMLSelectElement;
  let add: HTMLElement;
  let picker: FontPicker;
  const heard: string[] = [];

  beforeEach(() => {
    engine = new FakeEngine();
    vi.stubGlobal('fetch', engine.fetch);
    heard.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as any).queryLocalFonts;
    document.body.replaceChildren();
  });

  function open(): void {
    document.body.innerHTML = '<select><option value="">Default</option></select><div></div>';
    select = document.querySelector('select')!;
    add = document.querySelector('div')!;
    picker = new FontPicker(select, add);
    picker.onChange = () => heard.push(`change ${select.value}`);
    picker.onError = (text) => text && heard.push(`error ${text}`);
    picker.onNotice = (text) => text && heard.push(`notice ${text}`);
    select.addEventListener('change', () => heard.push(`chosen ${select.value}`));
  }

  const listed = () => [...select.children].map((child) => (child instanceof HTMLOptGroupElement
    ? { [child.label]: [...child.children].map((option) => option.textContent) } : child.textContent));
  const button = (role: string) => add.querySelector<HTMLButtonElement>(`[data-role="${role}"]`)!;
  const pick = (value: string) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const addFiles = (...files: File[]) => {
    const input = add.querySelector<HTMLInputElement>('[data-role="font-input"]')!;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change'));
  };

  it('is a plain list, with no way to add, where the fonts are the machine\'s', async () => {
    engine.fonts = [{ family: 'Arial', source: 'system' }, { family: 'Verdana', source: 'system' }];
    open();
    await picker.refresh();
    expect(listed()).toEqual(['Default', 'Arial', 'Verdana']);
    expect(add.classList.contains('hidden')).toBe(true);
  });

  it('tells the project\'s fonts from the machine\'s, first', async () => {
    engine.fonts = [{ family: 'Arial', source: 'system' }];
    engine.files.set('fonts/a.ttf', 'font of Brand');
    open();
    await picker.refresh();
    expect(listed()).toEqual(['Default', { 'In this project': ['Brand'] }, { 'On this computer': ['Arial'] }]);
    expect(add.classList.contains('hidden')).toBe(true);
  });

  it('keeps a family the list lacks, before and after the list is there', async () => {
    open();
    picker.choose('fonts/Old.ttf');
    expect(select.value).toBe('fonts/Old.ttf');
    await picker.refresh();
    expect(select.value).toBe('fonts/Old.ttf');
    expect(listed()).toEqual(['Default', 'fonts/Old.ttf', 'Liberation Mono', 'Liberation Sans']);
    pick('Liberation Sans');
    await picker.refresh();
    expect(select.value).toBe('Liberation Sans');
  });

  it('puts a font file in the project and stands on its family', async () => {
    open();
    await picker.refresh();
    expect(add.classList.contains('hidden')).toBe(false);
    expect(button('font-installed').classList.contains('hidden')).toBe(true);
    addFiles(new File(['font of Brand'], 'Brand-Regular.ttf'), new File(['font of Brand'], 'Brand-Bold.ttf'));
    await vi.waitFor(() => expect(heard).toEqual(['change Brand']));
    expect([...engine.files.keys()]).toEqual(['fonts/Brand-Regular.ttf', 'fonts/Brand-Bold.ttf']);
    expect(listed()).toEqual(['Default', { 'In this project': ['Brand'] }, { 'Included with FluidCAD': ['Liberation Mono', 'Liberation Sans'] }]);
    await vi.waitFor(() => expect(select.disabled).toBe(false));
  });

  it('takes a file that is no font out again, and says so', async () => {
    open();
    await picker.refresh();
    pick('Liberation Mono');
    heard.length = 0;
    addFiles(new File(['a letter'], 'letter.ttf'));
    await vi.waitFor(() => expect(heard).toEqual(['error letter.ttf cannot be used as a font.']));
    expect(engine.files.size).toBe(0);
    expect(select.value).toBe('Liberation Mono');
  });

  it('leaves a file where it is when the engine does not say what is in it', async () => {
    open();
    await picker.refresh();
    const answer = engine.fetch;
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => (input.endsWith('api/fonts') ? Response.json({}, { status: 500 }) : answer(input, init)));
    addFiles(new File(['font of Brand'], 'brand.ttf'));
    await vi.waitFor(() => expect(heard).toEqual(['error The fonts could not be listed.']));
    expect(engine.files.size).toBe(1);
  });

  it('copies an installed family into the project once it is chosen, its four faces a file each', async () => {
    const face = (family: string, style: string, content = `font of ${family}`) => ({
      family, style, postscriptName: `${family} ${style}`.replaceAll(' ', '-'), blob: async () => new Blob([content]),
    });
    const styles = ['Regular', 'Bold', 'Italic', 'Bold Italic', 'Black'];
    (window as any).queryLocalFonts = async () => [
      ...styles.map((style) => ({ ...face('Corporate', style), blob: async () => new Blob([`font of Corporate\n${style}`]) })),
      face('Variable', 'Regular'), face('Variable', 'Bold'), face('Liberation Sans', 'Regular'),
    ];
    open();
    await picker.refresh();
    pick('Liberation Sans');
    button('font-installed').click();
    await vi.waitFor(() => expect(listed()).toEqual(['Default',
      { 'Included with FluidCAD': ['Liberation Mono', 'Liberation Sans'] },
      { 'On this computer (copied into the project)': ['Corporate', 'Variable'] }]));
    expect(select.value).toBe('Liberation Sans');
    heard.length = 0;
    pick('installed:Variable');
    await vi.waitFor(() => expect(heard).toHaveLength(2));
    // The choice itself is no family of the engine's: nobody else hears of it.
    expect(heard[0]).toBe('change Variable');
    expect(heard[1]).toContain('check that its licence allows that');
    expect([...engine.files.keys()]).toEqual(['fonts/Variable-Regular.ttf']);

    pick('installed:Corporate');
    await vi.waitFor(() => expect(engine.files.size).toBe(5));
    expect([...engine.files.keys()].slice(1)).toEqual(styles.slice(0, 4).map((style) => `fonts/Corporate-${style.replace(' ', '-')}.ttf`));
  });

  it('says so when the browser does not give the installed fonts', async () => {
    (window as any).queryLocalFonts = async () => {
      throw new DOMException('no', 'NotAllowedError');
    };
    open();
    await picker.refresh();
    button('font-installed').click();
    await vi.waitFor(() => expect(heard).toEqual(['error The browser did not give the fonts of this computer. Add a font file instead.']));
  });
});
