import { describe, expect, it } from 'vitest';
import { PublicBases } from '../src/public-base.ts';
import { HtmlViewRoutes } from '../src/routes/html-view.ts';
import { PackageUiRoutes } from '../src/routes/package-ui.ts';

// Where the server's pages really are: the Host when served directly, what
// the start server's proxy announces when behind it.

const direct = { headers: { host: '127.0.0.1:3100' }, protocol: 'http', baseUrl: '/api' } as any;
const proxied = {
  headers: { host: '127.0.0.1:3100', 'x-fluidcad-public-base': 'http://localhost:4100/p/demo, https://cad.example/p/demo' },
  protocol: 'http',
  baseUrl: '/api',
} as any;

describe('PublicBases', () => {
  it('is the Host when nothing is announced, and nothing for a Host a source expression cannot hold', () => {
    expect(PublicBases.of(direct)).toEqual(['http://127.0.0.1:3100']);
    expect(PublicBases.of({ headers: { host: '[::1]:3100' }, protocol: 'http' })).toEqual([]);
    expect(PublicBases.of({ headers: {}, protocol: 'http' })).toEqual([]);
    expect(PublicBases.pathPrefix(direct.headers)).toBe('');
  });

  it('is what the proxy announced, each origin the page goes by', () => {
    expect(PublicBases.of(proxied)).toEqual(['http://localhost:4100/p/demo', 'https://cad.example/p/demo']);
    expect(PublicBases.pathPrefix(proxied.headers)).toBe('/p/demo');
    expect(PublicBases.announcedHosts(proxied.headers)).toEqual(['localhost:4100', 'cad.example']);
  });

  it('takes nothing from a header that is not well formed: the Host stands', () => {
    for (const value of [
      'localhost:4100/p/demo',
      'http://localhost:4100/p/demo; script-src *',
      'http://localhost:4100/p/demo, javascript:alert(1)',
      "http://localhost:4100/p/'unsafe-eval'",
      'http://a/p/1, http://b/p/1, http://c/p/1, http://d/p/1, http://e/p/1',
    ]) {
      const req = { headers: { host: '127.0.0.1:3100', 'x-fluidcad-public-base': value }, protocol: 'http' };
      expect(PublicBases.of(req), value).toEqual(['http://127.0.0.1:3100']);
    }
  });
});

describe('a sandboxed page behind the proxy', () => {
  it('is lent its own files under every address it goes by', () => {
    expect(HtmlViewRoutes.filesSources(direct, 'v1')).toEqual(['http://127.0.0.1:3100/api/html-view/v1/files/']);
    expect(HtmlViewRoutes.filesSources(proxied, 'v1')).toEqual([
      'http://localhost:4100/p/demo/api/html-view/v1/files/',
      'https://cad.example/p/demo/api/html-view/v1/files/',
    ]);
    expect(PackageUiRoutes.sources(proxied, '@acme/nest/0.3.0/')).toEqual([
      'http://localhost:4100/p/demo/api/package-ui/@acme/nest/0.3.0/',
      'https://cad.example/p/demo/api/package-ui/@acme/nest/0.3.0/',
    ]);
  });

  it('is addressed by a path under the proxy, which resolves against whichever origin the app page has', () => {
    expect(HtmlViewRoutes.documentUrl(direct, 'v1')).toBe('http://127.0.0.1:3100/api/html-view/v1/');
    expect(HtmlViewRoutes.documentUrl(proxied, 'v1')).toBe('/p/demo/api/html-view/v1/');
  });
});
