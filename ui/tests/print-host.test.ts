// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopPrintResult } from '../src/desktop';
import { PrintHost, type NativePrint, type PrintRequest } from '../src/workspace/print-host';

// The page's side of printing a workspace's document (workspace plan 3.3.1,
// WP C2): the document held by the engine as a print view, printed natively
// by the desktop shell or from a hidden frame of the page, and forgotten
// once the print is over. The engine's routes are a fake fetch that counts
// its calls; the frame is jsdom's, whose window never loads the view: its
// `load` and the print script's messages are dispatched by the tests.

const REQUEST: PrintRequest = { html: '<!doctype html><p>Quote</p>', title: 'Quote', pdf: false };
const ID = '6f1c2d3e-0000-4000-8000-000000000001';

/** What the engine was asked, in order. */
let calls: { method: string; url: string; body: unknown }[];
/** What the engine answers a POST with: its status and its body. */
let held: [number, unknown];
/** The desktop shell's print, or null for a browser; what it was asked. */
let native: NativePrint | null;
let nativeCalls: { url: string; options: { pdf?: boolean } }[];
let host: PrintHost;

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const printFrame = () => document.querySelector<HTMLIFrameElement>('iframe');
const asked = () => calls.map(({ method, url }) => `${method} ${url}`);

/** A message as the print script sends it, from `source` (default the print frame's window). */
function say(data: unknown, source: Window | null = printFrame()!.contentWindow): void {
  window.dispatchEvent(new MessageEvent('message', { data, source }));
}
const told = (type: string) => ({ channel: 'fluidcad-print', version: 1, type });

/** A shell's print that answers each of `answers` in turn. */
function shell(...answers: DesktopPrintResult[]): NativePrint {
  return async (url, options) => {
    nativeCalls.push({ url, options });
    return answers.shift()!;
  };
}

