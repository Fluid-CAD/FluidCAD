// Archives this app did not make: a desktop project zipped by hand, and hostile ones.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import JSZip from '../../../../node_modules/jszip/lib/index.js';
import { makeFolder } from './folder.mjs';
import { DIST } from './paths.mjs';
import { inEachEngine } from './profiles.mjs';
import { report } from './results.mjs';
import { serveSite } from './server.mjs';

const zipOf = (entries) => {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) { zip.file(name, content, { createFolders: false }); }
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** `zip -r project.zip project`, as a file manager does it: everything sits under the folder's name. */
function zippedFolder() {
  const folder = makeFolder('zipped');
  mkdirSync(`${folder}/node_modules/dep`, { recursive: true });
  writeFileSync(`${folder}/node_modules/dep/index.js`, 'x');
  const target = `${DIST}/zipped.zip`;
  rmSync(target, { force: true });
  execFileSync('zip', ['-q', '-r', target, 'zipped'], { cwd: `${DIST}/folders` });
  return readFileSync(target);
}

function zippedSymlink() {
  const folder = makeFolder('zipped-link');
  symlinkSync('/etc/hostname', `${folder}/link.txt`);
  const target = `${DIST}/zipped-link.zip`;
  rmSync(target, { force: true });
  execFileSync('zip', ['-q', '-r', '--symlinks', target, '.'], { cwd: folder });
  return readFileSync(target);
}

export async function foreignArchives() {
  const marker = { 'fluidcad.json': '{}' };
  const archives = {
    'folder zipped by hand': zippedFolder(),
    'with macOS extras': await zipOf({ 'p/fluidcad.json': '{}', 'p/a.js': 'x', 'p/.DS_Store': 'x', '__MACOSX/p/._a.js': 'x' }),
    'climbs out with ..': await zipOf({ ...marker, '../../evil.js': 'x' }),
    '.. in the middle': await zipOf({ ...marker, 'a/../../evil.js': 'x' }),
    'absolute path': await zipOf({ ...marker, '/etc/evil.js': 'x' }),
    'Windows drive': await zipOf({ ...marker, 'C:/evil.js': 'x' }),
    'backslashes': await zipOf({ ...marker, '..\\evil.js': 'x' }),
    'symbolic link': zippedSymlink(),
    'not a ZIP': Buffer.from('hello'),
  };
  const server = await serveSite();
  const results = await inEachEngine(async ({ page }) => {
    await page.goto(server.origin);
    const value = {};
    for (const [name, bytes] of Object.entries(archives)) {
      value[name] = await page.evaluate(async (base64) => {
        const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        try {
          const { files } = await P.readProjectFile(data);
          return [...files.keys()].slice(0, 12).join(', ');
        } catch (error) {
          return `refused, ${error.name}: ${error.message.slice(0, 110)}`;
        }
      }, bytes.toString('base64'));
    }
    return value;
  });
  await server.close();
  report('foreign-archives', results);
}
