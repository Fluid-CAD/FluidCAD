/**
 * The kinds of project file FluidCAD knows by their suffix
 * (`docs/workspace-panels-plan.md` 2.5): one table that the file tree, the
 * new-file templates, the render route, the lints and the page's editor read
 * (the page through `GET /api/file-kinds`), instead of each keeping its own
 * list of suffixes.
 *
 * Core registers its kinds here: parts, assemblies and drawings (models,
 * which render as the scene), `*.params.js` (a document, which opens the Parameters
 * column rather than rendering), `*.feature.js` (a module the toolbar's
 * Custom menu reads) and `.html` / `.htm` pages (a document, whose tab shows
 * the page in the model's place). A package's document kinds join later (WP 4.3).
 */

/**
 * What a file of the kind is to the project.
 * - `model`: rendered as the scene when its tab is active.
 * - `document`: not a model; opening it opens its workspace (or workbench).
 * - `module`: source other files import, with a meaning of its own to FluidCAD.
 */
export type FileKindRole = 'model' | 'document' | 'module';

/** The scene a model renders as. */
export type FileKindSceneKind = 'part' | 'assembly' | 'drawing';

/**
 * How a document names the model it is about.
 * - `import`: the first model file it imports.
 * - `field`: the `"model"` path a data document holds.
 * - `none`: it is about no model (the scene is left as it is).
 */
export type FileKindSubject = 'import' | 'field' | 'none';

/** One kind of file, known by its suffix. */
export type FileKindEntry = {
  /** Unique: `part`, `params`, a package's `@acme/nest:job`. */
  id: string;
  /** What a file of the kind ends in, and what a new one is named with: `.part.js`. */
  suffix: string;
  /** Other suffixes read as the same kind: the part's legacy `.fluid.js`. */
  aliases?: readonly string[];
  role: FileKindRole;
  /** A model's scene. */
  sceneKind?: FileKindSceneKind;
  /** What one file of the kind is called, as at the start of a sentence: "Part", "Global params". */
  title: string;
  /** The workspace a document opens: a registered workspace's id, or `parameters`, which names the Parameters column, the page's own. */
  workspace?: string;
  /** The workbench a document enters (workspace-panels-plan 2.8); none exist yet. */
  workbench?: string;
  /** How a document names its model. */
  subject?: FileKindSubject;
  /** What a new, empty file of the kind starts as. Absent: blank. */
  template?(filePath: string): string;
};

/**
 * A kind as `GET /api/file-kinds` serves it: the entry as plain data, with
 * `template` saying whether a new file of the kind starts from one — the
 * kinds the editor's quick-open offers to create from a bare name.
 */
export type FileKindInfo = Omit<FileKindEntry, 'template'> & { template: boolean };

/**
 * Words that can't be the exported binding of a new file: JS reserved
 * words, plus the wrapper the template imports (`part` / `assembly`).
 */
const RESERVED_EXPORT_NAMES = new Set([
  'part', 'assembly',
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false',
  'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'let',
  'new', 'null', 'return', 'static', 'super', 'switch', 'this', 'throw',
  'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
]);

/**
 * Words a new feature module's export can't be, on top of the reserved
 * words: its class is the export capitalised, so `feature` would shadow the
 * `Feature` import, and `defineFeature` the other.
 */
const RESERVED_FEATURE_EXPORT_NAMES = new Set(['feature', 'defineFeature']);

/** Words the part a new drawing file names can't be: the statements the template imports. */
const RESERVED_DRAWING_NAMES = new Set(['drawing', 'sheet', 'view', 'projectedView']);

/** What the core kinds' new files start as. */
export class FileTemplates {
  /** What a new params file starts as: the one import its declarations need. */
  static readonly PARAMS = `import { param } from 'fluidcad/core';\n\n`;

