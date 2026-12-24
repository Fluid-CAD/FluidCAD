import fs from 'fs';
import path from 'path';

/** Something of someone else's in the app, with what its licence asks to be passed on. */
export interface ThirdParty {
  name: string;
  version: string | null;
  /** The licence's name, as its package has it. */
  licence: string;
  url: string | null;
  /** The licence and the notices that came with it, word for word. */
  texts: { name: string; text: string }[];
}

const TEXT_FILE = /^(licen[cs]e|copying|notice|third-?party-?notices)/i;

/** The packages that went into a bundle, found from the files a bundler took: those that are in it, not those that are installed. */
export class ThirdPartyPackages {
  /** By folder. */
  private readonly found = new Map<string, ThirdParty>();

  /** Notes a file of the bundle. One that is of no package under a `node_modules` is ours. */
  add(file: string): void {
    const clean = file.split('?')[0].replace(/^\0/, '');
    if (!clean.includes('node_modules')) {
      return;
    }
    const folder = ThirdPartyPackages.folderOf(clean);
    if (folder === null) {
      return;
    }
    if (!this.found.has(folder)) {
      this.found.set(folder, ThirdPartyPackages.read(folder));
    }
    if (clean.endsWith('.min.js')) {
      this.addWithin(folder);
    }
  }

  /** Notes a style sheet, and the packages it takes in, which Tailwind does where no bundler sees it. */
  addStyle(file: string): void {
    this.add(file);
    if (!fs.existsSync(file)) {
      return;
    }
    for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/^@(?:import|plugin)\s+["']((?:@[\w.-]+\/)?[\w-][\w.-]*)/gm)) {
      const folder = ThirdPartyPackages.installedFor(path.dirname(file), name);
      if (folder !== null) {
        this.add(path.join(folder, 'package.json'));
      }
    }
  }

  /** What a package that comes ready bundled has in its one file: its dependencies, and theirs. */
  private addWithin(folder: string): void {
    const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    for (const name of Object.keys(dependencies)) {
      const dependency = ThirdPartyPackages.installedFor(folder, name);
      if (dependency !== null && !this.found.has(dependency)) {
        this.found.set(dependency, ThirdPartyPackages.read(dependency));
        this.addWithin(dependency);
      }
    }
  }

  /** The folder `name` is found in from `folder`, as Node looks for it. */
  private static installedFor(folder: string, name: string): string | null {
    for (let at = folder; path.dirname(at) !== at; at = path.dirname(at)) {
      const candidate = path.join(at, 'node_modules', name);
      if (fs.existsSync(path.join(candidate, 'package.json'))) {
        return candidate;
      }
    }
    return null;
  }

  /** Sorted by name. Two copies of one version are one. */
  get all(): ThirdParty[] {
    const byName = new Map([...this.found.values()].map((entry) => [`${entry.name}@${entry.version}`, entry]));
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The nearest folder above with a package of a name and a version: some have others in their folders, that only say how they are written. */
  private static folderOf(file: string): string | null {
    for (let folder = path.dirname(file); path.basename(folder) !== 'node_modules' && path.dirname(folder) !== folder; folder = path.dirname(folder)) {
      const manifest = path.join(folder, 'package.json');
      if (fs.existsSync(manifest)) {
        const { name, version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        if (name && version) {
          return folder;
        }
      }
    }
    return null;
  }

  /** Never whom to write to: a manifest has its author's address, and that is not for a page. */
  static read(folder: string): ThirdParty {
    const { name, version, license, homepage, repository } = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    const texts = fs.readdirSync(folder)
      .filter((file) => TEXT_FILE.test(file) && fs.statSync(path.join(folder, file)).isFile())
      .sort()
      .map((file) => ({ name: file, text: fs.readFileSync(path.join(folder, file), 'utf8') }));
    return { name, version, licence: typeof license === 'string' ? license : license?.type ?? 'not said', url: ThirdPartyPackages.urlOf(repository?.url ?? repository) ?? ThirdPartyPackages.urlOf(homepage), texts };
  }

  /** A web address of a manifest's: `git+https://…`, `github:a/b` and `a/b` are ones too. */
  private static urlOf(said: unknown): string | null {
    if (typeof said !== 'string') {
      return null;
    }
    const url = said.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/^(?:ssh:\/\/)?git@github\.com[:/]/, 'https://github.com/')
      .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1').replace(/\.git$/, '');
    return /^https?:\/\/[^\s@]+$/.test(url) ? url : null;
  }
}
