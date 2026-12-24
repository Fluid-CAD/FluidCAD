/**
 * What the files and folders of a project are called that FluidCAD itself
 * knows. Imports nothing, so that the desktop app, which has no engine in it,
 * packs and unpacks projects by the same names.
 */
export class ProjectNames {
  /** The project's descriptor (`project-config.ts`). */
  static readonly CONFIG = 'fluidcad.json';
  /** The packages the project has a copy of (`PackageRoots`). */
  static readonly PACKAGES = 'packages';
  /** Where archives are extracted, in a folder of packages (`PackageScratch`). */
  static readonly PACKAGE_SCRATCH = '.tmp';
  /** What marks an installed package (`PackageLayout`). */
  static readonly PACKAGE_MANIFEST = 'manifest.json';
}
