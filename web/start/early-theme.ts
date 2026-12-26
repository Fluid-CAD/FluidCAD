/**
 * The theme for the next page to begin with. The user's choice is kept with
 * the other preferences, but those are only read once a page's code runs, and
 * by then it has been painted. So whatever theme a page has on is also kept
 * where `theme.js`, which runs before, can read it at once.
 */
export class EarlyTheme {
  private static readonly KEY = 'fluidcad-theme';

  /** Keeps the theme `page` has on whenever it changes. Until it does, it is the one that is kept, or the one in the markup. */
  static follow(page: HTMLElement = document.documentElement): void {
    new MutationObserver(() => EarlyTheme.keep(page)).observe(page, { attributes: true, attributeFilter: ['data-theme'] });
  }

  private static keep(page: HTMLElement): void {
    try {
      localStorage.setItem(EarlyTheme.KEY, page.getAttribute('data-theme') ?? '');
    } catch {
      // No storage for this page: the next one begins dark.
    }
  }
}
