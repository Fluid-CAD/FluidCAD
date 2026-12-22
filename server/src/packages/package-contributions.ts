import { FileKinds } from '../file-kinds.ts';

/**
 * What a package's workspaces may ask of the host, beyond drawing in their own
 * frame: `scene:read` (be told of each render, ask any provider, take
 * pictures of the model on screen and read its parameters),
 * `selection` (see what the user selects in the 3D view, highlight there,
 * and take the viewport's clicks for a pick) and `files` (keep files of the
 * package's own in its two folders, `PackageData`).
 */
export type PackagePermission = 'scene:read' | 'selection' | 'files';

/**
 * What a title bar button that opens the part picker asks for (WP 5.10):
 * what the picker lists (both kinds when left out), whether the user may
 * choose several exports, whether each is chosen a number of times, and the
 * line the picker shows under the workspace's name.
 */
export type PackagePick = {
  kinds?: ('part' | 'assembly')[];
  multiple?: boolean;
  quantities?: boolean;
  hint?: string;
};

/** A button of a workspace's title bar: the host draws it, and a press is sent to the workspace's page. */
export type PackageWorkspaceCommand = {
  /** Plain, unique among the workspace's buttons. */
  id: string;
  /** The tooltip. */
  title: string;
  /** The text beside the icon, when the button shows one. */
  label?: string;
  /** A package path under `ui/` to an SVG or PNG. */
  icon: string;
  /** A button that stays pressed. */
  toggle?: boolean;
  /**
   * Off the title bar until the workspace's page shows it
   * (`command.set({ id, hidden: false })`), and again with each new page:
   * a button the page shows only when it has something for it, drawn hidden
   * from the start so it never shows before the page has said.
   */
  hidden?: boolean;
  keywords?: string[];
  /** The keys that press it, as {@link PackageContributions.isShortcut} reads them. Declared only: the page binds it. */
  shortcut?: string;
  /**
   * The button opens the part picker: a press opens it, and the workspace's
   * page is told what the user chose (`parts-picked`) instead of the press.
   */
  pick?: PackagePick;
};

/** A workspace a package declares: a page of its `ui/` folder the host seats in a slot. */
export type PackageWorkspace = {
  /** Plain, unique among the package's workspaces; keyed by the package wherever it is read ({@link PackageContributions.keyOf}). */
  id: string;
  title: string;
  /** The page: a package path under `ui/` ending in `.html` or `.htm`. */
  entry: string;
  /** Where it is seated; `split` when the author names none. */
  slot: 'split' | 'full';
  /**
   * What a `split` workspace is open for: `model` (the default when left
   * out), the model files it was opened beside; `project`, the project,
   * whatever model is on screen. A `full` workspace declares none: its
   * document's tab opens and closes it.
   */
  follows?: 'model' | 'project';
  /** The scenes it applies to; omitted, every scene. */
  scenes?: ('part' | 'assembly')[];
  /**
   * A fact the scene must hold for the workspace to apply: a core fact
   * ({@link PackageContributions.CORE_FACTS}), or the plain id of one of
   * the package's providers that tells a fact, which the catalog keys by the
   * package ({@link PackageContributions.factOf}) as the engine keys the
   * provider.
   */
  when?: string;
  /** What the launcher says while {@link when} does not hold. */
  whenMissing?: string;
  /** The launcher's picture: a package path under `ui/` to an SVG or PNG. */
  icon?: string;
  /**
   * Whether the workspace has a button in the side rail that opens and closes
   * it; omitted, none. A rail button is its {@link icon}, so a workspace with
   * one declares an icon. Quick Find lists the workspace either way.
   */
  rail?: boolean;
  /** The model's share of the width side by side, and of the height stacked. */
  split?: { ratio?: number; stackedRatio?: number };
  commands?: PackageWorkspaceCommand[];
};

/**
 * What the host does when a command runs: open one of the package's workspaces
 * (its page is told the command and `args`), or open the Export dialog on
 * an output.
 */
export type PackageCommandRun =
  | { workspace: string; args?: unknown }
  | { output: string; args?: unknown };

/** A command that exists while no workspace is open. It runs no package code: {@link run} names what the host does. */
export type PackageCommand = {
  /** Plain, unique among the package's commands. */
  id: string;
  title: string;
  tip?: string;
  /** A package path under `ui/` to an SVG or PNG. */
  icon?: string;
  keywords?: string[];
  /** The kind of scene it is offered in; omitted, both. */
  context?: 'part' | 'assembly';
  /**
   * The toolbar group its button sits in, as `CommandSpec.toolbar` names
   * one for a toolbar tool (`ui/src/workspace/commands.ts`); omitted, it
   * has no toolbar button and is reached from Quick Find. The button is
   * its {@link icon}, so a command with one declares an icon. Only the
   * name's form is checked here: which groups exist, and whether a package
   * may name a new one, is decided by the page that draws the toolbar.
   */
  toolbar?: string;
  /** The keys that run it, as {@link PackageContributions.isShortcut} reads them. Declared only: the page binds it. */
  shortcut?: string;
  run: PackageCommandRun;
};

/**
 * How a document names the model it is about (`FileKinds`' `subject`): a
 * code document by its first import of a model file (`import`), a data
 * document by the path in its `"model"` field (`field`), or not at all
 * (`none`).
 */
export type PackageDocumentSubject = 'import' | 'field' | 'none';

/**
 * A kind of document a package declares: a file whose name ends in its
 * suffix opens one of the package's workspaces on it, with the model it is
 * about on screen beside the workspace.
 */
export type PackageDocument = {
  /** Plain, unique among the package's documents; keyed by the package wherever it is read ({@link PackageContributions.keyOf}). */
  id: string;
  /** What a file of the kind ends in: `.<word>.js` for a code document, `.<word>.json` for a data document. */
  suffix: string;
  /** What one file of the kind is called, as at the start of a sentence: "Nesting job". */
  title: string;
  /** A package path under `ui/` to an SVG or PNG. */
  icon?: string;
  /** The workspace a file of the kind opens: one of the package's workspaces, by its plain id. */
  workspace: string;
  /** How a file of the kind names its model; `none` when the author names no way. */
  subject: PackageDocumentSubject;
  /** What a new file of the kind starts as: a package path under `ui/`, of the document's own type (`.js` or `.json`). */
  template?: string;
};

/** Everything a package adds to the page, as its `package` block or its manifest declares it. */
export type PackageContributionSet = {
  permissions: PackagePermission[];
  workspaces: PackageWorkspace[];
  commands: PackageCommand[];
  /** Its kinds of document; present only when it declares one. */
  documents?: PackageDocument[];
};

