import fs from 'node:fs';
import path from 'node:path';
import type { Files } from './engine.ts';

const REPO = path.join(import.meta.dirname, '../..');
const FIXTURES = path.join(REPO, 'server/tests/fixtures');
const DOCS = path.join(REPO, 'website/docs');

/** The project the page and the desktop are both given: its files, and the models to compare. */
export class ConformanceProject {
  readonly files: Files = {};
  readonly models: string[] = [];

  constructor() {
    // Custom features, a package's parts and an assembly of them.
    this.add(path.join(FIXTURES, 'conformance-project'), '');
    for (const name of ['model.part.js', 'post.js']) {
      this.files[`parts/${name}`] = fs.readFileSync(path.join(FIXTURES, 'module-runner', name), 'utf8');
    }
    this.add(path.join(import.meta.dirname, 'project'), '');
    this.models.push(...Object.keys(this.files).filter((name) => /^(?!errors\/).*\.(part|assembly)\.js$/.test(name)).sort());
    this.addExamples();
  }

  /** The examples of the documentation: every tool there is, and nobody wrote them for this. */
  private addExamples(): void {
    for (const section of fs.readdirSync(DOCS)) {
      const folder = path.join(DOCS, section, '_examples');
      if (!fs.existsSync(folder)) {
        continue;
      }
      this.add(folder, `docs/${section}/`, (name) => (/^[^./]+\.js$/.test(name) && name !== 'wardrobe-unit.js' ? name.replace('.js', '.part.js') : name));
    }
    const examples = Object.keys(this.files).filter((name) => /^docs\/.*\.(part|assembly)\.js$/.test(name)).sort();
    const picked = examples.filter((name) => process.env.ALL_EXAMPLES || this.isPicked(name));
    this.models.push(...picked);
    // The page's editor reads every file there is: only what is picked, and the parts the assemblies import.
    examples.filter((name) => !picked.includes(name) && !name.startsWith('docs/assembly/')).forEach((name) => delete this.files[name]);
  }

  /** Examples that do not build as they are: of a language that was, or over packages this project does not have. */
  private static readonly UNFIT = /asm-(parameters|generated)|hinge-bracket|l-stub/;

  /** Examples that take as long as ten others, and show nothing these do not. */
  private static readonly SLOW = /asm-gear|gear-pair|ice-cube-tray/;

  /** The finished models of the tutorials, the assemblies, the custom features and the texts; `ALL_EXAMPLES=1` takes every one. */
  private isPicked(name: string): boolean {
    return !ConformanceProject.UNFIT.test(name) && !ConformanceProject.SLOW.test(name)
      && (/tutorials\/.*-final\.part\.js$|\/assembly\/.*\.assembly\.js$|\/custom-features\//.test(name) || /\btext\(/.test(String(this.files[name])));
  }

  private add(folder: string, under: string, rename = (name: string) => name): void {
    for (const name of fs.readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort()) {
      if (/\.(js|json|svg|md)$/.test(name) && fs.statSync(path.join(folder, name)).isFile()) {
        this.files[under + rename(name.replaceAll(path.sep, '/'))] = fs.readFileSync(path.join(folder, name), 'utf8');
      }
    }
  }
}
