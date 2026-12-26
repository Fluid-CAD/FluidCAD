import { onThemeChange } from '../../scene/theme-colors';
import { DENSITY_PREFERENCES, densityPreference, setDensityPreference, type DensityPreference } from '../density';
import { FIELD_LABEL, SELECT, field, type PersistPreference, type SettingsContext, type SettingsTab } from './settings-tab';

const DARK_THEME = 'fluidcad-dark';
const LIGHT_THEME = 'fluidcad-light';

// Each card previews its own theme — its background and text are that
// theme's, whichever theme the dialog itself is drawn in — and the chosen
// one carries the primary border.
const CARD = 'flex-1 flex flex-col items-center gap-2 rounded-lg border-2 px-3 py-3 cursor-pointer text-xs';
const CARD_IDLE = `${CARD} border-base-content/15 hover:border-base-content/40`;
const CARD_ACTIVE = `${CARD} border-primary`;

const DENSITY_LABELS: Record<DensityPreference, string> = {
  auto: 'Automatic',
  compact: 'Compact',
  comfortable: 'Comfortable',
};
// Also where someone who needs larger controls is told to look: a pinch no
// longer zooms the app's page (styles.css holds it back, or a finger on a
// panel zoomed the whole layout off screen), so this is the way to enlarge
// them from inside the app.
const DENSITY_HINT =
  'Comfortable makes buttons, fields, rows and menus larger: for a finger or a pen, or for anyone who finds them '
  + 'too small to hit. Automatic chooses it once a touch screen or a pen is in use.';

function currentTheme(): string {
  return document.documentElement.getAttribute('data-theme') || DARK_THEME;
}

/**
 * Dark or light, and how large the controls are. Applied on Save; the top
 * bar's toggle switches the theme preference at once.
 */
export class AppearanceTab implements SettingsTab {
  readonly id = 'appearance';
  readonly label = 'Appearance';
  private cards = new Map<string, HTMLButtonElement>();
  private draft = currentTheme();
  private density!: HTMLSelectElement;
  private densityDraft: DensityPreference = densityPreference();

  mount(root: HTMLElement, ctx: SettingsContext): void {
    const label = document.createElement('p');
    label.className = `${FIELD_LABEL} mb-2`;
    label.textContent = 'Theme';
    root.appendChild(label);

    const row = document.createElement('div');
    row.className = 'flex gap-3 mb-5';
    root.appendChild(row);

    for (const [theme, text, swatch] of [
      [DARK_THEME, 'Dark', 'bg-[#1d232a] border-[#3a4149]'],
      [LIGHT_THEME, 'Light', 'bg-[#f5f5f5] border-[#d0d0d0]'],
    ] as const) {
      const card = document.createElement('button');
      card.type = 'button';
      card.dataset.theme = theme;
      card.innerHTML = `<span class="w-full h-10 rounded border ${swatch}"></span><span>${text}</span>`;
      // The preview colours, fixed rather than tokens: a token would follow the page's theme.
      card.style.background = theme === DARK_THEME ? '#2a323c' : '#ffffff';
      card.style.color = theme === DARK_THEME ? '#d5d8dc' : '#333333';
      card.addEventListener('click', () => {
        this.draft = theme;
        this.paint();
        ctx.changed();
      });
      row.appendChild(card);
      this.cards.set(theme, card);
    }

    // The top-bar toggle can switch the theme while the dialog is open; a
    // draft that only mirrored the old value would then read as an edit.
    onThemeChange(() => {
      if (!this.isDirty()) {
        return;
      }
      this.paint();
    });

    this.density = document.createElement('select');
    this.density.className = SELECT;
    this.density.dataset.ref = 'ui-density';
    for (const value of DENSITY_PREFERENCES) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = DENSITY_LABELS[value];
      this.density.appendChild(option);
    }
    this.density.addEventListener('change', () => {
      const value = DENSITY_PREFERENCES.find(preference => preference === this.density.value);
      if (!value) {
        return;
      }
      this.densityDraft = value;
      ctx.changed();
    });
    const densityField = field('Control size', this.density, DENSITY_HINT);
    this.density.id = 'settings-ui-density';
    densityField.querySelector('label')!.htmlFor = this.density.id;
    root.appendChild(densityField);
    this.sync();
  }

  sync(): void {
    this.draft = currentTheme();
    this.densityDraft = densityPreference();
    this.paint();
  }

  isDirty(): boolean {
    return this.draft !== currentTheme() || this.densityDraft !== densityPreference();
  }

  save(persist: PersistPreference): void {
    if (this.draft !== currentTheme()) {
      document.documentElement.setAttribute('data-theme', this.draft);
      persist('theme', this.draft);
    }
    if (this.densityDraft !== densityPreference()) {
      setDensityPreference(this.densityDraft);
      persist('uiDensity', this.densityDraft);
    }
  }

  private paint(): void {
    for (const [theme, card] of this.cards) {
      card.className = theme === this.draft ? CARD_ACTIVE : CARD_IDLE;
      card.setAttribute('aria-pressed', String(theme === this.draft));
    }
    this.density.value = this.densityDraft;
  }
}