/**
 * The workspaces, title bar buttons, commands and kinds of document a package
 * declares, and the permissions its workspaces ask for: the keys `permissions`,
 * `workspaces`, `commands` and `documents` of the `package` block of the
 * author's `fluidcad.json`, which `fluidcad pack` copies into
 * `manifest.json`. They are read without running any package code.
 *
 * Two readings:
 * - {@link parse}, strict, for the author's block: one problem refuses the
 *   whole block, as every other field of it does.
 * - {@link read}, lenient, for an installed manifest: a malformed workspace or
 *   command is left out, a malformed shortcut is dropped from the command
 *   that declares it, as is a rail or toolbar button with no icon to show, a workspace's `follows` it cannot
 *   read (the workspace follows the model), and a permission this engine does not know is
 *   dropped, so an older engine reading a newer package grants less, never
 *   more.
 *
 * Ids are plain, and what one declaration says of another (`run.workspace`, a
 * document's `workspace`) names an id of the same package: a package cannot
 * point at another package's workspace.
 *
 * A document's suffix is `.<word>.js` (a code document, which may name its
 * model by an import) or `.<word>.json` (a data document, which may name it
 * in its `"model"` field), and never one of FluidCAD's own kinds
 * (`FileKinds.CORE`). A document about a model opens a `split` workspace, so
 * the model stays on screen beside it; one about no model opens a `full`
 * workspace, in the model's place.
 *
 * Node built-ins only, and no import but the import-free file kinds table:
 * `package-fields.ts`, which the plain-JS CLI imports compiled, reads the
 * block through this class.
 */