beforeEach(() => {
  calls = [];
  held = [200, { id: ID }];
  native = null;
  nativeCalls = [];
  document.body.innerHTML = '';
  host = new PrintHost({
    fetch: (async (input: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push({ method, url: String(input), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      const [status, body] = method === 'POST' ? held : [200, { id: ID, closed: true }];
      return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
    }) as typeof fetch,
    nativePrint: () => native,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('PrintHost, in a browser', () => {
  it('holds the document, prints it in a hidden frame sandboxed to scripts and modals, and is closed at that frame\'s afterprint', async () => {
    const printed = host.print(REQUEST, new AbortController().signal);
    await settle();
    expect(calls).toEqual([{ method: 'POST', url: 'api/print-view', body: { html: REQUEST.html, title: 'Quote' } }]);
    const frame = printFrame()!;
    expect(frame.getAttribute('sandbox')).toBe('allow-modals allow-scripts');
    expect(frame.getAttribute('src')).toBe(`api/print-view/${ID}`);
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.tabIndex).toBe(-1);
    frame.dispatchEvent(new Event('load'));
    say(told('beforeprint'));
    say(told('afterprint'));
    await expect(printed).resolves.toBe('closed');
    // The frame is gone, and the engine forgets the view.
    expect(printFrame()).toBeNull();
    await settle();
    expect(asked()).toEqual(['POST api/print-view', `DELETE api/print-view/${ID}`]);
  });

  it('sends no title when the request has none', async () => {
    const printed = host.print({ ...REQUEST, title: null }, new AbortController().signal);
    await settle();
    say(told('afterprint'));
    await printed;
    expect(calls[0].body).toEqual({ html: REQUEST.html });
  });

  it('hears only its frame\'s window, and only the print script\'s messages', async () => {
    const printed = host.print(REQUEST, new AbortController().signal);
    let done = false;
    void printed.then(() => {
      done = true;
    });
    await settle();
    const other = document.body.appendChild(document.createElement('iframe'));
    say(told('afterprint'), window);
    say(told('afterprint'), other.contentWindow);
    say(told('afterprint'), null);
    for (const data of [null, 'afterprint', { ...told('afterprint'), channel: 'fluidcad-frame' }, { ...told('afterprint'), version: 2 }, told('printed')]) {
      say(data);
    }
    await settle();
    expect(done).toBe(false);
    expect(printFrame()).not.toBeNull();
    say(told('afterprint'));
    await expect(printed).resolves.toBe('closed');
  });

  it('gives up a print that does not start in 60 seconds: the frame comes down, and the engine forgets the view', async () => {
    vi.useFakeTimers();
    const printed = host.print(REQUEST, new AbortController().signal);
    const outcome = printed.then(() => 'resolved', (err: Error) => err.message);
    await vi.advanceTimersByTimeAsync(PrintHost.START_MS - 1);
    expect(printFrame()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toBe('The print did not start in 60 seconds.');
    expect(printFrame()).toBeNull();
    expect(asked()).toEqual(['POST api/print-view', `DELETE api/print-view/${ID}`]);
  });

  it('once the print dialog is up, waits for it as long as 30 minutes', async () => {
    vi.useFakeTimers();
    const printed = host.print(REQUEST, new AbortController().signal);
    const outcome = printed.then(() => 'resolved', (err: Error) => err.message);
    await vi.advanceTimersByTimeAsync(PrintHost.START_MS - 1000);
    say(told('beforeprint'));
    await vi.advanceTimersByTimeAsync(PrintHost.DIALOG_MS - 1);
    expect(printFrame()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toBe('The print dialog was open for 30 minutes, so the print was given up.');
    expect(printFrame()).toBeNull();
    expect(asked()).toEqual(['POST api/print-view', `DELETE api/print-view/${ID}`]);
  });

  it('takes the frame down at its second load: the document went elsewhere', async () => {
    const printed = host.print(REQUEST, new AbortController().signal);
    await settle();
    const frame = printFrame()!;
    frame.dispatchEvent(new Event('load'));
    expect(printFrame()).toBe(frame);
    frame.dispatchEvent(new Event('load'));
    await expect(printed).rejects.toThrow('The document to print tried to leave its frame.');
    expect(printFrame()).toBeNull();
    // Gone, the frame is not heard.
    say(told('afterprint'), frame.contentWindow);
    await settle();
    expect(asked()).toEqual(['POST api/print-view', `DELETE api/print-view/${ID}`]);
  });

  it('ends when its signal aborts: the frame comes down; aborted before the frame, none is built', async () => {
    const closing = new AbortController();
    const printed = host.print(REQUEST, closing.signal);
    await settle();
    expect(printFrame()).not.toBeNull();
    closing.abort();
    await expect(printed).rejects.toThrow('The workspace closed before the print was over.');
    expect(printFrame()).toBeNull();

    const early = new AbortController();
    const never = host.print(REQUEST, early.signal);
    early.abort();
    await expect(never).rejects.toThrow('The workspace closed before the print was over.');
    expect(printFrame()).toBeNull();
    await settle();
    expect(asked()).toEqual(['POST api/print-view', `DELETE api/print-view/${ID}`, 'POST api/print-view', `DELETE api/print-view/${ID}`]);
  });

  it('tells the engine\'s refusal of the document, and builds no frame', async () => {
    held = [413, { error: 'The document is over 4194304 bytes.', code: 'too-large' }];
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('The document is over 4194304 bytes.');
    held = [500, null];
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('The document could not be held for printing (HTTP 500).');
    held = [200, { id: '../files' }];
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('The document could not be held for printing (HTTP 200).');
    expect(printFrame()).toBeNull();
    expect(asked()).toEqual(['POST api/print-view', 'POST api/print-view', 'POST api/print-view']);
  });
});

describe('PrintHost, on the desktop', () => {
  it('has the shell print the view at its absolute address, with pdf, and tells what the shell says; no frame is built', async () => {
    native = shell({ result: 'printed' }, { result: 'cancelled' }, { result: 'saved', path: '/home/user/Quote.pdf' });
    await expect(host.print(REQUEST, new AbortController().signal)).resolves.toBe('printed');
    await expect(host.print(REQUEST, new AbortController().signal)).resolves.toBe('cancelled');
    await expect(host.print({ ...REQUEST, pdf: true }, new AbortController().signal)).resolves.toBe('saved');
    const url = new URL(`api/print-view/${ID}`, document.baseURI).href;
    expect(url.startsWith('http')).toBe(true);
    expect(nativeCalls).toEqual([{ url, options: { pdf: false } }, { url, options: { pdf: false } }, { url, options: { pdf: true } }]);
    expect(printFrame()).toBeNull();
    await settle();
    expect(asked().filter(call => call.startsWith('DELETE'))).toHaveLength(3);
  });

  it('rejects with the shell\'s sentence when it could not print, and forgets the view all the same', async () => {
    native = shell({ result: 'failed', error: 'The print failed: no printers.' }, { result: 'unknown' } as unknown as DesktopPrintResult);
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('The print failed: no printers.');
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('The document could not be printed.');
    native = async () => {
      throw new Error('This page may not print that address.');
    };
    await expect(host.print(REQUEST, new AbortController().signal)).rejects.toThrow('This page may not print that address.');
    await settle();
    expect(asked().filter(call => call.startsWith('DELETE'))).toHaveLength(3);
  });

  it('finds the shell\'s print on the page; a shell older than the page has none, and prints from the frame', async () => {
    expect(PrintHost.desktopPrint()).toBeNull();
    vi.stubGlobal('fluidcadDesktop', { isDesktop: true });
    expect(PrintHost.desktopPrint()).toBeNull();
    const printHtml = vi.fn(async () => ({ result: 'printed' }) as DesktopPrintResult);
    vi.stubGlobal('fluidcadDesktop', { isDesktop: true, printHtml });
    const found = PrintHost.desktopPrint()!;
    await expect(found('http://localhost/api/print-view/x', { pdf: true })).resolves.toEqual({ result: 'printed' });
    expect(printHtml).toHaveBeenCalledWith('http://localhost/api/print-view/x', { pdf: true });
  });
});
