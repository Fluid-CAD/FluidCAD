import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { serve } from '../../harness/serve.mjs';
import { buildSite } from './build.mjs';
import { fixture, listFiles } from './fixtures.mjs';
import { DIST } from './paths.mjs';

/** The prototype page, the generated projects, and a place for a page to leave the archives it packed. */
export async function serveSite({ port = 0, onReport = () => {} } = {}) {
  await buildSite();
  const waiting = new Map();
  const server = await serve({
    port,
    mounts: { '/': `${DIST}/site` },
    async handler(req, res, url) {
      const manifest = url.pathname.match(/^\/fixtures\/(\w+)\/manifest$/);
      if (manifest) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(listFiles(fixture(manifest[1]))));
        return true;
      }
      const file = url.pathname.match(/^\/fixtures\/(\w+)\/file\/(.+)$/);
      if (file && listFiles(fixture(file[1])).includes(decodeURIComponent(file[2]))) {
        res.writeHead(200).end(readFileSync(`${fixture(file[1])}/${decodeURIComponent(file[2])}`));
        return true;
      }
      const upload = url.pathname.match(/^\/upload\/([\w.-]+)$/);
      if (upload && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        mkdirSync(`${DIST}/uploads`, { recursive: true });
        writeFileSync(`${DIST}/uploads/${upload[1]}.fluidproj`, Buffer.concat(chunks));
        res.writeHead(204).end();
        return true;
      }
      const answer = url.pathname.match(/^\/report\/(\w+)$/);
      if (answer && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(chunk);
        }
        const value = JSON.parse(Buffer.concat(chunks));
        waiting.get(answer[1])?.(value);
        onReport(answer[1], value);
        res.writeHead(204).end();
        return true;
      }
      return false;
    },
  });
  /** Resolves with what the next page opened at `/?auto=<name>` reports. */
  const reported = (name, timeoutMs = 40_000) => new Promise((resolve) => {
    waiting.set(name, resolve);
    setTimeout(resolve, timeoutMs, { error: `no report in ${timeoutMs} ms` }).unref();
  });
  return { ...server, reported };
}
