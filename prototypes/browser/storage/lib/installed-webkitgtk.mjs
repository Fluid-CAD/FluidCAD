// The WebKitGTK installed on this machine: a current WebKit with a normal,
// persistent data store, which Playwright's connection cannot give.
import { spawn } from 'node:child_process';
import { freshProfile } from './profiles.mjs';
import { HERE } from './paths.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';
import { virtualDisplay } from './virtual-display.mjs';

async function visit(server, env, profile, name) {
  const answer = server.reported(name);
  const before = load();
  const child = spawn('dbus-run-session', ['--', 'gjs', '-m', `${HERE}/lib/webkitgtk.js`, `${server.origin}/?auto=${name}`, profile], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  const gone = new Promise((resolve) => child.on('exit', resolve));
  const value = await answer;
  setTimeout(() => child.kill(), 2000).unref();
  await gone;
  return { visit: name, store: profile === 'private' ? 'ephemeral' : 'on disk', load: before, output: output.trim(), ...value };
}

export async function installedWebKitGtk(visits) {
  const server = await serveSite();
  const display = await virtualDisplay();
  const profile = freshProfile('installed-webkitgtk');
  const results = [];
  for (const [name, isPrivate] of visits) {
    results.push(await visit(server, display.env, isPrivate ? 'private' : profile, name));
  }
  display.close();
  await server.close();
  return results;
}

export async function webKitGtkFacts() {
  report('webkitgtk-facts', await installedWebKitGtk([['facts'], ['handle'], ['writes'], ['facts', true]]));
}
