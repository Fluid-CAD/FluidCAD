import fs from 'node:fs';
import path from 'node:path';
import { Packages } from './packages.ts';
import type { Files } from './engine.ts';

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="teal"/></svg>\n';
const FONT = new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, '../fonts/liberation/LiberationMono-Regular.ttf')));

/**
 * A folder of files that ask for each other in every way a page's files do:
 * what a bundler writes and what a person does by hand.
 */
function page(title: string, more = ''): Files {
  return {
    'main.html': `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${title}</title>
<link rel="modulepreload" crossorigin href="./js/main.js">
<link rel="stylesheet" crossorigin href="./css/main.css">
${more}
<script>window.problems = []; addEventListener('error', (event) => problems.push(event.message || event.target.outerHTML), true);</script>
<script src="js/classic.js"></script>
<script type="module" crossorigin src="./js/main.js"></script>
<script type="module">import { a } from './js/a.js'; window.inline = a();</script>
<style>#styled { background-image: url('img/dot.png'); }</style>
</head>
<body>
<h1 id="styled">${title}</h1>
<img id="picture" src="img/dot.png" alt=""><img id="set" srcset="img/dot.png 1x, img/box.svg?x=1 2x" alt=""><img id="gone" src="img/none.png" alt="">
<div id="late"></div>
</body>
</html>
`,
    'css/main.css': '@import "./more/theme.css";\n@font-face { font-family: Own; src: url(../font.ttf) format("truetype"); }\nh1 { font-family: Own; }\n',
    'css/more/theme.css': '/* url(nothing.png) */ h1 { color: rgb(1, 2, 3); border: 1px solid; border-image: url("../../img/box.svg") 1; }\n',
    'js/classic.js': 'window.classic = document.currentScript !== null;\n',
    'js/main.js': `import { a } from './a.js';
import dot from './dot.mjs';
window.cycle = a();
window.lazy = import('./lazy.js').then(({ lazy }) => lazy);
const name = 'lazy';
window.computed = import(\`./\${name}.js\`).then(({ lazy }) => lazy);
window.late = async () => {
  const late = document.getElementById('late');
  const load = (img, start) => new Promise((resolve) => { img.onload = () => resolve(img.naturalWidth > 0); img.onerror = () => resolve(false); start(); });
  const set = new Image();
  const attribute = new Image();
  late.innerHTML = '<img src="./img/box.svg">';
  return Promise.all([
    load(set, () => { set.src = dot; }),
    load(attribute, () => attribute.setAttribute('src', 'img/dot.png')),
    load(late.firstChild, () => {}),
  ]);
};
`,
    'js/dot.mjs': "export default new URL('../img/dot.png', import.meta.url).href;\n",
    'js/a.js': "import { b } from './b.js';\nexport const letter = 'a';\nexport const a = () => letter + b();\n",
    'js/b.js': "import { letter } from './a.js';\nexport const b = () => letter + 'b';\n",
    'js/lazy.js': "export const lazy = 'lazy';\n",
    'img/dot.png': PNG,
    'img/box.svg': SVG,
    'font.ttf': FONT,
  };
}

const under = (folder: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([name, content]) => [`${folder}/${name}`, content]));

/** What the scripts of {@link page} say of what they loaded, run in its frame. */
export async function loaded(): Promise<object> {
  const own = window as any;
  await document.fonts.load('20px Own');
  const style = (name: string) => getComputedStyle(document.getElementById('styled')!)[name as 'color'];
  return {
    mode: document.compatMode,
    classic: own.classic,
    cycle: own.cycle,
    inline: own.inline,
    lazy: await own.lazy,
    computed: await own.computed,
    late: await own.late(),
    color: style('color'),
    background: style('backgroundImage').slice(0, 9),
    fonts: [...document.fonts].map(({ status }) => status),
    pictures: ['picture', 'set', 'gone'].map((id) => (document.getElementById(id) as HTMLImageElement).naturalWidth > 0),
    problems: own.problems.filter((problem: string) => !problem.includes('id="gone"')),
  };
}

export const LOADED = {
  mode: 'CSS1Compat', classic: true, cycle: 'aab', inline: 'aab', lazy: 'lazy', computed: 'lazy', late: [true, true, true],
  color: 'rgb(1, 2, 3)', background: 'url("blob', fonts: ['loaded'], pictures: [true, true, false], problems: [] as string[],
};

const PROVIDERS = `import { defineProvider } from 'fluidcad/sdk';

export const solids = defineProvider({ id: 'solids', compute: ({ model }) => ({ parts: model.parts().map(({ name }) => name), solids: model.parts().flatMap((part) => part.solids).length }) });
`;

const PLATE = `import { circle, extrude, param, part, sketch } from 'fluidcad/core';

export const plate = part('Plate', () => {
  const size = param('Size', 40);
  sketch('xy', () => {
    circle([0, 0], size);
  });
  extrude(5);
});
`;

const workspaces = (id: string, title: string) => [{ id, title, entry: 'ui/sheets/main.html', icon: 'ui/sheets/img/box.svg', rail: true, follows: 'project' }];

const PICTURE = `data:image/svg+xml,${encodeURIComponent(SVG.trim())}`;

/** An HTML view with all it needs in it, that also asks for files beside it. */
const REPORT = `<!doctype html>
<title>Report</title>
<style>h1 { color: rgb(1, 2, 3); background-image: url("${PICTURE}"); }</style>
<h1>Report</h1>
<img id="own" src="${PICTURE}" alt=""><img id="beside" src="logo.svg" alt="">
<script>window.classic = true;</script>
<script type="module">window.module = true; window.made = await (await import(URL.createObjectURL(new Blob(['export default 7'], { type: 'text/javascript' })))).default;</script>
<script type="module">import { sizes } from './sizes.js'; window.sizes = sizes;</script>
`;

/** A project that is a package with a workspace, has another installed, and has pages of its own to show. */
export async function pagesProject(): Promise<Files> {
  const bench: Files = {
    'init.js': `import { init } from 'fluidcad';\n\nexport default await init();\n`,
    'fluidcad.json': JSON.stringify({ unit: 'mm', package: {
      name: '@acme/bench', version: '1.0.0', description: 'A bench', license: 'MIT', permissions: ['scene:read', 'selection', 'files'], workspaces: workspaces('bench', 'Bench'),
    } }),
    'README.md': '# Bench\n',
    'providers/solids.provider.js': PROVIDERS,
    ...under('ui/sheets', page('Bench', '<link rel="stylesheet" href="../_fluidcad/workspace-kit.css">')),
  };
  const packed = await Packages.pack(bench);
  return {
    ...Packages.installed(packed),
    'init.js': bench['init.js'],
    'fluidcad.json': JSON.stringify({
      unit: 'mm',
      dependencies: Packages.pins(packed),
      package: { name: '@acme/mine', version: '0.1.0', permissions: ['files'], workspaces: workspaces('mine', 'Mine') },
    }),
    'plate.part.js': PLATE,
    'other.part.js': PLATE.replaceAll('late', 'uck').replace('40', '10'),
    ...under('ui/sheets', page('Mine')),
    'pages/report/main.html': REPORT,
    'pages/report/logo.svg': SVG,
    'pages/report/sizes.js': 'export const sizes = [1, 2];\n',
    'data/@acme/other/secret.json': '{ "secret": true }',
  };
}
