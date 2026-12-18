import { describe, expect, it } from 'vitest';
import { PrintRequests } from '../src/window/print-requests';

const ENGINE = 'http://127.0.0.1:3100/';
const VIEW = 'http://127.0.0.1:3100/api/print-view/0b0c1d2e-0000-4000-8000-000000000000';

describe('PrintRequests.allowed', () => {
  it('lets a page have a print view of its own engine printed', () => {
    expect(PrintRequests.allowed(VIEW, ENGINE)).toBe(true);
    expect(PrintRequests.allowed(VIEW, 'http://127.0.0.1:3100/index.html?project=x#y')).toBe(true);
    expect(PrintRequests.allowed('HTTP://127.0.0.1:3100/api/print-view/abc', ENGINE)).toBe(true);
  });

  it('refuses a print view of another engine, another site or another scheme', () => {
    for (const url of [
      'http://127.0.0.1:3101/api/print-view/abc',
      'http://localhost:3100/api/print-view/abc',
      'https://127.0.0.1:3100/api/print-view/abc',
      'https://example.com/api/print-view/abc',
    ]) {
      expect(PrintRequests.allowed(url, ENGINE), url).toBe(false);
    }
  });

  it('refuses any other page of the engine, and a print view URL with more to it', () => {
    for (const url of [
      ENGINE,
      'http://127.0.0.1:3100/api/html-view/abc/',
      'http://127.0.0.1:3100/api/package-ui/@acme/nest/0.3.0/sheets.html',
      'http://127.0.0.1:3100/api/print-view/',
      'http://127.0.0.1:3100/api/print-view/abc/',
      'http://127.0.0.1:3100/api/print-view/abc/files/x.png',
      'http://127.0.0.1:3100/api/print-view/abc?x=1',
      'http://127.0.0.1:3100/api/print-view/abc#top',
      'http://127.0.0.1:3100/api/print-view/%2e%2e',
      'http://127.0.0.1:3100/api/print-view/../html-view/abc',
      'http://127.0.0.1:3100/api/print-view/a%2Fb',
      'http://user:pass@127.0.0.1:3100/api/print-view/abc',
      'http://127.0.0.1:3100/x/api/print-view/abc',
    ]) {
      expect(PrintRequests.allowed(url, ENGINE), url).toBe(false);
    }
  });

  it('refuses a URL that is not served, and every print for a page that is not an engine\'s', () => {
    for (const url of ['data:text/html,<p>x</p>', 'file:///etc/passwd', 'javascript:print()', 'about:blank', '', 'not a url']) {
      expect(PrintRequests.allowed(url, ENGINE), url).toBe(false);
    }
    for (const page of ['fluidcad-app://start/index.html', 'file:///opt/fluidcad/static/startup.html', '', 'data:text/html,x']) {
      expect(PrintRequests.allowed(VIEW, page), page).toBe(false);
    }
  });
});

describe('PrintRequests.options', () => {
  it('saves a PDF for { pdf: true } alone, and opens the print dialog for anything else', () => {
    expect(PrintRequests.options({ pdf: true })).toEqual({ pdf: true });
    for (const raw of [undefined, null, {}, { pdf: false }, { pdf: 'yes' }, { pdf: 1 }, 'pdf', [true]]) {
      expect(PrintRequests.options(raw), JSON.stringify(raw)).toEqual({ pdf: false });
    }
  });
});

describe('PrintRequests.outcome', () => {
  it('tells the page the job went, the dialog was cancelled, or why it failed', () => {
    expect(PrintRequests.outcome(true, '')).toEqual({ result: 'printed' });
    expect(PrintRequests.outcome(false, 'cancelled')).toEqual({ result: 'cancelled' });
    expect(PrintRequests.outcome(false, 'Invalid deviceName provided')).toEqual({ result: 'failed', error: 'The print failed: Invalid deviceName provided.' });
    expect(PrintRequests.outcome(false, '')).toEqual({ result: 'failed', error: 'The print failed.' });
  });
});

describe('PrintRequests.pdfName', () => {
  it('names the PDF after the document\'s title, made a file name', () => {
    expect(PrintRequests.pdfName('Quote 42', VIEW)).toBe('Quote 42.pdf');
    expect(PrintRequests.pdfName('  Quote: bench/top <v2>?  ', VIEW)).toBe('Quote bench top v2.pdf');
    expect(PrintRequests.pdfName('..\\..\\secret', VIEW)).toBe('secret.pdf');
    expect(PrintRequests.pdfName('a\u0000b\nc', VIEW)).toBe('a b c.pdf');
    expect(PrintRequests.pdfName('x'.repeat(300), VIEW)).toBe(`${'x'.repeat(120)}.pdf`);
  });

  it('calls it Print when the document has no title, which the window reads as its URL', () => {
    expect(PrintRequests.pdfName('', VIEW)).toBe('Print.pdf');
    expect(PrintRequests.pdfName('   ', VIEW)).toBe('Print.pdf');
    expect(PrintRequests.pdfName(VIEW, VIEW)).toBe('Print.pdf');
    expect(PrintRequests.pdfName('127.0.0.1:3100/api/print-view/0b0c1d2e-0000-4000-8000-000000000000', VIEW)).toBe('Print.pdf');
    expect(PrintRequests.pdfName('...', VIEW)).toBe('Print.pdf');
  });
});