  /**
   * A new part file begins as an exported `part()` definition and a new
   * assembly file as an exported `assembly()` one, so that everything the
   * tools emit lands inside the callback — a top-level insert() would run at
   * module scope instead of in the assembly's frame, and param() refuses a
   * call outside a part body. The export is the file's base name
   * camel-cased; the display name keeps the base name verbatim.
   */
  static model(filePath: string, kind: 'part' | 'assembly'): string {
    const base = FileTemplates.baseNameOf(filePath, /\.(assembly|part|fluid)\.js$/);
    let exportName = FileTemplates.camelCase(base);
    if (!FileTemplates.isIdentifier(exportName) || RESERVED_EXPORT_NAMES.has(exportName)) {
      exportName = kind === 'assembly' ? 'mainAssembly' : 'mainPart';
    }
    return [
      `import { ${kind} } from 'fluidcad/core';`,
      '',
      `export const ${exportName} = ${kind}('${FileTemplates.quoteContents(base || exportName)}', () => {`,
      '});',
      '',
    ].join('\n');
  }

  /**
   * What a new drawing file starts as: an exported `drawing()` with one A3
   * sheet, which renders as it is, and the lines that put a part on it left
   * as comments — a new drawing has no part to import yet. The export is the
   * file's base name camel-cased with `Drawing` after it (`bracket.drawing.js`
   * → `bracketDrawing`), so it does not take the name of the part the file
   * will import; the drawing's name keeps the base name verbatim.
   */
  static drawing(filePath: string): string {
    const base = FileTemplates.baseNameOf(filePath, /\.drawing\.js$/);
    const stem = FileTemplates.camelCase(base);
    // The part's binding must not shadow an import of the file's own.
    const usable = FileTemplates.isIdentifier(stem) && !RESERVED_EXPORT_NAMES.has(stem) && !RESERVED_DRAWING_NAMES.has(stem);
    const exportName = usable ? `${stem}Drawing` : 'mainDrawing';
    const partName = usable ? stem : 'myPart';
    return [
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `// import { ${partName} } from './${base || partName}.part.js';`,
      '',
      `export const ${exportName} = drawing('${FileTemplates.quoteContents(base || exportName)}', () => {`,
      `  sheet('A3');`,
      '',
      `  // const front = view(${partName}, 'front').at(120, 170);`,
      `  // projectedView(front, 'right');`,
      '});',
      '',
    ].join('\n');
  }

  /**
   * What a new feature module starts as: a feature that works as created,
   * for its author to reshape — a boss standing on a picked planar face,
   * with the class, the id, `buildTool()` and the `defineFeature()` export
   * the Custom menu needs, each annotated. Created empty, the module would
   * only show in that menu as a greyed "exports no feature" entry. The id and
   * the label keep the base name; the class and the builder are it camel-cased
   * (`my-boss.feature.js` → `MyBoss` / `myBoss`), falling back to
   * `MyFeature` / `myFeature` for a name that is no identifier or would
   * shadow an import.
   */
  static feature(filePath: string): string {
    const base = FileTemplates.baseNameOf(filePath, /\.feature\.js$/);
    let exportName = FileTemplates.camelCase(base);
    if (!FileTemplates.isIdentifier(exportName) || RESERVED_EXPORT_NAMES.has(exportName) || RESERVED_FEATURE_EXPORT_NAMES.has(exportName)) {
      exportName = 'myFeature';
    }
    const className = exportName.charAt(0).toUpperCase() + exportName.slice(1);
    const id = FileTemplates.quoteContents(base || exportName);
    // The menu's label: the base name as words (`my-boss` → `My boss`).
    const words = base.split(/[^A-Za-z0-9]+/).filter(w => w.length > 0).join(' ');
    const label = FileTemplates.quoteContents(words ? words.charAt(0).toUpperCase() + words.slice(1) : className);
    return [
      `import { Feature, defineFeature } from 'fluidcad/sdk';`,
      `import { Primitives, ShapeOps } from 'fluidcad/sdk/kernel';`,
      `import { Matrix4 } from 'fluidcad/math';`,
      ``,
      `// The values the feature takes: one picked face and two typed-in lengths.`,
      `// The dialog shows one row per value, in this order.`,
      `export class ${className} extends Feature.with({`,
      `  face: { picker: 'face', label: 'On face', surface: 'planar' },`,
      `  diameter: { type: 'length', default: 6, min: 0 },`,
      `  height: { type: 'length', default: 10, min: 0 },`,
      `}) {`,
      `  // The feature's type: it names the feature in every timeline.`,
      `  static id = '${id}';`,
      ``,
      `  // Returns the solids the feature adds; FluidCAD fuses them with the part.`,
      `  buildTool() {`,
      `    const { diameter, height } = this.values;`,
      `    const faces = this.facesOf(this.values.face);`,
      `    if (faces.length !== 1) {`,
      `      throw new Error(\`${id}: pick one planar face to stand on (got \${faces.length} faces)\`);`,
      `    }`,
      `    // Built standing on the XY plane, then placed on the picked face.`,
      `    const plane = faces[0].getPlane();`,
      `    const origin = plane.projectPoint(faces[0].center());`,
      `    const frame = Matrix4.fromBasis(plane.xDirection, plane.yDirection, plane.normal, origin);`,
      `    const boss = Primitives.makeCylinder(diameter / 2, height);`,
      `    const placed = ShapeOps.transform(boss, frame);`,
      `    boss.dispose();`,
      `    return [placed];`,
      `  }`,
      `}`,
      ``,
      `// Describes the feature for the toolbar's Custom menu and its dialog, and`,
      `// returns the builder a model calls: ${exportName}(face, { diameter, height }).`,
      `export const ${exportName} = defineFeature(${className}, {`,
      `  label: '${label}',`,
      `  group: 'create',`,
      `  operations: ['add', 'new'],`,
      `  call: ['face', { diameter: 'diameter', height: 'height' }],`,
      `});`,
      ``,
    ].join('\n');
  }

