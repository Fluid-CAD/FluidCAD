// Chromium checks files written to a real folder with Google's download
// service. Here that service is a local stand-in, so the request can be read,
// delayed and answered without anything leaving the machine.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { makeFolder } from './folder.mjs';
import { DIST } from './paths.mjs';
import { openRealFolder } from './profiles.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';

const EXTENSIONS = ['js', 'part.js', 'mjs', 'ts', 'json', 'md', 'txt', 'svg', 'png', 'step', 'brep', 'stl', 'ttf', 'css', 'html', 'fluidproj', 'zip'];

/** Verdict numbers of `ClientDownloadResponse`: 0 safe, 1 dangerous, 2 uncommon. */
const verdict = (value) => Buffer.from([0x08, value]);

function printable(body) {
  return [...body.toString('latin1').matchAll(/[\x20-\x7e]{5,}/g)].map(([text]) => text);
}

export async function safeBrowsing() {
  const tls = `${DIST}/tls`;
  mkdirSync(tls, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=sb-ssl.google.com', '-keyout', `${tls}/key.pem`, '-out', `${tls}/cert.pem`], { stdio: 'ignore' });
  const requests = [];
  let answer = { value: 0, delay: 0 };
  const service = createServer({ key: readFileSync(`${tls}/key.pem`), cert: readFileSync(`${tls}/cert.pem`) }, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) { chunks.push(chunk); }
    requests.push({ path: req.url.split('?')[0], bytes: Buffer.concat(chunks) });
    setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(verdict(answer.value)), answer.delay);
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));

  const server = await serveSite();
  const folder = makeFolder('safe-browsing');
  const { context, page } = await openRealFolder(server, folder, {
    args: [`--host-resolver-rules=MAP sb-ssl.google.com 127.0.0.1:${service.address().port}, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`, '--ignore-certificate-errors'],
  });
  const results = { load: load(), asksPerExtension: {} };
  const write = (path, content = 'const secretDesign = 1;\n') => page.evaluate(async ([name, text]) => {
    const start = performance.now();
    const outcome = await P.live.store.write(name, text).then(() => 'written', (error) => `${error.name}: ${error.message}`);
    return { outcome, ms: Math.round(performance.now() - start) };
  }, [path, content]);

  for (const extension of EXTENSIONS) {
    const before = requests.length;
    const { ms } = await write(`parts/file.${extension}`);
    results.asksPerExtension[extension] = { requests: requests.length - before, ms };
  }
  requests.length = 0;
  await write('parts/bracket.part.js');
  const [request] = requests;
  results.request = request && {
    path: request.path, bytes: request.bytes.length, readableText: printable(request.bytes),
    holdsFileContent: request.bytes.includes('secretDesign'), holdsFolderPath: request.bytes.includes(DIST),
  };
  requests.length = 0;
  results.savedTwice = [await write('parts/bracket.part.js'), await write('parts/bracket.part.js', 'const b = 2;\n'), { requests: requests.length }];
  for (const delay of [300, 2000, 20_000]) {
    answer = { value: 0, delay };
    results[`answerAfter${delay}ms`] = await write('parts/bracket.part.js', `const delay = ${delay};\n`);
  }
  for (const [name, value] of [['dangerous', 1], ['uncommon', 2]]) {
    answer = { value, delay: 0 };
    results[`verdict ${name}`] = { ...(await write('parts/bracket.part.js', `const verdict = "${name}";\n`)), onDisk: readFileSync(`${folder}/parts/bracket.part.js`, 'utf8').trim() };
  }
  await context.close();
  await server.close();
  service.closeAllConnections();
  service.close();
  report('safe-browsing', results);
}
