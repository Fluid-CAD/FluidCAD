// Generated projects. Nothing here is a copy of a real one.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DIST } from './paths.mjs';

/** Same content on every run: a small linear generator instead of Math.random. */
function random(seed) {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

function source(name, bytes, next) {
  let text = `import { sketch, extrude } from "fluidcad/core";\n\nexport const ${name} = part("${name}", () => {\n`;
  while (text.length < bytes) {
    text += `  const d${Math.floor(next() * 1e6)} = extrude(${(next() * 100).toFixed(2)}).name("Extrude ${Math.floor(next() * 99)}");\n`;
  }
  return `${text}});\n`;
}

function noise(bytes, next) {
  const buffer = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) {
    buffer[i] = next() * 256;
  }
  return buffer;
}

/** Text shaped like a `.brep` cache: rows of coordinates. */
function brep(bytes, next) {
  const rows = [];
  let length = 0;
  while (length < bytes) {
    const row = `1 ${(next() * 200 - 100).toFixed(15)} ${(next() * 200 - 100).toFixed(15)} ${(next() * 200 - 100).toFixed(15)} \n`;
    rows.push(row);
    length += row.length;
  }
  return rows.join('');
}

function small(next) {
  const files = { 'fluidcad.json': '{\n  "name": "generated",\n  "units": "mm"\n}\n', 'README.md': '# Generated\n', 'init.js': 'export default {};\n', '.gitignore': 'node_modules\n*.crswap\n' };
  for (const name of ['base', 'lid', 'hinge', 'pin', 'knob']) {
    files[`parts/${name}.part.js`] = source(name, 1500 + next() * 6000, next);
  }
  files['assemblies/box.assembly.js'] = source('box', 5000, next);
  return files;
}

function packages(next) {
  const files = small(next);
  for (let p = 0; p < 10; p++) {
    const root = `packages/@vendor${p % 3}/kit-${p}/1.${p}.0`;
    files[`${root}/manifest.json`] = JSON.stringify({ name: `@vendor${p % 3}/kit-${p}`, version: `1.${p}.0` }, null, 2);
    for (let i = 0; i < 20; i++) {
      files[`${root}/parts/part-${i}.part.js`] = source(`part${i}`, 1000 + next() * 9000, next);
    }
    for (let i = 0; i < 6; i++) {
      files[`${root}/docs/page-${i}.md`] = `# Page ${i}\n`.padEnd(3000, 'Some documentation text. ');
    }
    for (let i = 0; i < 2; i++) {
      files[`${root}/docs/images/shot-${i}.png`] = noise(40_000, next);
    }
  }
  return files;
}

const FIXTURES = {
  small,
  packages,
  asset: (next) => ({ ...small(next), 'imports/housing.brep': brep(30 * 2 ** 20, next) }),
};

export function writeTree(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(`${root}/${path}`), { recursive: true });
    writeFileSync(`${root}/${path}`, content);
  }
}

/** The fixture's folder, generated on first use. */
export function fixture(name) {
  const root = `${DIST}/fixtures/${name}`;
  if (!existsSync(root)) {
    writeTree(root, FIXTURES[name](random(7)));
  }
  return root;
}

export function listFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.slice(root.length + 1))
    .sort();
}