  /** `bracket.part.js` → `bracket`; the base name without its typed suffix. */
  private static baseNameOf(filePath: string, suffix: RegExp): string {
    return (filePath.split(/[\\/]/).pop() ?? '').replace(suffix, '');
  }

  /** `gantry-frame` → `gantryFrame`: the base name as an export binding (not checked for validity). */
  private static camelCase(base: string): string {
    return base
      .split(/[^A-Za-z0-9]+/)
      .filter(w => w.length > 0)
      .map((word, i) => (i === 0 ? word.charAt(0).toLowerCase() : word.charAt(0).toUpperCase()) + word.slice(1))
      .join('');
  }

  private static isIdentifier(name: string): boolean {
    return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);
  }

  /** `base` as a single-quoted JS string literal's contents. */
  private static quoteContents(base: string): string {
    return base.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }
}

/**
 * The registry. A path's kind is the one whose suffix (or alias) the path
 * ends in, the longest such suffix winning, so a kind never depends on the
 * order it was registered in. Matching is by case, as it always was, for
 * every kind alike: `REPORT.HTML` is of no kind, so it is listed as `other`
 * and opens no workspace (an agent can still show it by path: the HTML view's
 * route takes either case).
 */
export class FileKinds {
  /** The suffix of a drawing file (`docs/tech-drawings-plan.md` 3.1). */
  static readonly DRAWING_SUFFIX = '.drawing.js';
  /** The suffix of a global-parameters module (`docs/global-parameters-plan.md` §2.2). */
  static readonly PARAMS_SUFFIX = '.params.js';
  /** The suffix of a custom feature module (`docs/custom-features`): the `FeatureModules` walker's. */
  static readonly FEATURE_SUFFIX = '.feature.js';

