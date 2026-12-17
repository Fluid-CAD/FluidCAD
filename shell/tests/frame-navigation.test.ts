import { describe, expect, it } from 'vitest';
import { FrameNavigation } from '../src/window/frame-navigation';

const ENGINE = 'http://127.0.0.1:3100/';

describe('FrameNavigation.allowed', () => {
  it('lets a frame load a page of the window\'s own origin', () => {
    expect(FrameNavigation.allowed('http://127.0.0.1:3100/api/html-view/abc/', ENGINE)).toBe(true);
    expect(FrameNavigation.allowed('http://127.0.0.1:3100/api/package-ui/@acme/nest/0.3.0/sheets.html', ENGINE)).toBe(true);
    expect(FrameNavigation.allowed('HTTP://127.0.0.1:3100/x', ENGINE)).toBe(true);
  });

  it('refuses another site, another port and another scheme', () => {
    for (const url of ['https://example.com/?x=1', 'http://127.0.0.1:3101/', 'https://127.0.0.1:3100/', 'http://localhost:3100/']) {
      expect(FrameNavigation.allowed(url, ENGINE), url).toBe(false);
    }
  });

  it('refuses a document that is not served: data:, blob:, about:, file: and a shell document', () => {
    for (const url of [
      'data:text/html,<script>new WebSocket("ws://127.0.0.1:3100")</script>',
      'blob:http://127.0.0.1:3100/0b0c1d2e-0000-4000-8000-000000000000',
      'blob:null/0b0c1d2e-0000-4000-8000-000000000000',
      'about:blank',
      'file:///etc/passwd',
      'fluidcad-start://app/index.html',
      'javascript:alert(1)',
      '',
    ]) {
      expect(FrameNavigation.allowed(url, ENGINE), url).toBe(false);
    }
  });

  it('refuses every frame of a window whose own document is not served over HTTP', () => {
    expect(FrameNavigation.allowed('http://127.0.0.1:3100/', 'fluidcad-start://app/index.html')).toBe(false);
    expect(FrameNavigation.allowed('http://127.0.0.1:3100/', '')).toBe(false);
    expect(FrameNavigation.allowed('data:text/html,x', 'data:text/html,y')).toBe(false);
  });
});
