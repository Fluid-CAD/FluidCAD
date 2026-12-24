import fs from 'fs';
import path from 'path';
import kernelSources from './kernel-sources.json' with { type: 'json' };
import { SitePage } from './site-page.ts';
import { ThirdPartyPackages, type ThirdParty } from './third-party.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const { escape, link } = SitePage;

/** Where the sources of a build of the kernel are. */
type KernelSource = { repository: string; commit: string; recipe: string[] };

/**
 * The licences of what is in the app. Each version's page is of what is in
 * that version, and the start page's of what is in that; both are written
 * with the bundles, from the packages found in them.
 *
 * What no bundler sees is listed here by hand: what was compiled into the
 * kernel, and the grammar. Their texts are in `texts`, taken from the sources
 * of the versions named.
 */
export class LicencesPage {
  static readonly NAME = 'licences';

  private static readonly KERNEL = path.join(REPO_ROOT, 'node_modules/ocjs-fluidcad');

  /** Of the editor in `folder`, which is a version's. */
  static writeForVersion(folder: string, version: string, bundled: ThirdParty[]): void {
    SitePage.write(folder, LicencesPage.NAME, {
      title: `Licences of FluidCAD ${version}`,
      up: '../../',
      body: [
        LicencesPage.own(version),
        LicencesPage.kernel(),
        LicencesPage.fonts(bundled),
        '<h2>Other software in it</h2>',
        '<p>These are in the program your browser loads, each under its own licence.</p>',
        LicencesPage.list([...bundled.filter((entry) => !LicencesPage.isFont(entry)), LicencesPage.grammar()]),
      ].join('\n'),
    });
  }

  /** Of the start page, with links to those of the `versions` that have one. */
  static writeForSite(site: string, versions: { version: string; folder: string }[], bundled: ThirdParty[]): void {
    SitePage.write(site, LicencesPage.NAME, {
      title: 'Licences',
      up: '../',
      body: [
        LicencesPage.own(null),
        '<h2>The editor</h2>',
        `<p>The editor makes use of <b>Open CASCADE Technology</b>, under the GNU Lesser General Public License 2.1 with the Open CASCADE exception 1.0. Which build of it, where its source is, and the licences of all else in the editor are on the page of each version:</p>`,
        `<ul>${versions.map(({ version, folder }) => `<li>${link(`../${folder}/${LicencesPage.NAME}/`, `FluidCAD ${version}`)}</li>`).join('')}</ul>`,
        '<h2>The start page</h2>',
        LicencesPage.list(bundled),
      ].join('\n'),
    });
  }

  private static own(version: string | null): string {
    const text = fs.readFileSync(path.join(REPO_ROOT, 'LICENSE.txt'), 'utf8');
    return `<p>FluidCAD${version === null ? '' : ` ${escape(version)}`} is free software under the MIT License. Its source is at ${link('https://github.com/Fluid-CAD/FluidCAD')}.</p>
<details><summary><b>FluidCAD</b> <span>MIT</span></summary><pre>${escape(text)}</pre></details>`;
  }

