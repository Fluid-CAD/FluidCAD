import { describe, expect, it } from 'vitest';
import { OwnFiles } from '../frames/own-files.ts';
import { OwnMarkup } from '../frames/own-markup.ts';
import { OwnScripts } from '../frames/own-scripts.ts';
import { OwnStyles } from '../frames/own-styles.ts';

// What the shell of a page makes of the addresses in it (`web/frames/`). That
// a browser then loads them, `web/browser-tests/pages.test.ts` shows.

const SHELL = 'https://cad.example/v1/frames/page.html';
const ROOT = 'https://cad.example/v1/frames/~/';

function files(document = 'sheets/main.html'): OwnFiles {
  const own = new OwnFiles(SHELL, document);
  ['sheets/a.js', 'sheets/lib/b.js', 'sheets/a b.png', 'icons/x.svg', 'sheets/main.css', 'font.woff2'].forEach((name, n) => own.add(name, `blob:null/${n}`));
  return own;
}

describe('the addresses of a page', () => {
  it('are of its folder, from the file they are written in', () => {
    const own = files();
    expect(own.urlOf('a.js')).toBe('blob:null/0');
    expect(own.urlOf('./lib/../a.js?v=2')).toBe('blob:null/0');
    expect(own.urlOf('../icons/x.svg#top')).toBe('blob:null/3#top');
    expect(own.urlOf('a%20b.png')).toBe('blob:null/2');
    expect(own.urlOf('../a.js', 'sheets/lib/b.js')).toBe('blob:null/0');
  });

  it('that a script made absolute are found again', () => {
    const own = files();
    expect(own.urlOf(new URL('a.js', SHELL).href)).toBe('blob:null/0');
    expect(own.urlOf(new URL('../icons/x.svg', own.addressOf('sheets/a.js')).href)).toBe('blob:null/3');
  });

  it('that no file has are refused under the name the page wrote', () => {
    const own = files();
    expect(own.urlOf('img/none.png')).toBe(`${ROOT}sheets/img/none.png`);
    expect(own.nameOf(`${ROOT}sheets/img/none.png`)).toBe('sheets/img/none.png');
  });

  it('that lead elsewhere stay', () => {
    const own = files();
    for (const address of ['', '#x', 'data:,x', 'blob:null/9', 'https://cdn.example/x.js', '/assets/main.js', '../../../index.html', 'mailto:a@b', 'http://[']) {
      expect(own.urlOf(address), address).toBeNull();
    }
  });
});

describe('the imports of a script', () => {
  const rewrite = (source: string) => OwnScripts.rewrite(source, files(), 'sheets/a.js');

  it('are by name, static, for their effect, exported again and dynamic', () => {
    expect(rewrite(`import { b } from './lib/b.js'; import "./lib/b.js"; export * from '../sheets/lib/b.js'; const c = () => import('./lib/b.js');`))
      .toBe(`import { b } from 'own:sheets/lib/b.js'; import "own:sheets/lib/b.js"; export * from 'own:sheets/lib/b.js'; const c = () => import("own:sheets/lib/b.js");`);
  });

  it('that are computed are looked up when they run', () => {
    expect(rewrite('import(`./${name}.js`)')).toBe('import(__fluidcadImported(`./${name}.js`, "sheets/a.js"))');
  });

  it('of a file that is not there say so by its name, and bare ones are the import map\'s', () => {
    expect(rewrite(`import './none.js'; import three from 'three';`)).toBe(`import '${ROOT}sheets/none.js'; import three from 'three';`);
  });

  it('have an address of the file for import.meta.url', () => {
    expect(rewrite("new URL('./x.png', import.meta.url); import.meta.env;")).toBe(`new URL('./x.png', "${ROOT}sheets/a.js"); import.meta.env;`);
  });

  it('are left alone in strings and comments, and in a script that is wrong', () => {
    const strings = `// import './lib/b.js'\nconst text = "import './lib/b.js'";`;
    expect(rewrite(strings)).toBe(strings);
    const wrong = `import { from './lib/b.js' (`;
    expect(rewrite(wrong)).toBe(wrong);
  });
});

