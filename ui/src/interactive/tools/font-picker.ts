import { getFonts, type FontChoice } from '../../api';
import { deleteProjectFile, writeProjectBinaryFile } from '../../editor/editor-api';
import { Base64 } from '../../helpers/base64';
import { InstalledFonts, type FontUpload, type InstalledFace } from './installed-fonts';

/** The folder of the project the engine looks for fonts in. */
const FONT_FOLDER = 'fonts';

/** What an installed font's option holds before its name: it is no font of the engine's until it is copied. */
const INSTALLED = 'installed:';

const GROUPS: readonly { source: FontChoice['source']; label: string }[] = [
  { source: 'project', label: 'In this project' },
  { source: 'bundled', label: 'Included with FluidCAD' },
  { source: 'system', label: 'On this computer' },
];

/**
 * The families of the Text dialog's font row, under where they come from
 * once that is more than one place. Where the engine cannot see the
 * computer's fonts, in a browser, a font is brought into the project from its
 * file, or in Chromium from the ones installed.
 */
export class FontPicker {
  /** Another family is chosen than before, by the picker itself: a font was brought in. */
  onChange?: () => void;
  /** A font could not be brought in, or null once that is past. */
  onError?: (text: string | null) => void;
  /** What to know of a font that was, or null once that is past. */
  onNotice?: (text: string | null) => void;

  private readonly fileInput: HTMLInputElement;
  private readonly fileButton: HTMLButtonElement;
  private readonly installedButton: HTMLButtonElement;
  private fonts: FontChoice[] = [];
  /** The computer's families, once the user asked for them. */
  private installed = new Map<string, InstalledFace[]>();
  /** The family the row stood on last, for when it is on an installed one. */
  private family = '';

