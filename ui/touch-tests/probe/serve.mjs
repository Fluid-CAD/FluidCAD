// Serves the probe page on the local network, so a tablet on the same Wi-Fi
// can open it: `npm run probe:touch`, then the address it prints.
//
// It serves one file and takes one kind of upload: the log a tablet sends
// with the page's "Send to the computer" button, saved as text under
// `ui/touch-tests/out/probe-logs/`. Nothing of the repository is served.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PAGE = path.join(import.meta.dirname, 'probe.html');
const LOGS = path.join(import.meta.dirname, '../out/probe-logs');
// Not 3200, where a developer's own FluidCAD tab reconnects.
const PORT = Number(process.env.PROBE_PORT) || 4310;
/** A log is a few thousand lines of text; more than this is not one. */
const MAX_LOG_BYTES = 2 * 1024 * 1024;
/** Anyone on the network can send: a run takes this many logs and no more. */
const MAX_LOGS = 200;
let saved = 0;

const server = http.createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://probe');
  if (request.method === 'GET' && (pathname === '/' || pathname === '/probe.html')) {
    // Read on every request: an edit to the page shows on the tablet's next reload.
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(fs.readFileSync(PAGE));
    return;
  }
  if (request.method === 'POST' && pathname === '/log') {
    receiveLog(request, response);
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain' });
  response.end('Not here.\n');
});

function receiveLog(request, response) {
  if (saved >= MAX_LOGS) {
    response.writeHead(429, { 'content-type': 'text/plain' });
    response.end('Enough logs for one run.\n');
    return;
  }
  const chunks = [];
  let size = 0;
  request.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_LOG_BYTES) {
      response.writeHead(413, { 'content-type': 'text/plain' });
      response.end('Too long for a log.\n');
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    if (response.writableEnded) {
      return;
    }
    // The name is this script's own: nothing the sender wrote reaches the file system as a path.
    const name = `probe-${new Date().toISOString().replace(/[:.]/g, '-')}-${String(++saved).padStart(3, '0')}.txt`;
    fs.mkdirSync(LOGS, { recursive: true });
    fs.writeFileSync(path.join(LOGS, name), Buffer.concat(chunks));
    console.log(`saved ${path.join(LOGS, name)} (${size} bytes, from ${request.socket.remoteAddress})`);
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(name);
  });
}

server.listen(PORT, '0.0.0.0', () => {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((address) => address && address.family === 'IPv4' && !address.internal)
    .map((address) => `http://${address.address}:${PORT}/`);
  console.log('The probe page is served. On the tablet, on the same network, open:');
  for (const address of addresses) {
    console.log(`  ${address}`);
  }
  if (addresses.length === 0) {
    console.log('  (this machine has no network address; only http://localhost:' + PORT + '/ answers)');
  }
  console.log(`On this machine: http://localhost:${PORT}/`);
  console.log('Logs sent from the page are saved under ui/touch-tests/out/probe-logs/. Ctrl+C stops the server.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    // A tablet's browser keeps its connection open; the server does not wait for it.
    server.closeAllConnections();
  });
}
