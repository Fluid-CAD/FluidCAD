// Playwright's WebKit from its official container, for a Linux it has no
// build of its own for. The container shares the host's network, so it reaches
// the site under test. Its memory is capped: this WebKit's page process
// sometimes grows until the machine has none left. Needs podman; Ctrl+C stops it.
//
//   npm run webkit                                        (in web/browser-tests, left running)
//   BROWSER_SERVER=ws://127.0.0.1:9339/ npm run test:web:webkit
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('node_modules/playwright/package.json', import.meta.url), 'utf8'));
const child = spawn('podman', [
  'run', '--rm', '--init', '--network=host', '--ipc=host', '--name', 'fluidcad-webkit',
  '--memory=6g', '--memory-swap=6g', '--oom-score-adj=900',
  `mcr.microsoft.com/playwright:v${version}-noble`,
  'npx', '-y', `playwright@${version}`, 'run-server', '--port', '9339', '--host', '127.0.0.1',
], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
