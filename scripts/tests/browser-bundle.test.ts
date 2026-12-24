import { describe, expect, it } from 'vitest';
import { BrowserBundle } from '../browser-bundle.ts';

describe('the browser bundle', () => {
  it.each(BrowserBundle.ENTRIES)('takes %s with no stand-in for a Node module', async (entry) => {
    expect(await BrowserBundle.problemsOf(entry)).toEqual([]);
  });

  it('is refused for a module that needs Node', async () => {
    expect((await BrowserBundle.problemsOf('lib/platform/node.ts')).join('\n')).toContain('Could not resolve "fs"');
  });
});
