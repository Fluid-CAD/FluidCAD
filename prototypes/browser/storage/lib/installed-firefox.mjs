// The Firefox installed on this machine, headless and with a throwaway profile.
// Nothing drives it: the page runs by itself and posts what it found, so the
// result is free of anything an automation build changes.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { freshProfile } from './profiles.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';

const BINARY = process.env.FIREFOX ?? '/usr/lib64/firefox/firefox';
const PREFERENCES = {
  'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.enabled': false, 'app.normandy.enabled': false, 'app.update.enabled': false, 'services.settings.server': 'data:,',
  'browser.sessionstore.resume_from_crash': false,
};

async function visit(server, profile, name, { isPrivate = false } = {}) {
  const url = `${server.origin}/?auto=${name}`;
  const answer = server.reported(name);
  const child = spawn(BINARY, ['--headless', '--no-remote', '--profile', profile, ...(isPrivate ? ['--private-window', url] : [url])], { stdio: 'ignore' });
  const before = load();
  const value = await answer;
  const gone = new Promise((resolve) => child.on('exit', resolve));
  child.kill('SIGTERM');
  await gone;
  return { visit: name, private: isPrivate, load: before, ...value };
}

export async function installedFirefox() {
  const server = await serveSite();
  const profile = freshProfile('installed-firefox');
  writeFileSync(`${profile}/user.js`, Object.entries(PREFERENCES).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join(''));
  const results = [];
  for (const [name, options] of [['facts'], ['handle'], ['writes'], ['facts', { isPrivate: true }], ['handle', { isPrivate: true }], ['writes', { isPrivate: true }]]) {
    results.push(await visit(server, profile, name, options));
  }
  await server.close();
  report('installed-firefox', results);
}
