import { afterEach, describe, expect, it, vi } from 'vitest';
import { info } from '../../common/log.js';

describe('info', () => {
  const before = process.env.FLUIDCAD_LOG;

  afterEach(() => {
    if (before === undefined) {
      delete process.env.FLUIDCAD_LOG;
    } else {
      process.env.FLUIDCAD_LOG = before;
    }
    vi.restoreAllMocks();
  });

  function printed(setting: string | undefined): { out: number; err: number } {
    if (setting === undefined) {
      delete process.env.FLUIDCAD_LOG;
    } else {
      process.env.FLUIDCAD_LOG = setting;
    }
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    info('a progress line');
    return { out: out.mock.calls.length, err: err.mock.calls.length };
  }

  it('writes to standard output by default, and for a value it does not know', () => {
    expect(printed(undefined)).toEqual({ out: 1, err: 0 });
    vi.restoreAllMocks();
    expect(printed('loud')).toEqual({ out: 1, err: 0 });
  });

  it('writes to standard error when FLUIDCAD_LOG is stderr', () => {
    expect(printed('stderr')).toEqual({ out: 0, err: 1 });
  });

  it('writes nothing when FLUIDCAD_LOG is silent', () => {
    expect(printed('silent')).toEqual({ out: 0, err: 0 });
  });
});
