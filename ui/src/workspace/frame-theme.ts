import type { FrameTheme } from './frame-bridge';

/**
 * The app's look as a package workspace's frame is told it (plan 2.11,
 * "Theme"). A frame is its own document: the app's stylesheet does not
 * reach into it, so the page is handed the theme's name, whether it is
 * dark, and the values of the colour variables below, which the workspace
 * client sets on the frame's own root. Read from `<html>`, where the theme
 * (`data-theme`) is set.
 */
export class FrameThemes {
  /**
   * The colour variables a frame is told: the theme's colours as daisyUI
   * names them (`ui/src/styles.css`). A fixed list: a frame learns these of
   * the app's page and nothing else.
   */
  static readonly VARIABLES: readonly string[] = [
    '--color-base-100', '--color-base-200', '--color-base-300', '--color-base-content',
    '--color-primary', '--color-primary-content',
    '--color-secondary', '--color-secondary-content',
    '--color-accent', '--color-accent-content',
    '--color-neutral', '--color-neutral-content',
    '--color-info', '--color-info-content',
    '--color-success', '--color-success-content',
    '--color-warning', '--color-warning-content',
    '--color-error', '--color-error-content',
  ];

  /** The theme a page starts with when `<html>` names none (`ui/index.html`). */
  private static readonly DEFAULT_NAME = 'fluidcad-dark';

  /** The theme on screen now. A variable the page does not define is left out. */
  static read(): FrameTheme {
    const root = document.documentElement;
    const style = getComputedStyle(root);
    const name = root.getAttribute('data-theme') || FrameThemes.DEFAULT_NAME;
    const vars: Record<string, string> = {};
    for (const variable of FrameThemes.VARIABLES) {
      const value = style.getPropertyValue(variable).trim();
      if (value !== '') {
        vars[variable] = value;
      }
    }
    return { name, scheme: FrameThemes.scheme(name, style.getPropertyValue('color-scheme')), vars };
  }

  /**
   * Call `listener` with the theme whenever `<html data-theme>` changes, as
   * `ui/src/scene/theme-colors.ts` watches it. Returns the unsubscribe.
   */
  static observe(listener: (theme: FrameTheme) => void): () => void {
    const observer = new MutationObserver(() => listener(FrameThemes.read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }

  /** Dark or light: what the theme's `color-scheme` says, else what its name says, else dark (the app's default). */
  private static scheme(name: string, colorScheme: string): 'dark' | 'light' {
    const said = colorScheme.trim().split(/\s+/)[0];
    if (said === 'dark' || said === 'light') {
      return said;
    }
    return /(^|-)light$/.test(name) ? 'light' : 'dark';
  }
}
