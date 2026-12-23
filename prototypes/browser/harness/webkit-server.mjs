// Playwright's WebKit, run from its official container because Playwright
// ships no WebKit build for Fedora. The container shares the host network, so
// WebKit reaches the prototypes' localhost servers.
//   npm run webkit          (leave it running; stop with Ctrl+C)
import { spawn } from 'node:child_process';
import { WEBKIT_PORT } from './browsers.mjs';

const child = spawn('podman', [
  'run', '--rm', '--init', '--network=host', '--ipc=host', '--name', 'fluidcad-webkit',
  'mcr.microsoft.com/playwright:v1.58.0-noble',
  'npx', '-y', 'playwright@1.58.0', 'run-server', '--port', String(WEBKIT_PORT), '--host', '127.0.0.1',
], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