  /** The kinds core declares, in the order the editor's quick-open offers to create them. */
  static readonly CORE: readonly FileKindEntry[] = [
    {
      id: 'part',
      suffix: '.part.js',
      aliases: ['.fluid.js'],
      role: 'model',
      sceneKind: 'part',
      title: 'Part',
      template: (filePath) => FileTemplates.model(filePath, 'part'),
    },
    {
      id: 'assembly',
      suffix: '.assembly.js',
      role: 'model',
      sceneKind: 'assembly',
      title: 'Assembly',
      template: (filePath) => FileTemplates.model(filePath, 'assembly'),
    },
    {
      // Sheets with views of a part on them (`fluidcad/drawing`). A model:
      // it renders as a scene, of the kind `drawing`, whose rows are its
      // sheets and views. `sheet` names the workspace its tab shows the
      // sheets in, in the model's place.
      id: 'drawing',
      suffix: FileKinds.DRAWING_SUFFIX,
      role: 'model',
      sceneKind: 'drawing',
      title: 'Drawing',
      workspace: 'sheet',
      template: (filePath) => FileTemplates.drawing(filePath),
    },
    {
      // Exported param() declarations every model may import. Not a model —
      // it is never rendered as the scene — so a path is one or the other.
      // Its declarations are edited in the Parameters column; its code shows
      // only when asked for.
      id: 'params',
      suffix: FileKinds.PARAMS_SUFFIX,
      role: 'document',
      title: 'Global params',
      workspace: 'parameters',
      subject: 'none',
      template: () => FileTemplates.PARAMS,
    },
    {
      // Feature builders the toolbar's Custom menu offers. Not a model either.
      id: 'feature',
      suffix: FileKinds.FEATURE_SUFFIX,
      role: 'module',
      title: 'Feature',
      template: (filePath) => FileTemplates.feature(filePath),
    },
    {
      // A web page in the project: a report, a table, a chart written to a
      // file. Its tab shows the page in the model's place (the page's
      // `html-page` workspace, in the full slot), served isolated through
      // `/api/html-view` (workspace-panels-plan 2.9, 2.10); its code beside
      // it when asked for. About no model, so the scene stays as it is,
      // hidden under the page. No template: quick-open offers no "Create
      // HTML page", and a name typed with `.html` starts blank.
      id: 'html',
      suffix: '.html',
      aliases: ['.htm'],
      role: 'document',
      title: 'HTML page',
      workspace: 'html-page',
      subject: 'none',
    },
  ];

  private static readonly entries: FileKindEntry[] = [...FileKinds.CORE];

  /** Every kind, core first, in the order registered. */
  static list(): readonly FileKindEntry[] {
    return FileKinds.entries;
  }

  /** The kind `id`, or null. */
  static byId(id: string): FileKindEntry | null {
    return FileKinds.entries.find(entry => entry.id === id) ?? null;
  }

  /** The kind of `filePath` by its suffix, or null for a file of none (`helper.js`, `README.md`). */
  static of(filePath: string): FileKindEntry | null {
    let found: FileKindEntry | null = null;
    let length = 0;
    for (const entry of FileKinds.entries) {
      for (const suffix of FileKinds.suffixesOf(entry)) {
        if (suffix.length > length && filePath.endsWith(suffix)) {
          found = entry;
          length = suffix.length;
        }
      }
    }
    return found;
  }

  /** A kind's suffix, then its aliases. */
  static suffixesOf(entry: Pick<FileKindEntry, 'suffix' | 'aliases'>): string[] {
    return [entry.suffix, ...(entry.aliases ?? [])];
  }

  /**
   * Add a kind. Refused, with the kind that holds it, for an id or a suffix
   * another kind already has: a kind never shadows another. Returns the
   * call that takes it out again.
   */
  static register(entry: FileKindEntry): () => void {
    if (FileKinds.byId(entry.id)) {
      throw new Error(`A file kind "${entry.id}" is already registered.`);
    }
    for (const suffix of FileKinds.suffixesOf(entry)) {
      const holder = FileKinds.entries.find(other => FileKinds.suffixesOf(other).includes(suffix));
      if (holder) {
        throw new Error(`The suffix "${suffix}" of file kind "${entry.id}" is already file kind "${holder.id}"'s.`);
      }
    }
    FileKinds.entries.push(entry);
    return () => {
      const index = FileKinds.entries.indexOf(entry);
      if (index !== -1) {
        FileKinds.entries.splice(index, 1);
      }
    };
  }

  /** Whether a document of the kind opens a page the engine serves: every one but a workspace of the app's own. */
  static opensPage(kind: Pick<FileKindEntry, 'role' | 'workspace'>): boolean {
    return kind.role === 'document' && kind.workspace !== 'parameters';
  }

  /** The kinds as plain data, for `GET /api/file-kinds`. */
  static info(): FileKindInfo[] {
    return FileKinds.entries.map(({ template, ...entry }) => ({
      ...entry,
      ...(entry.aliases ? { aliases: [...entry.aliases] } : {}),
      template: template !== undefined,
    }));
  }
}
