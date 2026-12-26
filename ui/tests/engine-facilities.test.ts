import { describe, expect, it, vi } from 'vitest';
import { EngineFacilities } from '../src/engine-facilities';

describe('what the page takes the engine to have', () => {
  it('is everything until told otherwise, by an engine that does not say as well', () => {
    const facilities = new EngineFacilities();
    expect(facilities.current).toEqual({ hub: true, account: true, agent: true });
    facilities.update(undefined);
    expect(facilities.current).toEqual({ hub: true, account: true, agent: true });
  });

  it('tells who follows at once, then on each change alone', () => {
    const facilities = new EngineFacilities();
    const listener = vi.fn();
    facilities.follow(listener);
    expect(listener).toHaveBeenCalledTimes(1);
    facilities.update({ hub: true, agent: true, pages: true });
    expect(listener).toHaveBeenCalledTimes(1);
    facilities.update({ hub: true, account: false, agent: false, pages: false });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(facilities.current).toEqual({ hub: true, account: false, agent: false });
  });
});