describe('the addresses of a stylesheet', () => {
  it('are changed in url() and @import, and nowhere else', () => {
    const css = `/* url(../font.woff2) */ @import "main.css"; @import url('main.css') print; a { content: "url(main.css)"; src: url( ../font.woff2 ) format("woff2"), url(data:font/woff2;base64,AA); }`;
    expect(OwnStyles.rewrite(css, files())).toBe(
      `/* url(../font.woff2) */ @import url("blob:null/4"); @import url("blob:null/4") print; a { content: "url(main.css)"; src: url("blob:null/5") format("woff2"), url(data:font/woff2;base64,AA); }`);
    expect(OwnStyles.imports(css, files(), 'sheets/other.css')).toEqual(['sheets/main.css', 'sheets/main.css']);
  });
});

describe('the markup of a page', () => {
  const MAP = /<script type="importmap">(.*?)<\/script>/;
  const document = (html: string) => new OwnMarkup(files()).document(html);

  it('has the import map first, after the doctype, and keeps every line where it was', () => {
    const html = '<!-- a --><!DOCTYPE html>\n<html>\n<script src=a.js></script>\n<img\n  src="a b.png" alt="a > b">\n</html>\n';
    const made = document(html);
    expect(made).toMatch(/^<!-- a --><!DOCTYPE html><script type="importmap">/);
    expect(made.replace(MAP, '')).toBe('<!-- a --><!DOCTYPE html>\n<html>\n<script src="blob:null/0"></script>\n<img\n  src="blob:null/2" alt="a > b">\n</html>\n');
    expect(document('<p>x').startsWith('<script type="importmap">')).toBe(true);
  });

  it('has its scripts, styles and sets of pictures looked through, and text left as it is', () => {
    const made = document([
      `<script type="module">import './lib/b.js';</script>`, `<script type="application/json">{"import": "import './lib/b.js'"}</script>`,
      `<style>a { src: url(../font.woff2) }</style>`, `<p style="background: url('a b.png')">`, `<img srcset="../icons/x.svg, ../icons/x.svg 2x">`,
      `<textarea><img src="a.js"></textarea>`, `<!-- <img src="a.js"> -->`, `<a href="a.js">`, `<input type=image src=a.js>`,
    ].join('\n')).replace(MAP, '').split('\n');
    expect(made).toEqual([
      `<script type="module">import 'own:sheets/lib/b.js';</script>`, `<script type="application/json">{"import": "import './lib/b.js'"}</script>`,
      `<style>a { src: url("blob:null/5") }</style>`, `<p style="background: url(&quot;blob:null/2&quot;)">`, `<img srcset="blob:null/3, blob:null/3 2x">`,
      `<textarea><img src="a.js"></textarea>`, `<!-- <img src="a.js"> -->`, `<a href="a.js">`, `<input type=image src="blob:null/0">`,
    ]);
  });

  it('has what its own import map says, by the same names', () => {
    const told: string[] = [];
    const made = new OwnMarkup(files(), (message) => told.push(message))
      .document(`<script type="importmap">{ "imports": { "b": "./lib/b.js", "./x.js": "./a.js", "three": "https://cdn.example/three.js" }, "scopes": { "/a": {} } }</script>`);
    const { imports } = JSON.parse(MAP.exec(made)![1]);
    expect(imports).toMatchObject({ b: 'blob:null/1', [`${ROOT}sheets/x.js`]: 'blob:null/0', three: 'https://cdn.example/three.js', 'own:sheets/a.js': 'blob:null/0' });
    expect(made.match(/type="importmap"/g)).toHaveLength(1);
    expect(told).toEqual(['The scopes of an import map do nothing in the browser version: its imports alone are read.']);
  });

  it('cannot end the import map by the name of a file', () => {
    const own = new OwnFiles(SHELL, 'main.html');
    own.add('</script><img src=x>.js', 'blob:null/1');
    expect(new OwnMarkup(own).document('')).not.toContain('</script><img');
  });

  it('comes to an end whatever is in it', () => {
    for (const html of ['<', '<!--', '<img src="', '<script>', '<script src=', '<style>a { url(', '<p a b=c d', '<img '.repeat(20_000)]) {
      expect(document(html).endsWith(html) || html.startsWith('<img ')).toBe(true);
    }
  });
});