export class PackageContributions {
  /** The permissions a package may declare. */
  static readonly PERMISSIONS: readonly PackagePermission[] = ['scene:read', 'selection', 'files'];
  /** Names kept for later: declaring one is refused, so no installed package holds one. */
  static readonly RESERVED_PERMISSIONS: readonly string[] = ['source:write', 'network'];
  /** Keys of the block this engine does not read yet: refused, so nobody ships a declaration nothing checks. */
  static readonly UNREAD_KEYS: readonly string[] = ['workbenches'];
  /** The keys of the block this class reads. */
  static readonly KEYS = ['permissions', 'workspaces', 'commands', 'documents'] as const;
  /**
   * A package's name, `@acme/nest`, as `PackageName.PATTERN` has it (this
   * file imports nothing of the packages' own): what the sentence of `files`
   * names a folder with. A name that is not one is left out of it.
   */
  private static readonly PACKAGE_NAME = /^@[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

  /** The folder a package keeps its pages and their files in. */
  static readonly UI_FOLDER = 'ui';
  /**
   * The name directly under {@link UI_FOLDER} that is FluidCAD's: every
   * workspace page finds FluidCAD's own files there, beside its own (the workspace
   * kit's stylesheet, `ui/_fluidcad/workspace-kit.css`). A package ships nothing
   * by that name, in any case, and names nothing under it.
   */
  static readonly UI_RESERVED = '_fluidcad';
  /** The longest a workspace's title may be. */
  static readonly TITLE_LENGTH = 60;
  /** The longest a toolbar group's name may be. */
  static readonly TOOLBAR_LENGTH = 40;
  /** What a workspace's own title bar is named by among the toolbars: no command of a package may sit there. */
  static readonly WORKSPACE_TOOLBAR_PREFIX = 'workspace:';
  /** The most buttons a workspace's title bar may hold. */
  static readonly WORKSPACE_COMMANDS = 8;
  /** The least and the most of the workspace's slot the model may be given. */
  static readonly SPLIT_RANGE: readonly [number, number] = [0.22, 0.78];
  /** The facts every scene is told with, which a workspace's `when` may name. */
  static readonly CORE_FACTS: readonly string[] = ['sheetMetal', 'mates', 'sectionView'];

  /** Every key a workspace may have. The strict reading refuses any other, so a misspelt key is told at pack time. */
  static readonly WORKSPACE_KEYS: readonly string[] = ['id', 'title', 'entry', 'slot', 'follows', 'scenes', 'when', 'whenMissing', 'icon', 'split', 'rail', 'commands'];
  /** Every key a workspace's `split` may have. */
  static readonly SPLIT_KEYS: readonly string[] = ['ratio', 'stackedRatio'];
  /** Every key a workspace's title bar button may have. */
  static readonly BUTTON_KEYS: readonly string[] = ['id', 'title', 'label', 'icon', 'toggle', 'hidden', 'keywords', 'shortcut', 'pick'];
  /** Every key a button's `pick` may have. */
  static readonly PICK_KEYS: readonly string[] = ['kinds', 'multiple', 'quantities', 'hint'];
  /** What a button's picker may list. */
  static readonly PICK_KINDS: readonly ('part' | 'assembly')[] = ['part', 'assembly'];
  /** The longest a picker's hint may be: the page cuts a longer one (`FRAME_HINT_MAX_CHARS`). */
  static readonly PICK_HINT_LENGTH = 200;
  /** Every key a command may have. */
  static readonly COMMAND_KEYS: readonly string[] = ['id', 'title', 'tip', 'icon', 'keywords', 'context', 'run', 'shortcut', 'toolbar'];
  /** Every key a document may have. `workbench` is read only to be refused: no workbench exists yet. */
  static readonly DOCUMENT_KEYS: readonly string[] = ['id', 'suffix', 'title', 'icon', 'workspace', 'workbench', 'subject', 'template'];
  /** The ways a document may name its model. */
  static readonly SUBJECTS: readonly PackageDocumentSubject[] = ['import', 'field', 'none'];
  /** A document's suffix: a dot, one word, and `.js` or `.json`. */
  static readonly DOCUMENT_SUFFIX = /^\.[a-z][a-z0-9-]*\.(js|json)$/;
  /** {@link DOCUMENT_SUFFIX} in words, for a sentence. */
  static readonly DOCUMENT_SUFFIX_RULE = '".<word>.js" or ".<word>.json", the word of lowercase letters, digits and "-", starting with a letter';

  private static readonly SLOTS: readonly string[] = ['split', 'full'];
  /** What a `split` workspace may follow ({@link PackageWorkspace.follows}). */
  private static readonly FOLLOWS: readonly string[] = ['model', 'project'];
  private static readonly SCENES: readonly string[] = ['part', 'assembly'];
  /** One dot-separated segment of an id, as a feature's id has them. */
  private static readonly ID_SEGMENT = /^[A-Za-z][A-Za-z0-9_-]*$/;
  private static readonly ID_RULE = 'letters, digits, "-" and "_", in dot-separated names that each start with a letter';
  private static readonly ENTRY_FILE = /\.html?$/i;
  private static readonly ICON_FILE = /\.(?:svg|png)$/i;
  /** A shortcut of bare letters typed one after the other: `c`, `fp`. */
  private static readonly LETTER_CHORD = /^[a-z]+$/;
  /** The modifiers a shortcut's combo may hold; `mod` is Ctrl or ⌘, whichever the platform uses. */
  private static readonly MODIFIERS: readonly string[] = ['mod', 'ctrl', 'meta', 'shift', 'alt'];
  private static readonly SHORTCUT_RULE = 'lowercase letters typed in turn, as "fp", or modifiers and a key joined by "+", as "mod+shift+e"';

  /** `('@acme/nest', 'sheets')` → `@acme/nest:sheets`: the key a workspace or command is known by outside its package (lib `FeatureKey.of`'s rule). */
  static keyOf(packageName: string, id: string): string {
    return `${packageName}:${id}`;
  }

  /** The package a key names (null when it names none) and the plain id. */
  static parseKey(key: string): { packageName: string | null; id: string } {
    const at = key.lastIndexOf(':');
    return at < 0 ? { packageName: null, id: key } : { packageName: key.slice(0, at), id: key.slice(at + 1) };
  }

  /** Whether `id` is a plain id. */
  static isPlainId(id: unknown): id is string {
    return typeof id === 'string' && id.length > 0 && id.split('.').every((segment) => PackageContributions.ID_SEGMENT.test(segment));
  }

  /** Whether `value` is a package path under `ui/` that never climbs: `ui/icons/fit.svg`. */
  static isUiPath(value: unknown): value is string {
    if (typeof value !== 'string' || value.includes('\\') || value.includes('\u0000')) {
      return false;
    }
    const segments = value.split('/');
    return segments.length >= 2 && segments[0] === PackageContributions.UI_FOLDER
      && segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
  }

  /** Whether a package path is, or is under, {@link UI_RESERVED}: `ui/_fluidcad`, `ui/_FluidCAD/x.css`. */
  static isReservedUiPath(value: string): boolean {
    const segments = value.split('/');
    return segments.length >= 2 && segments[0] === PackageContributions.UI_FOLDER
      && segments[1].toLowerCase() === PackageContributions.UI_RESERVED;
  }

  /**
   * Whether `keys` is a shortcut as the page's keyboard manager takes one
   * (`ShortcutManager.register` in `ui/src/ui/shortcut-manager.ts`, whose
   * rule this restates, since nothing here may import from the page): a
   * letter chord (`c`, `fp`), or a combo of one or more modifiers (`mod`,
   * `ctrl`, `meta`, `shift`, `alt`) and a key, joined by `+`
   * (`mod+shift+e`). A chord is lowercase; a combo is read without regard
   * to case, as the manager reads it. Only the spelling is checked: whether
   * the keys are free is for the page that binds them.
   */
  static isShortcut(keys: unknown): keys is string {
    if (typeof keys !== 'string') {
      return false;
    }
    if (PackageContributions.LETTER_CHORD.test(keys)) {
      return true;
    }
    const tokens = keys.toLowerCase().split('+');
    const key = tokens.pop()!;
    return key.length > 0 && tokens.length > 0 && tokens.every((token) => PackageContributions.MODIFIERS.includes(token));
  }

  /**
   * What a package's workspaces may do with the permission `name`, in one
   * sentence the user reads before trusting the package: the install
   * dialog, the Packages lists, `fluidcad install` and the MCP tools all
   * show these words. Each says what the workspace's page may do, and no more:
   * the package's own code (a feature, a part) runs in the engine whatever
   * its workspaces may do. `workspaces` is how many the package has, for the
   * subject's number. `packageName` is the package's, when it is known: the
   * sentence of `files` names the package's folder in the project with it
   * (`data/@acme/nest/`). A name this FluidCAD does not know is said as such:
   * it is not granted. The page (`PackageText` in
   * `ui/src/ui/packages/packages-state.ts`) and the MCP server keep the
   * same words; `server/tests/workspace-api-version.test.ts` and the MCP's hub
   * tests fail when they differ.
   */
  static permissionSentence(name: string, workspaces: number, packageName?: string | null): string {
    const subject = workspaces === 1 ? 'Its workspace' : 'Its workspaces';
    switch (name) {
      case 'scene:read':
        return `${subject} can read the model on screen: which file is open, the name and type of each feature, `
          + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.';
      case 'selection':
        return `${subject} can see what you point at and select in the 3D view, clear the selection, `
          + 'light up faces and edges there, and ask you to click on the model to pick something.';
      case 'files': {
        const folder = typeof packageName === 'string' && PackageContributions.PACKAGE_NAME.test(packageName)
          ? `data/${packageName}/`
          : 'its folder under data/';
        return workspaces === 1
          ? `${subject} can keep files of its own in this project (${folder}) and in your FluidCAD folder. It cannot read your other files.`
          : `${subject} can keep files of their own in this project (${folder}) and in your FluidCAD folder. They cannot read your other files.`;
      }
      default:
        return `${subject} ${workspaces === 1 ? 'asks' : 'ask'} for ${JSON.stringify(name)}, which this FluidCAD does not know and will not grant.`;
    }
  }

  /** What a package's workspaces may do when they ask for no permission, in the words of {@link permissionSentence}. */
  static noPermissionSentence(workspaces: number): string {
    return workspaces === 1
      ? 'Its workspace draws in its own frame and reads nothing of the model.'
      : 'Its workspaces draw in their own frame and read nothing of the model.';
  }

  /**
   * What an installed or inspected package's workspaces are and what they may
   * do, as the user is told before trusting it; null for a package without
   * workspaces. `lines` holds a {@link permissionSentence} for each permission
   * this FluidCAD grants, in the order of {@link PERMISSIONS}, or the
   * {@link noPermissionSentence} when there is none; then one for each name
   * the manifest declares that this FluidCAD does not know. The manifest's
   * `name` is the package's, for the sentence of `files`.
   */
  static accessOf(manifest: unknown): { workspaces: { id: string; title: string }[]; lines: string[] } | null {
    const workspaces = PackageContributions.read(manifest).workspaces.map((workspace) => ({ id: workspace.id, title: workspace.title }));
    if (workspaces.length === 0) {
      return null;
    }
    const record = PackageContributions.asRecord(manifest);
    const declared = record?.permissions;
    const packageName = typeof record?.name === 'string' ? record.name : null;
    const names = Array.isArray(declared) ? declared.filter((name): name is string => typeof name === 'string') : [];
    const granted = PackageContributions.PERMISSIONS.filter((name) => names.includes(name));
    const unknown = [...new Set(names.filter((name) => !PackageContributions.isPermission(name)))];
    const lines = granted.length > 0
      ? granted.map((name) => PackageContributions.permissionSentence(name, workspaces.length, packageName))
      : [PackageContributions.noPermissionSentence(workspaces.length)];
    return { workspaces, lines: [...lines, ...unknown.map((name) => PackageContributions.permissionSentence(name, workspaces.length))] };
  }

  /**
   * The workspace API a manifest's workspaces were packed against when it is newer
   * than `engineApi`, the reader's own `WORKSPACE_API_VERSION`: those workspaces
   * may call what this engine does not have, so they are refused, and the
   * rest of the package loads. Null for a package without workspaces, and for
   * one whose `workspaceApi` is absent (packed before it was written, against
   * version 1), not above `engineApi`, or no whole number: an archive with
   * such a value is refused at install (`PackageArchive`), so an installed
   * manifest never holds one.
   */
  static newerWorkspaceApi(manifest: unknown, engineApi: number): number | null {
    const api = PackageContributions.asRecord(manifest)?.workspaceApi;
    if (!Number.isSafeInteger(api) || (api as number) <= engineApi) {
      return null;
    }
    return PackageContributions.read(manifest).workspaces.length > 0 ? api as number : null;
  }

  /** Whether `value` may be a manifest's `workspaceApi`: a whole number above zero. */
  static isWorkspaceApi(value: unknown): value is number {
    return Number.isSafeInteger(value) && (value as number) > 0;
  }

  /** Whether a set declares nothing. */
  static isEmpty(set: PackageContributionSet): boolean {
    return set.permissions.length === 0 && set.workspaces.length === 0 && set.commands.length === 0
      && (set.documents ?? []).length === 0;
  }

  /**
   * The core kind of file (`FileKinds.CORE`) whose suffix, or one of whose
   * aliases, is `suffix`; null when it is no core kind's. A package's
   * document never takes one.
   */
  static coreKindOf(suffix: string): { id: string; title: string } | null {
    const kind = FileKinds.CORE.find((entry) => FileKinds.suffixesOf(entry).includes(suffix));
    return kind ? { id: kind.id, title: kind.title } : null;
  }

  /**
   * Every file of `ui/` a set names, with who names it (`workspace "sheets"`,
   * `command "nest"`, `document "job"`) and as what (`entry`, `icon`,
   * `template`), in declaration order.
   */
  static filesOf(set: Pick<PackageContributionSet, 'workspaces' | 'commands' | 'documents'>): { path: string; owner: string; role: 'entry' | 'icon' | 'template' }[] {
    const out: { path: string; owner: string; role: 'entry' | 'icon' | 'template' }[] = [];
    for (const workspace of set.workspaces) {
      const owner = `workspace ${JSON.stringify(workspace.id)}`;
      out.push({ path: workspace.entry, owner, role: 'entry' });
      if (workspace.icon !== undefined) {
        out.push({ path: workspace.icon, owner, role: 'icon' });
      }
      for (const button of workspace.commands ?? []) {
        out.push({ path: button.icon, owner: `${owner}'s button ${JSON.stringify(button.id)}`, role: 'icon' });
      }
    }
    for (const command of set.commands) {
      if (command.icon !== undefined) {
        out.push({ path: command.icon, owner: `command ${JSON.stringify(command.id)}`, role: 'icon' });
      }
    }
    for (const document of set.documents ?? []) {
      const owner = `document ${JSON.stringify(document.id)}`;
      if (document.icon !== undefined) {
        out.push({ path: document.icon, owner, role: 'icon' });
      }
      if (document.template !== undefined) {
        out.push({ path: document.template, owner, role: 'template' });
      }
    }
    return out;
  }

  /**
   * The fact a workspace's `when` names, as the scene tells it: a core fact as
   * it is, the plain id of one of the package's providers keyed by the
   * package (`@acme/nest:sheets`, {@link keyOf}), as the engine keys the
   * provider whose fact it is.
   */
  static factOf(packageName: string, when: string): string {
    return PackageContributions.CORE_FACTS.includes(when) ? when : PackageContributions.keyOf(packageName, when);
  }

  /**
   * Why a workspace's `when` names no fact the scene can tell, as a clause
   * after the workspace (`has a "when" … that is …`); null when it does. A
   * core fact always does. Otherwise it must be a plain id, and, when
   * `facts` are known (pack, after evaluating the package's `providers/`),
   * one of the package's providers that tell a fact.
   */
  static whenProblem(when: unknown, facts?: readonly string[]): string | null {
    if (PackageContributions.CORE_FACTS.includes(when as string)) {
      return null;
    }
    const core = `a fact FluidCAD tells (${PackageContributions.CORE_FACTS.join(', ')})`;
    if (!PackageContributions.isPlainId(when)) {
      return `has a "when" ${JSON.stringify(when)} that is neither ${core} nor the plain id of one of the package's providers`;
    }
    if (facts !== undefined && !facts.includes(when as string)) {
      const told = facts.length > 0
        ? `the providers in its providers/ folder that tell one are ${facts.join(', ')}`
        : 'none of the providers in its providers/ folder tells one';
      return `has a "when" ${JSON.stringify(when)} that is neither ${core} nor a fact one of its own providers tells: ${told}`;
    }
    return null;
  }

  /**
   * The sentence the user reads, before and after an install, about a
   * package that declares providers or outputs: their modules run in the
   * engine whenever a project is open, whether a model imports the package
   * or not. The page (`PackageText.providerCode`) and the MCP server keep
   * the same words; `server/tests/workspace-api-version.test.ts` and the MCP's
   * hub tests fail when they differ.
   */
  static providerCodeSentence(): string {
    return 'Its code runs in FluidCAD whenever a project is open, to work out what its workspaces and exports show.';
  }

  /** {@link providerCodeSentence} for a manifest that lists a provider or an output; null for any other. */
  static providerCodeOf(manifest: unknown): string | null {
    const record = PackageContributions.asRecord(manifest) ?? {};
    const lists = (key: string): boolean => Array.isArray(record[key]) && (record[key] as unknown[]).length > 0;
    return lists('providers') || lists('outputs') ? PackageContributions.providerCodeSentence() : null;
  }

  /**
   * The strict reading of a `package` block's contributions. The problem is
   * a clause the caller prefixes with its subject (`fluidcad.json has a
   * "package" whose workspace "sheets" has no "entry"`).
   *
   * A workspace's `when` is a core fact or a plain id. `facts`, when the caller
   * knows them (pack, which evaluated the package's `providers/`), are the
   * plain ids of the package's providers that tell a fact: a `when` that is
   * no core fact must then be one of them.
   */
  static parse(block: unknown, options: { facts?: readonly string[] } = {}): { contributions: PackageContributionSet } | { problem: string } {
    const record = PackageContributions.asRecord(block);
    if (record === null) {
      return { problem: 'that is not an object { name, version, … }' };
    }
    for (const key of PackageContributions.UNREAD_KEYS) {
      if (record[key] !== undefined) {
        return { problem: `with ${JSON.stringify(key)}, which this FluidCAD does not read yet: remove it` };
      }
    }

    const permissions = PackageContributions.parsePermissions(record.permissions);
    if (typeof permissions === 'string') {
      return { problem: permissions };
    }

    const workspaces: PackageWorkspace[] = [];
    if (record.workspaces !== undefined) {
      if (!Array.isArray(record.workspaces)) {
        return { problem: 'whose "workspaces" is not a list' };
      }
      for (const raw of record.workspaces) {
        const workspace = PackageContributions.workspaceOf(raw, false, options.facts);
        if (typeof workspace === 'string') {
          return { problem: workspace };
        }
        if (workspaces.some((other) => other.id === workspace.id)) {
          return { problem: `with two workspaces of the id ${JSON.stringify(workspace.id)}: give each workspace its own id` };
        }
        workspaces.push(workspace);
      }
    }

    const commands: PackageCommand[] = [];
    if (record.commands !== undefined) {
      if (!Array.isArray(record.commands)) {
        return { problem: 'whose "commands" is not a list' };
      }
      for (const raw of record.commands) {
        const command = PackageContributions.commandOf(raw, workspaces, false);
        if (typeof command === 'string') {
          return { problem: command };
        }
        if (commands.some((other) => other.id === command.id)) {
          return { problem: `with two commands of the id ${JSON.stringify(command.id)}: give each command its own id` };
        }
        commands.push(command);
      }
    }

    const documents: PackageDocument[] = [];
    if (record.documents !== undefined) {
      if (!Array.isArray(record.documents)) {
        return { problem: 'whose "documents" is not a list' };
      }
      for (const raw of record.documents) {
        const document = PackageContributions.documentOf(raw, workspaces, false);
        if (typeof document === 'string') {
          return { problem: document };
        }
        if (documents.some((other) => other.id === document.id)) {
          return { problem: `with two documents of the id ${JSON.stringify(document.id)}: give each document its own id` };
        }
        const twin = documents.find((other) => other.suffix === document.suffix);
        if (twin) {
          return {
            problem: `with two documents of the suffix ${JSON.stringify(document.suffix)}, ${JSON.stringify(twin.id)} and ${JSON.stringify(document.id)}: `
              + 'a file of the suffix can open only one: give each document its own suffix',
          };
        }
        documents.push(document);
      }
    }
    return { contributions: { permissions, workspaces, commands, ...(documents.length > 0 ? { documents } : {}) } };
  }

  /**
   * The lenient reading of an installed package's manifest: what holds
   * together is kept, in the manifest's order, and the rest is left out (a
   * document whose suffix another of the package's documents already has,
   * the later one). A manifest from before workspaces reads as nothing.
   */
  static read(manifest: unknown): PackageContributionSet {
    const record = PackageContributions.asRecord(manifest) ?? {};
    const permissions: PackagePermission[] = [];
    for (const name of Array.isArray(record.permissions) ? record.permissions : []) {
      if (PackageContributions.isPermission(name) && !permissions.includes(name)) {
        permissions.push(name);
      }
    }
    const workspaces: PackageWorkspace[] = [];
    for (const raw of Array.isArray(record.workspaces) ? record.workspaces : []) {
      const workspace = PackageContributions.workspaceOf(raw, true);
      if (typeof workspace !== 'string' && !workspaces.some((other) => other.id === workspace.id)) {
        workspaces.push(workspace);
      }
    }
    const commands: PackageCommand[] = [];
    for (const raw of Array.isArray(record.commands) ? record.commands : []) {
      const command = PackageContributions.commandOf(raw, workspaces, true);
      if (typeof command !== 'string' && !commands.some((other) => other.id === command.id)) {
        commands.push(command);
      }
    }
    const documents: PackageDocument[] = [];
    for (const raw of Array.isArray(record.documents) ? record.documents : []) {
      const document = PackageContributions.documentOf(raw, workspaces, true);
      if (typeof document !== 'string' && !documents.some((other) => other.id === document.id || other.suffix === document.suffix)) {
        documents.push(document);
      }
    }
    return { permissions, workspaces, commands, ...(documents.length > 0 ? { documents } : {}) };
  }

  /**
   * Why an archive's manifest cannot be installed for its contributions, as
   * a sentence; null when nothing is wrong. Each of the four keys it has
   * must be a list, and every entry, icon and template they name must be
   * one of the archive's `files`: a workspace whose page is not shipped could
   * never open. A document may not take the suffix of one of FluidCAD's own
   * kinds of file: a file of that suffix is already that kind.
   */
  static manifestProblem(manifest: unknown, files: readonly string[]): string | null {
    const record = PackageContributions.asRecord(manifest) ?? {};
    for (const key of PackageContributions.KEYS) {
      if (record[key] !== undefined && !Array.isArray(record[key])) {
        return `its "${key}" is not a list`;
      }
    }
    const named = (value: unknown): value is string => typeof value === 'string' && !files.includes(value);
    for (const workspace of PackageContributions.records(record.workspaces)) {
      const name = typeof workspace.id === 'string' ? `the workspace '${workspace.id}'` : 'a workspace';
      if (named(workspace.entry)) {
        return `${name} declares the entry ${workspace.entry}, which the package doesn't ship`;
      }
      const icons = [workspace.icon, ...PackageContributions.records(workspace.commands).map((button) => button.icon)];
      const missing = icons.find(named);
      if (missing !== undefined) {
        return `${name} declares the icon ${missing}, which the package doesn't ship`;
      }
    }
    for (const command of PackageContributions.records(record.commands)) {
      if (named(command.icon)) {
        const name = typeof command.id === 'string' ? `the command '${command.id}'` : 'a command';
        return `${name} declares the icon ${command.icon}, which the package doesn't ship`;
      }
    }
    for (const document of PackageContributions.records(record.documents)) {
      const name = typeof document.id === 'string' ? `the document '${document.id}'` : 'a document';
      const core = typeof document.suffix === 'string' ? PackageContributions.coreKindOf(document.suffix) : null;
      if (core !== null) {
        return `${name} takes the suffix ${document.suffix}, which is FluidCAD's own file kind "${core.id}" (${core.title})`;
      }
      if (named(document.icon)) {
        return `${name} declares the icon ${document.icon}, which the package doesn't ship`;
      }
      if (named(document.template)) {
        return `${name} declares the template ${document.template}, which the package doesn't ship`;
      }
    }
    return null;
  }

  /** The block's permissions, in the order written and each once; a problem clause when one cannot be declared. */
  private static parsePermissions(raw: unknown): PackagePermission[] | string {
    if (raw === undefined) {
      return [];
    }
    if (!Array.isArray(raw) || !raw.every((name) => typeof name === 'string')) {
      return 'whose "permissions" is not a list of strings';
    }
    const permissions: PackagePermission[] = [];
    for (const name of raw as string[]) {
      if (PackageContributions.RESERVED_PERMISSIONS.includes(name)) {
        return `whose permission ${JSON.stringify(name)} is not available in this FluidCAD yet: remove it`;
      }
      if (!PackageContributions.isPermission(name)) {
        return `whose permission ${JSON.stringify(name)} is not one FluidCAD knows (${PackageContributions.PERMISSIONS.join(', ')})`;
      }
      if (!permissions.includes(name)) {
        permissions.push(name);
      }
    }
    return permissions;
  }

  private static isPermission(name: unknown): name is PackagePermission {
    return (PackageContributions.PERMISSIONS as readonly unknown[]).includes(name);
  }

  /**
   * One workspace as declared, `slot` filled in; a problem clause when it does
   * not hold together. `lenient` drops a button's malformed shortcut, and a
   * `follows` it cannot read, instead of refusing the workspace for it. `facts`, when known, are the
   * package's providers that tell a fact (see {@link parse}).
   */
  private static workspaceOf(raw: unknown, lenient: boolean, facts?: readonly string[]): PackageWorkspace | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return 'with a workspace that is not an object { id, title, entry, … }';
    }
    if (record.id === undefined) {
      return 'with a workspace without an "id"';
    }
    if (!PackageContributions.isPlainId(record.id)) {
      return `with a workspace whose "id" ${JSON.stringify(record.id)} is not a plain id (${PackageContributions.ID_RULE})`;
    }
    const who = `whose workspace ${JSON.stringify(record.id)}`;
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.WORKSPACE_KEYS)
        ?? PackageContributions.strayKey(PackageContributions.asRecord(record.split) ?? {}, PackageContributions.SPLIT_KEYS, '"split" ');
      if (stray) {
        return `${who} ${stray}`;
      }
    }
    if (typeof record.title !== 'string' || record.title.trim() === '') {
      return `${who} has no "title"`;
    }
    if (record.title.length > PackageContributions.TITLE_LENGTH) {
      return `${who} has a "title" of ${record.title.length} characters; it can have at most ${PackageContributions.TITLE_LENGTH}`;
    }
    if (record.entry === undefined) {
      return `${who} has no "entry"`;
    }
    const entry = PackageContributions.uiFileProblem(record.entry, PackageContributions.ENTRY_FILE, 'an .html or .htm page');
    if (entry !== null) {
      return `${who} has an "entry" ${entry}`;
    }
    const workspace: PackageWorkspace = { id: record.id, title: record.title, entry: record.entry as string, slot: 'split' };

    if (record.slot !== undefined) {
      if (!PackageContributions.SLOTS.includes(record.slot as string)) {
        return `${who} has a "slot" ${JSON.stringify(record.slot)} that is not one of: ${PackageContributions.SLOTS.join(', ')}`;
      }
      workspace.slot = record.slot as PackageWorkspace['slot'];
    }
    if (record.follows !== undefined) {
      const known = PackageContributions.FOLLOWS.includes(record.follows as string);
      if (known && workspace.slot === 'split') {
        workspace.follows = record.follows as PackageWorkspace['follows'];
      } else if (!lenient) {
        return known
          ? `${who} has a "follows" but sits in the model's place ("slot": "full"), which its document's tab opens and closes: only a "split" workspace follows the model or the project`
          : `${who} has a "follows" ${JSON.stringify(record.follows)} that is not one of: ${PackageContributions.FOLLOWS.join(', ')}`;
      }
    }
    if (record.scenes !== undefined) {
      if (!Array.isArray(record.scenes) || !record.scenes.every((scene) => PackageContributions.SCENES.includes(scene))) {
        return `${who} has "scenes" that is not a list of: ${PackageContributions.SCENES.join(', ')}`;
      }
      workspace.scenes = [...new Set(record.scenes)] as PackageWorkspace['scenes'];
    }
    if (record.when !== undefined) {
      const problem = PackageContributions.whenProblem(record.when, facts);
      if (problem !== null) {
        return `${who} ${problem}`;
      }
      workspace.when = record.when as string;
    }
    if (record.whenMissing !== undefined) {
      if (typeof record.whenMissing !== 'string') {
        return `${who} has a "whenMissing" that is not a string`;
      }
      workspace.whenMissing = record.whenMissing;
    }
    if (record.icon !== undefined) {
      const icon = PackageContributions.uiFileProblem(record.icon, PackageContributions.ICON_FILE, 'an .svg or .png image');
      if (icon !== null) {
        return `${who} has an "icon" ${icon}`;
      }
      workspace.icon = record.icon as string;
    }
    if (record.rail !== undefined) {
      if (typeof record.rail === 'boolean' && (record.rail === false || workspace.icon !== undefined)) {
        workspace.rail = record.rail;
      } else if (!lenient) {
        return typeof record.rail !== 'boolean'
          ? `${who} has a "rail" that is not true or false`
          : `${who} asks for a button in the side rail ("rail") without an "icon" to show there`;
      }
    }
    if (record.split !== undefined) {
      const split = PackageContributions.splitOf(record.split);
      if (split === null) {
        const [least, most] = PackageContributions.SPLIT_RANGE;
        return `${who} has a "split" that is not { ratio, stackedRatio }, each a number from ${least} to ${most}`;
      }
      workspace.split = split;
    }
    if (record.commands !== undefined) {
      if (!Array.isArray(record.commands)) {
        return `${who} has "commands" that is not a list`;
      }
      if (record.commands.length > PackageContributions.WORKSPACE_COMMANDS) {
        return `${who} has ${record.commands.length} buttons; a workspace can have at most ${PackageContributions.WORKSPACE_COMMANDS}`;
      }
      const buttons: PackageWorkspaceCommand[] = [];
      for (const rawButton of record.commands) {
        const button = PackageContributions.buttonOf(rawButton, who, lenient);
        if (typeof button === 'string') {
          return button;
        }
        if (buttons.some((other) => other.id === button.id)) {
          return `${who} has two buttons of the id ${JSON.stringify(button.id)}: give each button its own id`;
        }
        buttons.push(button);
      }
      workspace.commands = buttons;
    }
    return workspace;
  }

  /** One title bar button of the workspace `who` names; a problem clause when it does not hold together. */
  private static buttonOf(raw: unknown, who: string, lenient: boolean): PackageWorkspaceCommand | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return `${who} has a button that is not an object { id, title, icon, … }`;
    }
    if (!PackageContributions.isPlainId(record.id)) {
      return record.id === undefined
        ? `${who} has a button without an "id"`
        : `${who} has a button whose "id" ${JSON.stringify(record.id)} is not a plain id (${PackageContributions.ID_RULE})`;
    }
    const which = `${who} has a button ${JSON.stringify(record.id)}`;
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.BUTTON_KEYS);
      if (stray) {
        return `${which}, which ${stray}`;
      }
    }
    if (typeof record.title !== 'string' || record.title.trim() === '') {
      return `${which} without a "title"`;
    }
    if (record.icon === undefined) {
      return `${which} without an "icon"`;
    }
    const icon = PackageContributions.uiFileProblem(record.icon, PackageContributions.ICON_FILE, 'an .svg or .png image');
    if (icon !== null) {
      return `${which} with an "icon" ${icon}`;
    }
    const button: PackageWorkspaceCommand = { id: record.id, title: record.title, icon: record.icon as string };
    if (record.label !== undefined) {
      if (typeof record.label !== 'string') {
        return `${which} whose "label" is not a string`;
      }
      button.label = record.label;
    }
    if (record.toggle !== undefined) {
      if (typeof record.toggle !== 'boolean') {
        return `${which} whose "toggle" is not true or false`;
      }
      button.toggle = record.toggle;
    }
    if (record.hidden !== undefined) {
      if (typeof record.hidden !== 'boolean') {
        return `${which} whose "hidden" is not true or false`;
      }
      button.hidden = record.hidden;
    }
    if (record.keywords !== undefined) {
      if (!PackageContributions.isStrings(record.keywords)) {
        return `${which} whose "keywords" is not a list of strings`;
      }
      button.keywords = [...record.keywords];
    }
    if (PackageContributions.isShortcut(record.shortcut)) {
      button.shortcut = record.shortcut;
    } else if (record.shortcut !== undefined && !lenient) {
      return `${which} whose "shortcut" ${JSON.stringify(record.shortcut)} is not a shortcut (${PackageContributions.SHORTCUT_RULE})`;
    }
    if (record.pick !== undefined) {
      const pick = PackageContributions.pickOf(record.pick, lenient);
      if (typeof pick === 'string') {
        return `${which} whose "pick" ${pick}`;
      }
      if (pick !== null) {
        button.pick = pick;
      }
    }
    return button;
  }

  /**
   * A button's `pick`, as written; a problem clause (after `whose "pick"`)
   * when it does not hold together. `lenient` keeps what it can read of a
   * pick and cuts a long hint, and answers null for one that is not an
   * object, so the button stays a plain one.
   */
  private static pickOf(raw: unknown, lenient: boolean): PackagePick | string | null {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return lenient ? null : 'is not an object { kinds, multiple, quantities, hint }';
    }
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.PICK_KEYS);
      if (stray) {
        return stray;
      }
    }
    const pick: PackagePick = {};
    const kindsRule = `is a list of: ${PackageContributions.PICK_KINDS.join(', ')}, not empty`;
    if (record.kinds !== undefined) {
      const kinds = Array.isArray(record.kinds)
        ? PackageContributions.PICK_KINDS.filter((kind) => (record.kinds as unknown[]).includes(kind))
        : [];
      const whole = Array.isArray(record.kinds) && record.kinds.length > 0
        && record.kinds.every((kind) => (PackageContributions.PICK_KINDS as readonly unknown[]).includes(kind));
      if (!whole && !lenient) {
        return `has "kinds" that ${kindsRule}`;
      }
      if (kinds.length > 0) {
        pick.kinds = kinds;
      }
    }
    for (const flag of ['multiple', 'quantities'] as const) {
      if (record[flag] === undefined) {
        continue;
      }
      if (typeof record[flag] === 'boolean') {
        pick[flag] = record[flag] as boolean;
      } else if (!lenient) {
        return `has a "${flag}" that is not true or false`;
      }
    }
    if (record.hint !== undefined) {
      if (typeof record.hint !== 'string') {
        if (!lenient) {
          return 'has a "hint" that is not a string';
        }
      } else if (record.hint.length > PackageContributions.PICK_HINT_LENGTH && !lenient) {
        return `has a "hint" of ${record.hint.length} characters; it can have at most ${PackageContributions.PICK_HINT_LENGTH}`;
      } else {
        pick.hint = record.hint.slice(0, PackageContributions.PICK_HINT_LENGTH);
      }
    }
    return pick;
  }

  /**
   * One command, whose `run` may name one of `workspaces`; a problem clause
   * when it does not hold together. `lenient` drops a malformed shortcut
   * instead of refusing the command for it.
   */
  private static commandOf(raw: unknown, workspaces: readonly PackageWorkspace[], lenient: boolean): PackageCommand | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return 'with a command that is not an object { id, title, run, … }';
    }
    if (record.id === undefined) {
      return 'with a command without an "id"';
    }
    if (!PackageContributions.isPlainId(record.id)) {
      return `with a command whose "id" ${JSON.stringify(record.id)} is not a plain id (${PackageContributions.ID_RULE})`;
    }
    const who = `whose command ${JSON.stringify(record.id)}`;
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.COMMAND_KEYS);
      if (stray) {
        return `${who} ${stray}`;
      }
    }
    if (typeof record.title !== 'string' || record.title.trim() === '') {
      return `${who} has no "title"`;
    }
    const run = PackageContributions.runOf(record.run, workspaces);
    if (typeof run === 'string') {
      return `${who} ${run}`;
    }
    const command: PackageCommand = { id: record.id, title: record.title, run };
    if (record.tip !== undefined) {
      if (typeof record.tip !== 'string') {
        return `${who} has a "tip" that is not a string`;
      }
      command.tip = record.tip;
    }
    if (record.icon !== undefined) {
      const icon = PackageContributions.uiFileProblem(record.icon, PackageContributions.ICON_FILE, 'an .svg or .png image');
      if (icon !== null) {
        return `${who} has an "icon" ${icon}`;
      }
      command.icon = record.icon as string;
    }
    if (record.keywords !== undefined) {
      if (!PackageContributions.isStrings(record.keywords)) {
        return `${who} has "keywords" that is not a list of strings`;
      }
      command.keywords = [...record.keywords];
    }
    if (record.context !== undefined) {
      if (!PackageContributions.SCENES.includes(record.context as string)) {
        return `${who} has a "context" ${JSON.stringify(record.context)} that is not one of: ${PackageContributions.SCENES.join(', ')}`;
      }
      command.context = record.context as PackageCommand['context'];
    }
    if (record.toolbar !== undefined) {
      const toolbar = PackageContributions.toolbarProblem(record.toolbar, command.icon !== undefined);
      if (toolbar === null) {
        command.toolbar = record.toolbar as string;
      } else if (!lenient) {
        return `${who} ${toolbar}`;
      }
    }
    if (PackageContributions.isShortcut(record.shortcut)) {
      command.shortcut = record.shortcut;
    } else if (record.shortcut !== undefined && !lenient) {
      return `${who} has a "shortcut" ${JSON.stringify(record.shortcut)} that is not a shortcut (${PackageContributions.SHORTCUT_RULE})`;
    }
    return command;
  }

  /**
   * One kind of document, whose `workspace` must be one of `workspaces`; a problem
   * clause when it does not hold together. The lenient reading leaves out
   * what the strict one refuses, but for a key it does not read.
   */
  private static documentOf(raw: unknown, workspaces: readonly PackageWorkspace[], lenient: boolean): PackageDocument | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return 'with a document that is not an object { id, suffix, title, workspace, … }';
    }
    if (record.id === undefined) {
      return 'with a document without an "id"';
    }
    if (!PackageContributions.isPlainId(record.id)) {
      return `with a document whose "id" ${JSON.stringify(record.id)} is not a plain id (${PackageContributions.ID_RULE})`;
    }
    const who = `whose document ${JSON.stringify(record.id)}`;
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.DOCUMENT_KEYS);
      if (stray) {
        return `${who} ${stray}`;
      }
    }
    if (typeof record.title !== 'string' || record.title.trim() === '') {
      return `${who} has no "title"`;
    }
    if (record.title.length > PackageContributions.TITLE_LENGTH) {
      return `${who} has a "title" of ${record.title.length} characters; it can have at most ${PackageContributions.TITLE_LENGTH}`;
    }
    if (record.suffix === undefined) {
      return `${who} has no "suffix"`;
    }
    const suffix = typeof record.suffix === 'string' ? PackageContributions.DOCUMENT_SUFFIX.exec(record.suffix) : null;
    if (suffix === null) {
      return `${who} has a "suffix" ${JSON.stringify(record.suffix)} that is not ${PackageContributions.DOCUMENT_SUFFIX_RULE}`;
    }
    const core = PackageContributions.coreKindOf(suffix[0]);
    if (core !== null) {
      return `${who} has the "suffix" ${JSON.stringify(suffix[0])}, which is FluidCAD's own file kind "${core.id}" (${core.title}): choose another word`;
    }
    const code = suffix[1] === 'js';

    if (record.workbench !== undefined) {
      return record.workspace !== undefined
        ? `${who} has both a "workspace" and a "workbench": a document opens one of them`
        : `${who} has a "workbench", which this FluidCAD does not read yet: name a "workspace" instead`;
    }
    if (record.workspace === undefined) {
      return `${who} has no "workspace"`;
    }
    const workspace = workspaces.find((candidate) => candidate.id === record.workspace);
    if (typeof record.workspace !== 'string' || workspace === undefined) {
      return `${who} opens the workspace ${JSON.stringify(record.workspace)}, which the package does not declare`;
    }

    let subject: PackageDocumentSubject = 'none';
    if (record.subject !== undefined) {
      if (!(PackageContributions.SUBJECTS as readonly unknown[]).includes(record.subject)) {
        return `${who} has a "subject" ${JSON.stringify(record.subject)} that is not one of: ${PackageContributions.SUBJECTS.join(', ')}`;
      }
      subject = record.subject as PackageDocumentSubject;
    }
    if (code && subject === 'field') {
      return `${who} is a code document (${suffix[0]}) whose "subject" is "field", which only a data document (".<word>.json") has: `
        + 'a code document names its model by "import"';
    }
    if (!code && subject === 'import') {
      return `${who} is a data document (${suffix[0]}) whose "subject" is "import", which only a code document (".<word>.js") has: `
        + 'a data document names its model by "field"';
    }
    if (subject === 'none' && workspace.slot !== 'full') {
      return `${who} is about no model ("subject" "none") and opens the workspace ${JSON.stringify(workspace.id)} beside the model: `
        + 'give that workspace "slot": "full", in the model\'s place, or give the document a "subject"';
    }
    if (subject !== 'none' && workspace.slot === 'full') {
      return `${who} names its model by ${JSON.stringify(subject)} and opens the workspace ${JSON.stringify(workspace.id)} in the model's place, `
        + 'which would hide that model: give the workspace "slot": "split", or the document "subject": "none"';
    }

    const document: PackageDocument = { id: record.id, suffix: suffix[0], title: record.title, workspace: workspace.id, subject };
    if (record.icon !== undefined) {
      const icon = PackageContributions.uiFileProblem(record.icon, PackageContributions.ICON_FILE, 'an .svg or .png image');
      if (icon !== null) {
        return `${who} has an "icon" ${icon}`;
      }
      document.icon = record.icon as string;
    }
    if (record.template !== undefined) {
      const type = code ? /\.js$/ : /\.json$/;
      const template = PackageContributions.uiFileProblem(record.template, type, code ? 'a .js file, as the document is' : 'a .json file, as the document is');
      if (template !== null) {
        return `${who} has a "template" ${template}`;
      }
      document.template = record.template as string;
    }
    return document;
  }

  /** Why a command cannot sit in the toolbar group `value`, as a clause after the command's name; null when it can. */
  private static toolbarProblem(value: unknown, hasIcon: boolean): string | null {
    if (typeof value === 'string' && value.startsWith(PackageContributions.WORKSPACE_TOOLBAR_PREFIX)) {
      return `has a "toolbar" ${JSON.stringify(value)} that starts with "${PackageContributions.WORKSPACE_TOOLBAR_PREFIX}", which names a workspace's own title bar: declare the button under the workspace's "commands"`;
    }
    if (!PackageContributions.isPlainId(value)) {
      return `has a "toolbar" ${JSON.stringify(value)} that is not a plain name (${PackageContributions.ID_RULE})`;
    }
    if (value.length > PackageContributions.TOOLBAR_LENGTH) {
      return `has a "toolbar" of ${value.length} characters; it can have at most ${PackageContributions.TOOLBAR_LENGTH}`;
    }
    if (!hasIcon) {
      return `asks for a toolbar button ("toolbar") without an "icon" to show there`;
    }
    return null;
  }

  /** A command's `run`: exactly one of `workspace` and `output`; a problem clause (after the command's name) otherwise. */
  private static runOf(raw: unknown, workspaces: readonly PackageWorkspace[]): PackageCommandRun | string {
    const record = PackageContributions.asRecord(raw);
    const forms = 'has a "run" that is not { "workspace": "<workspace id>" } or { "output": "<output id>" }, each with optional "args"';
    if (record === null) {
      return raw === undefined ? 'has no "run"' : forms;
    }
    const keys = Object.keys(record).filter((key) => key !== 'args');
    if (keys.length !== 1 || (keys[0] !== 'workspace' && keys[0] !== 'output')) {
      return forms;
    }
    const args = record.args === undefined ? {} : { args: record.args };
    if (keys[0] === 'workspace') {
      if (typeof record.workspace !== 'string' || !workspaces.some((workspace) => workspace.id === record.workspace)) {
        return `runs the workspace ${JSON.stringify(record.workspace)}, which the package does not declare`;
      }
      return { workspace: record.workspace, ...args };
    }
    if (!PackageContributions.isPlainId(record.output)) {
      return `runs the output ${JSON.stringify(record.output)}, which is not a plain id (${PackageContributions.ID_RULE})`;
    }
    return { output: record.output, ...args };
  }

  /** Why `value` cannot name a file of `ui/` of the type `pattern` matches, as the end of a clause; null when it can. */
  private static uiFileProblem(value: unknown, pattern: RegExp, kind: string): string | null {
    if (typeof value !== 'string') {
      return 'that is not a string';
    }
    if (!PackageContributions.isUiPath(value)) {
      return `${JSON.stringify(value)} that is not a path under ${PackageContributions.UI_FOLDER}/ (as "${PackageContributions.UI_FOLDER}/…", without "..")`;
    }
    if (PackageContributions.isReservedUiPath(value)) {
      return `${JSON.stringify(value)} under ${PackageContributions.UI_FOLDER}/${PackageContributions.UI_RESERVED}/, a name that is FluidCAD's`;
    }
    if (!pattern.test(value)) {
      return `${JSON.stringify(value)} that is not ${kind}`;
    }
    return null;
  }

  /** A workspace's `split` with each share in range, or null. */
  private static splitOf(raw: unknown): PackageWorkspace['split'] | null {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return null;
    }
    const [least, most] = PackageContributions.SPLIT_RANGE;
    const split: NonNullable<PackageWorkspace['split']> = {};
    for (const key of ['ratio', 'stackedRatio'] as const) {
      const value = record[key];
      if (value === undefined) {
        continue;
      }
      if (typeof value !== 'number' || !(value >= least && value <= most)) {
        return null;
      }
      split[key] = value;
    }
    return split;
  }

  /**
   * The first key of `record` that is not one of `known`, as the end of a
   * clause naming the keys that are read; null when every key is known.
   * `inside` says where the key is when it is not the record's own
   * (`"split" `).
   */
  private static strayKey(record: Record<string, unknown>, known: readonly string[], inside = ''): string | null {
    const stray = Object.keys(record).find((key) => !known.includes(key));
    return stray === undefined
      ? null
      : `has a ${inside}key ${JSON.stringify(stray)} that is not read (the keys are ${known.join(', ')})`;
  }

  private static isStrings(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
  }

  /** The objects of a list, for a reading that skips what is not one. */
  private static records(value: unknown): Record<string, unknown>[] {
    return (Array.isArray(value) ? value : [])
      .map((item) => PackageContributions.asRecord(item))
      .filter((item): item is Record<string, unknown> => item !== null);
  }

  private static asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }
}
