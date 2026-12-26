import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { FileKinds, type FileKindEntry } from '../file-kinds.ts';
import { PackageContributions } from './package-contributions.ts';
import { PackageLayout } from './package-manifest.ts';
import { WorkspaceCatalog, type CatalogDocument } from './workspace-catalog.ts';
import type { PackageResolver } from './resolver.ts';

/** A package's kind of document that is not a file kind here, and why. */
export type RefusedFileKind = {
  /** The kind's id, keyed by its package: `@acme/nest:job`. */
  id: string;
  suffix: string;
  title: string;
  /** The package that declares it. */
  package: string;
  /** Why it is not used, as a sentence the page shows. */
  reason: string;
};

/** A kind this class registered, and what it was made from. */
type HeldKind = { signature: string; remove: () => void };

/**
 * The kinds of document the project's packages declare, in the file kinds
 * registry (`FileKinds`, workspace-panels-plan WP 4.3): {@link sync} makes
 * the registry hold exactly those of the packages the workspace catalog lists
 * (`WorkspaceCatalog.documents`: the pins, then the open project's own, then
 * the library's packages the project does not pin), registering what is new
 * and taking out what is gone. A file of such a suffix is then a document: the
 * file tree lists it as source, quick-open offers to create one from the
 * kind's template, and opening it opens the package's workspace on it.
 *
 * Each kind is keyed by its package (`@acme/nest:job`) and names its workspace
 * keyed the same way (`@acme/nest:sheets`), as the page registers that
 * workspace. Its template, when it declares one, is read from the package's
 * `ui/` each time a file of the kind is created, and never from outside it.
 *
 * Two packages may not open one suffix. The first in that order keeps it,
 * and the later one's kind is left out, listed by {@link refused} with the
 * package that holds the suffix: nothing throws. So is a kind
 * whose suffix is one of FluidCAD's own (no package that declares one can
 * be packed or installed, but a project's own block is read as written),
 * and one whose workspace can't open here (the package's files differ from the
 * pin, or its workspaces need a newer FluidCAD).
 *
 * The registry is the process's: one project per server, as everything
 * else of it. Called when the server starts, when the project's pins may
 * have changed (`fluidcad.json` written, a package installed, copied or
 * removed) and before the page reads the kinds (`GET /api/file-kinds`).
 */
export class PackageFileKinds {
  private static readonly held = new Map<string, HeldKind>();
  private static refusals: RefusedFileKind[] = [];

  /**
   * Make the registry hold exactly the document kinds of `project`'s
   * packages. Answers whether anything changed: a kind added, taken out or
   * changed, or the refusals.
   */
  static sync(project: string | null, resolver?: PackageResolver): boolean {
    let documents: CatalogDocument[];
    try {
      documents = WorkspaceCatalog.documents(project, resolver);
    } catch (err) {
      // A config or a library that can't be read leaves the kinds as they were.
      console.warn(`FluidCAD: the packages' document kinds could not be read: ${(err as Error)?.message ?? err}`);
      return false;
    }

    const wanted = new Map<string, { entry: FileKindEntry; signature: string }>();
    const refused: RefusedFileKind[] = [];
    const holders = new Map<string, string>();
    for (const offer of documents) {
      const { document } = offer;
      const id = PackageContributions.keyOf(offer.name, document.id);
      const refuse = (reason: string) => {
        refused.push({ id, suffix: document.suffix, title: document.title, package: offer.name, reason });
      };
      const core = PackageContributions.coreKindOf(document.suffix);
      if (core !== null) {
        refuse(`${offer.name}'s ${document.title} files (${document.suffix}) are not opened by its workspace: ${document.suffix} is FluidCAD's own ${core.title} kind.`);
        continue;
      }
      if (offer.problem !== undefined) {
        refuse(`${offer.name}'s ${document.title} files (${document.suffix}) are not opened by its workspace: ${offer.problem}`);
        continue;
      }
      const holder = holders.get(document.suffix);
      if (holder !== undefined) {
        refuse(`${offer.name}'s ${document.title} files (${document.suffix}) are not opened by its workspace: ${holder} opens ${document.suffix} files.`);
        continue;
      }
      if (wanted.has(id)) {
        continue;
      }
      holders.set(document.suffix, offer.name);
      wanted.set(id, PackageFileKinds.entryOf(id, offer));
    }

    let changed = false;
    // Out first what is gone or changed, so what replaces it finds its suffix free.
    for (const [id, held] of [...PackageFileKinds.held]) {
      if (wanted.get(id)?.signature !== held.signature) {
        held.remove();
        PackageFileKinds.held.delete(id);
        changed = true;
      }
    }
    for (const [id, { entry, signature }] of wanted) {
      if (PackageFileKinds.held.has(id)) {
        continue;
      }
      try {
        PackageFileKinds.held.set(id, { signature, remove: FileKinds.register(entry) });
        changed = true;
      } catch (err) {
        // A suffix or an id another registrant holds: listed, never thrown.
        refused.push({ id, suffix: entry.suffix, title: entry.title, package: PackageContributions.parseKey(id).packageName ?? id, reason: (err as Error).message });
      }
    }

    const told = JSON.stringify(refused);
    if (told !== JSON.stringify(PackageFileKinds.refusals)) {
      changed = true;
      for (const refusal of refused) {
        if (!PackageFileKinds.refusals.some((before) => before.id === refusal.id && before.reason === refusal.reason)) {
          console.warn(`FluidCAD: ${refusal.reason}`);
        }
      }
    }
    PackageFileKinds.refusals = refused;
    return changed;
  }

  /** The packages' kinds of document the last {@link sync} left out, each with why. */
  static refused(): readonly RefusedFileKind[] {
    return PackageFileKinds.refusals;
  }

  /** Take every package's kind out of the registry (tests, and a server that lets its project go). */
  static clear(): void {
    for (const held of PackageFileKinds.held.values()) {
      held.remove();
    }
    PackageFileKinds.held.clear();
    PackageFileKinds.refusals = [];
  }

  /** A package's kind of document as the registry takes it, and what it was made from. */
  private static entryOf(id: string, offer: CatalogDocument): { entry: FileKindEntry; signature: string } {
    const { document, directory, name } = offer;
    const entry: FileKindEntry = {
      id,
      suffix: document.suffix,
      role: 'document',
      title: document.title,
      workspace: PackageContributions.keyOf(name, document.workspace),
      subject: document.subject,
    };
    const template = document.template;
    if (template !== undefined) {
      entry.template = () => PackageFileKinds.readTemplate(directory, template);
    }
    const signature = JSON.stringify({ ...entry, template: template ?? null, directory });
    return { entry, signature };
  }

  /**
   * A package's template, read from its `ui/` when a file is created: the
   * file must stay inside that folder once links are resolved. Blank when
   * it can't be read, as a kind with no template starts.
   */
  private static readTemplate(directory: string, packagePath: string): string {
    if (!PackageContributions.isUiPath(packagePath) || PackageContributions.isReservedUiPath(packagePath)) {
      return '';
    }
    try {
      const ui = platform.files.canonical(path.join(directory, PackageLayout.UI));
      const file = platform.files.canonical(path.join(directory, packagePath));
      if (!file.startsWith(ui + path.sep) || platform.files.stat(file)?.kind !== 'file') {
        return '';
      }
      return platform.files.readText(file);
    } catch {
      return '';
    }
  }
}