  /** `add` holds the buttons that bring a font in. Made before the row's own control, whose changes it holds back while a font is copied. */
  constructor(private readonly select: HTMLSelectElement, private readonly add: HTMLElement) {
    add.classList.add('hidden', 'gap-1.5');
    add.insertAdjacentHTML('beforeend', `
      <button type="button" data-role="font-file" class="btn btn-xs btn-outline flex-1"
        title="Copy a font file into the project's ${FONT_FOLDER} folder">Add font file…</button>
      <button type="button" data-role="font-installed" class="btn btn-xs btn-outline flex-1"
        title="Choose from the fonts of this computer; the one you choose is copied into the project">Installed…</button>
      <input data-role="font-input" type="file" accept=".ttf,.otf,.ttc,.woff,.woff2" multiple class="hidden" />
    `);
    this.fileButton = add.querySelector('[data-role="font-file"]')!;
    this.installedButton = add.querySelector('[data-role="font-installed"]')!;
    this.fileInput = add.querySelector('[data-role="font-input"]')!;
    this.installedButton.classList.toggle('hidden', !InstalledFonts.offered);
    this.fileButton.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', () => {
      const files = [...this.fileInput.files ?? []].map((file) => ({ name: file.name, content: file }));
      this.fileInput.value = '';
      void this.bring(async () => files);
    });
    this.installedButton.addEventListener('click', () => void this.listInstalled());
    select.addEventListener('change', (event) => {
      this.onNotice?.(null);
      if (select.value.startsWith(INSTALLED)) {
        event.stopImmediatePropagation();
        void this.copyInstalled(select.value.slice(INSTALLED.length));
      } else {
        this.family = select.value;
      }
    });
  }

  /** Lists the families there are now. */
  async refresh(): Promise<void> {
    this.setFonts(await getFonts() ?? []);
  }

  /** Fills the row, which stays on its family. */
  setFonts(fonts: FontChoice[]): void {
    this.fonts = fonts;
    const canAdd = fonts.length > 0 && fonts.every(({ source }) => source !== 'system');
    this.add.classList.toggle('hidden', !canAdd);
    this.add.classList.toggle('flex', canAdd);
    this.list();
  }

  /** Puts the row on a family, `''` for the default. One that is not offered (a font file's path, a family that is not here) is listed too, so that editing something else does not drop it. */
  choose(family: string): void {
    this.list(family);
  }

  /** The family the row stands on: not an installed one, which is only being copied. */
  private get standing(): string {
    return this.select.value.startsWith(INSTALLED) ? this.family : this.select.value;
  }

  private list(family = this.standing): void {
    this.family = family;
    const groups = GROUPS
      .map(({ source, label }) => ({ label, options: this.fonts.filter((font) => font.source === source).map((font) => FontPicker.option(font.family)) }))
      .filter(({ options }) => options.length > 0);
    if (this.installed.size > 0) {
      const known = new Set(this.fonts.map((font) => font.family.toLowerCase()));
      const others = [...this.installed.keys()].filter((name) => !known.has(name.toLowerCase()));
      groups.push({ label: 'On this computer (copied into the project)', options: others.map((name) => FontPicker.option(name, INSTALLED + name)) });
    }
    const [standard] = this.select.options;
    const offered = family === '' || this.fonts.some((font) => font.family === family);
    this.select.replaceChildren(standard, ...(offered ? [] : [FontPicker.option(family)]),
      ...(groups.length > 1 ? groups.map(({ label, options }) => FontPicker.group(label, options)) : groups.flatMap(({ options }) => options)));
    this.select.value = family;
  }

  private async listInstalled(): Promise<void> {
    this.onError?.(null);
    try {
      this.installed = await InstalledFonts.families();
    } catch {
      this.installed = new Map();
    }
    this.list();
    if (this.installed.size === 0) {
      this.onError?.('The browser did not give the fonts of this computer. Add a font file instead.');
      return;
    }
    try {
      this.select.showPicker();
    } catch {
      // The click that asked is too long ago: the list is there to be opened.
      this.select.focus();
    }
  }

  private async copyInstalled(family: string): Promise<void> {
    if (await this.bring(() => InstalledFonts.files(this.installed.get(family) ?? []))) {
      this.onNotice?.(`${family} was copied into the project's ${FONT_FOLDER} folder. Whoever you give the project gets the font too: check that its licence allows that.`);
    }
  }

  /** Puts the files in the project and the row on the family they are of; answers whether it did. A file the engine finds no font in is taken out again. */
  private async bring(files: () => Promise<FontUpload[]>): Promise<boolean> {
    this.setBusy(true);
    this.onError?.(null);
    this.onNotice?.(null);
    const written = new Map<string, string>();
    try {
      for (const { name, content } of await files()) {
        const { path } = await writeProjectBinaryFile(`${FONT_FOLDER}/${name}`, await Base64.fromBlob(content), 'unique');
        written.set(path, name);
      }
      const fonts = await getFonts();
      if (fonts === null) {
        throw new Error('The fonts could not be listed.');
      }
      this.fonts = fonts;
      const brought = this.fonts.filter((font) => font.files?.some((file) => written.has(file)));
      const unread = [...written.keys()].filter((path) => !brought.some((font) => font.files!.includes(path)));
      await Promise.all(unread.map((path) => deleteProjectFile(path)));
      if (unread.length > 0) {
        this.onError?.(`${unread.map((path) => written.get(path)).join(', ')} cannot be used as a font.`);
      }
      if (brought.length > 0) {
        this.choose(brought[0].family);
        this.onChange?.();
      }
      return brought.length > 0;
    } catch (error) {
      this.onError?.(error instanceof Error ? error.message : 'The font could not be added.');
      return false;
    } finally {
      this.list();
      this.setBusy(false);
    }
  }

  private setBusy(busy: boolean): void {
    for (const control of [this.fileButton, this.installedButton, this.select]) {
      control.disabled = busy;
    }
  }

  private static option(family: string, value = family): HTMLOptionElement {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = family;
    return option;
  }

  private static group(label: string, options: HTMLOptionElement[]): HTMLOptGroupElement {
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...options);
    return group;
  }
}