  /** First, and at length: the exception to its licence asks for a prominent notice. */
  private static kernel(): string {
    const { version, licence, texts } = ThirdPartyPackages.read(LicencesPage.KERNEL);
    const { source } = JSON.parse(fs.readFileSync(path.join(LicencesPage.KERNEL, 'dist/opencascade.fluidcad.multi-threaded.provenance.json'), 'utf8'));
    const { occt, emscripten } = source.pinnedDeps;
    const { repository, commit, recipe } = LicencesPage.sourceOf(version!);
    return `<section class="box">
<h2>Open CASCADE Technology</h2>
<p>This software makes use of, and is based on, facilities provided by the <b>Open CASCADE Technology</b> software (${link('https://www.opencascade.com/')}). It is used under the GNU Lesser General Public License, version 2.1, with the Open CASCADE exception, version 1.0. It comes without any warranty.</p>
<dl>
<dt>In this version</dt><dd>ocjs-fluidcad ${escape(version!)}, built from Open CASCADE Technology ${escape(LicencesPage.numberOf(occt.version))} with Emscripten ${escape(emscripten.emsdk_version)}</dd>
<dt>Licence</dt><dd><code>${escape(licence)}</code></dd>
<dt>Source of Open CASCADE Technology</dt><dd>${link(`https://github.com/Open-Cascade-SAS/OCCT/tree/${occt.commit}`)}</dd>
<dt>Source of this build</dt><dd>${link(`${repository}/tree/${commit}`)}</dd>
<dt>How to build it</dt><dd>${recipe.map((file) => link(`${repository}/blob/${commit}/${file}`, file)).join(', ')}</dd>
</dl>
<p>It is a part of its own, which the app loads from files beside it: ${LicencesPage.KERNEL_FILES} in <code>engine/kernel-…/</code> of this version. A build of yours with the same interface can take their place.</p>
${texts.map(({ name, text }) => `<details><summary><b>${/exception/i.test(name) ? 'Open CASCADE exception 1.0' : 'GNU Lesser General Public License 2.1'}</b></summary><pre>${escape(text)}</pre></details>`).join('\n')}
<p>Built into it:</p>
${LicencesPage.list(LicencesPage.inKernel(source.pinnedDeps))}
</section>`;
  }

  private static readonly KERNEL_FILES = '<code>opencascade.fluidcad.multi-threaded.js</code> and <code>.wasm</code>';

  /** Throws for a kernel whose source nobody noted: the site must not go out with it. */
  static sourceOf(version: string): KernelSource {
    const source = (kernelSources as Record<string, KernelSource>)[version];
    if (source === undefined) {
      throw new Error(`Where is the source of ocjs-fluidcad ${version}? Its licence asks for it to be offered: note the commit it was built from in web/licences/kernel-sources.json.`);
    }
    return source;
  }

  /** `V8_0_1` is 8.0.1. */
  private static numberOf(tag: string): string {
    return tag.replace(/^V/, '').replaceAll('_', '.');
  }

  private static inKernel({ freetype, rapidjson, emscripten }: Record<string, { version: string; commit: string; emsdk_version: string }>): ThirdParty[] {
    const { emsdk_version: emsdk } = emscripten;
    const of = (name: string, version: string | null, licence: string, url: string, file: string): ThirdParty => ({ name, version, licence, url, texts: [LicencesPage.text(file)] });
    return [
      of('FreeType', freetype.version.replace(/^VER-/, '').replaceAll('-', '.'), 'FreeType License', 'https://freetype.org', 'freetype'),
      of('RapidJSON', rapidjson.commit.slice(0, 8), 'MIT', 'https://github.com/Tencent/rapidjson', 'rapidjson'),
      of('Emscripten', emsdk, 'MIT or University of Illinois/NCSA', 'https://github.com/emscripten-core/emscripten', 'emscripten'),
      of('musl', `as in Emscripten ${emsdk}`, 'MIT', 'https://musl.libc.org', 'musl'),
      of('LLVM libc++ and compiler-rt', `as in Emscripten ${emsdk}`, 'Apache-2.0 WITH LLVM-exception', 'https://libcxx.llvm.org', 'libcxx'),
      of('mimalloc', `as in Emscripten ${emsdk}`, 'MIT', 'https://github.com/microsoft/mimalloc', 'mimalloc'),
    ];
  }

  private static grammar(): ThirdParty {
    return { name: 'tree-sitter-javascript', version: 'as built by tree-sitter-wasms 0.1.13', licence: 'MIT', url: 'https://github.com/tree-sitter/tree-sitter-javascript', texts: [LicencesPage.text('tree-sitter-javascript')] };
  }

  private static fonts(bundled: ThirdParty[]): string {
    const liberation: ThirdParty = {
      name: 'Liberation Sans, Serif and Mono',
      version: null,
      licence: 'SIL Open Font License 1.1',
      url: 'https://github.com/liberationfonts/liberation-fonts',
      texts: [{ name: 'LICENSE', text: fs.readFileSync(path.join(REPO_ROOT, 'web/fonts/liberation/LICENSE'), 'utf8') }],
    };
    return `<h2>Fonts</h2>\n<p>The fonts every project can set text in, and those of the page.</p>\n${LicencesPage.list([liberation, ...bundled.filter(LicencesPage.isFont)])}`;
  }

  private static isFont({ name }: ThirdParty): boolean {
    return name.startsWith('@fontsource');
  }

  private static text(name: string): ThirdParty['texts'][number] {
    return { name: 'Licence', text: fs.readFileSync(path.join(import.meta.dirname, 'texts', `${name}.txt`), 'utf8') };
  }

  private static list(entries: ThirdParty[]): string {
    return entries.map(({ name, version, licence, url, texts }) => `<details><summary><b>${escape(name)}</b> <span>${escape([version, licence].filter(Boolean).join(' · '))}</span></summary>
${url === null ? '' : `<p>${link(url)}</p>\n`}${texts.length === 0
  ? '<p class="quiet">The package names this licence and has no copy of its text.</p>'
  : texts.map(({ text }) => `<pre>${escape(text.trim())}</pre>`).join('\n')}</details>`).join('\n');
  }
}
