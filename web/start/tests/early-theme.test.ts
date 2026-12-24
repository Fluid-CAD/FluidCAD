// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { EarlyTheme } from '../early-theme.ts';

const script = readFileSync(`${import.meta.dirname}/../theme.js`, 'utf8');

describe('the theme a page begins with', () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  /** The next page as its markup and the script in its head have it. */
  const nextPage = () => {
    document.documentElement.setAttribute('data-theme', 'fluidcad-dark');
    new Function(script)();
    return document.documentElement.getAttribute('data-theme');
  };

  it('is the one the last page had on', async () => {
    expect(nextPage()).toBe('fluidcad-dark');
    const page = document.createElement('html');
    EarlyTheme.follow(page);
    page.setAttribute('data-theme', 'fluidcad-light');
    await Promise.resolve();
    expect(nextPage()).toBe('fluidcad-light');
    page.setAttribute('data-theme', 'fluidcad-dark');
    await Promise.resolve();
    expect(nextPage()).toBe('fluidcad-dark');
  });

  it('is never one it does not know', () => {
    localStorage.setItem('fluidcad-theme', '"><script>');
    expect(nextPage()).toBe('fluidcad-dark');
  });
});
