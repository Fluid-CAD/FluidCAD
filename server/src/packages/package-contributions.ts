import { FileKinds } from '../file-kinds.ts';

/**
 * What a package's panels may ask of the host, beyond drawing in their own
 * frame: `scene:read` (be told of each render, ask any provider, take
 * pictures of the model on screen and read its parameters) and
 * `selection` (see what the user selects in the 3D view, highlight there,
 * and take the viewport's clicks for a pick).
 */
export type PackagePermission = 'scene:read' | 'selection';

/**
 * What a title bar button that opens the part picker asks for (WP 5.10):
 * what the picker lists (both kinds when left out), whether the user may
 * choose several exports, whether each is chosen a number of times, and the
 * line the picker shows under the panel's name.
 */
export type PackagePick = {
  kinds?: ('part' | 'assembly')[];
  multiple?: boolean;
  quantities?: boolean;
  hint?: string;
};

/** A button of a panel's title bar: the host draws it, and a press is sent to the panel's page. */
export type PackagePanelCommand = {
  /** Plain, unique among the panel's buttons. */
  id: string;
  /** The tooltip. */
  title: string;
  /** The text beside the icon, when the button shows one. */
  label?: string;
  /** A package path under `ui/` to an SVG or PNG. */
  icon: string;
  /** A button that stays pressed. */
  toggle?: boolean;
  keywords?: string[];
  /** The keys that press it, as {@link PackageContributions.isShortcut} reads them. Declared only: the page binds it. */
  shortcut?: string;
  /**
   * The button opens the part picker: a press opens it, and the panel's
   * page is told what the user chose (`parts-picked`) instead of the press.
   */
  pick?: PackagePick;
};

/** A panel a package declares: a page of its `ui/` folder the host seats in a slot. */
export type PackagePanel = {
  /** Plain, unique among the package's panels; keyed by the package wherever it is read ({@link PackageContributions.keyOf}). */
  id: string;
  title: string;
  /** The page: a package path under `ui/` ending in `.html` or `.htm`. */
  entry: string;
  /** Where it is seated; `split` when the author names none. */
  slot: 'split' | 'full';
  /** The scenes it applies to; omitted, every scene. */
  scenes?: ('part' | 'assembly')[];
  /**
   * A fact the scene must hold for the panel to apply: a core fact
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
   * Whether the panel has a button in the side rail that opens and closes
   * it; omitted, none. A rail button is its {@link icon}, so a panel with
   * one declares an icon. Quick Find lists the panel either way.
   */
  rail?: boolean;
  /** The model's share of the width side by side, and of the height stacked. */
  split?: { ratio?: number; stackedRatio?: number };
  commands?: PackagePanelCommand[];
};

/**
 * What the host does when a command runs: open one of the package's panels
 * (its page is told the command and `args`), or open the Export dialog on
 * an output.
 */
export type PackageCommandRun =
  | { panel: string; args?: unknown }
  | { output: string; args?: unknown };

/** A command that exists while no panel is open. It runs no package code: {@link run} names what the host does. */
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
 * suffix opens one of the package's panels on it, with the model it is
 * about on screen beside the panel.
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
  /** The panel a file of the kind opens: one of the package's panels, by its plain id. */
  panel: string;
  /** How a file of the kind names its model; `none` when the author names no way. */
  subject: PackageDocumentSubject;
  /** What a new file of the kind starts as: a package path under `ui/`, of the document's own type (`.js` or `.json`). */
  template?: string;
};

/** Everything a package adds to the page, as its `package` block or its manifest declares it. */
export type PackageContributionSet = {
  permissions: PackagePermission[];
  panels: PackagePanel[];
  commands: PackageCommand[];
  /** Its kinds of document; present only when it declares one. */
  documents?: PackageDocument[];
};

/**
 * The panels, title bar buttons, commands and kinds of document a package
 * declares, and the permissions its panels ask for: the keys `permissions`,
 * `panels`, `commands` and `documents` of the `package` block of the
 * author's `fluidcad.json`, which `fluidcad pack` copies into
 * `manifest.json`. They are read without running any package code.
 *
 * Two readings:
 * - {@link parse}, strict, for the author's block: one problem refuses the
 *   whole block, as every other field of it does.
 * - {@link read}, lenient, for an installed manifest: a malformed panel or
 *   command is left out, a malformed shortcut is dropped from the command
 *   that declares it, as is a rail or toolbar button with no icon to show, and a permission this engine does not know is
 *   dropped, so an older engine reading a newer package grants less, never
 *   more.
 *
 * Ids are plain, and what one declaration says of another (`run.panel`, a
 * document's `panel`) names an id of the same package: a package cannot
 * point at another package's panel.
 *
 * A document's suffix is `.<word>.js` (a code document, which may name its
 * model by an import) or `.<word>.json` (a data document, which may name it
 * in its `"model"` field), and never one of FluidCAD's own kinds
 * (`FileKinds.CORE`). A document about a model opens a `split` panel, so
 * the model stays on screen beside it; one about no model opens a `full`
 * panel, in the model's place.
 *
 * Node built-ins only, and no import but the import-free file kinds table:
 * `package-fields.ts`, which the plain-JS CLI imports compiled, reads the
 * block through this class.
 */
export class PackageContributions {
  /** The permissions a package may declare. */
  static readonly PERMISSIONS: readonly PackagePermission[] = ['scene:read', 'selection'];
  /** Names kept for later: declaring one is refused, so no installed package holds one. */
  static readonly RESERVED_PERMISSIONS: readonly string[] = ['source:write', 'files', 'network'];
  /** Keys of the block this engine does not read yet: refused, so nobody ships a declaration nothing checks. */
  static readonly UNREAD_KEYS: readonly string[] = ['workbenches'];
  /** The keys of the block this class reads. */
  static readonly KEYS = ['permissions', 'panels', 'commands', 'documents'] as const;

  /** The folder a package keeps its pages and their files in. */
  static readonly UI_FOLDER = 'ui';
  /**
   * The name directly under {@link UI_FOLDER} that is FluidCAD's: every
   * panel page finds FluidCAD's own files there, beside its own (the panel
   * kit's stylesheet, `ui/_fluidcad/panel-kit.css`). A package ships nothing
   * by that name, in any case, and names nothing under it.
   */
  static readonly UI_RESERVED = '_fluidcad';
  /** The longest a panel's title may be. */
  static readonly TITLE_LENGTH = 60;
  /** The longest a toolbar group's name may be. */
  static readonly TOOLBAR_LENGTH = 40;
  /** What a panel's own title bar is named by among the toolbars: no command of a package may sit there. */
  static readonly PANEL_TOOLBAR_PREFIX = 'panel:';
  /** The most buttons a panel's title bar may hold. */
  static readonly PANEL_COMMANDS = 8;
  /** The least and the most of the panel's slot the model may be given. */
  static readonly SPLIT_RANGE: readonly [number, number] = [0.22, 0.78];
  /** The facts every scene is told with, which a panel's `when` may name. */
  static readonly CORE_FACTS: readonly string[] = ['sheetMetal', 'mates', 'sectionView'];

  /** Every key a panel may have. The strict reading refuses any other, so a misspelt key is told at pack time. */
  static readonly PANEL_KEYS: readonly string[] = ['id', 'title', 'entry', 'slot', 'scenes', 'when', 'whenMissing', 'icon', 'split', 'rail', 'commands'];
  /** Every key a panel's `split` may have. */
  static readonly SPLIT_KEYS: readonly string[] = ['ratio', 'stackedRatio'];
  /** Every key a panel's title bar button may have. */
  static readonly BUTTON_KEYS: readonly string[] = ['id', 'title', 'label', 'icon', 'toggle', 'keywords', 'shortcut', 'pick'];
  /** Every key a button's `pick` may have. */
  static readonly PICK_KEYS: readonly string[] = ['kinds', 'multiple', 'quantities', 'hint'];
  /** What a button's picker may list. */
  static readonly PICK_KINDS: readonly ('part' | 'assembly')[] = ['part', 'assembly'];
  /** The longest a picker's hint may be: the page cuts a longer one (`FRAME_HINT_MAX_CHARS`). */
  static readonly PICK_HINT_LENGTH = 200;
  /** Every key a command may have. */
  static readonly COMMAND_KEYS: readonly string[] = ['id', 'title', 'tip', 'icon', 'keywords', 'context', 'run', 'shortcut', 'toolbar'];
  /** Every key a document may have. `workbench` is read only to be refused: no workbench exists yet. */
  static readonly DOCUMENT_KEYS: readonly string[] = ['id', 'suffix', 'title', 'icon', 'panel', 'workbench', 'subject', 'template'];
  /** The ways a document may name its model. */
  static readonly SUBJECTS: readonly PackageDocumentSubject[] = ['import', 'field', 'none'];
  /** A document's suffix: a dot, one word, and `.js` or `.json`. */
  static readonly DOCUMENT_SUFFIX = /^\.[a-z][a-z0-9-]*\.(js|json)$/;
  /** {@link DOCUMENT_SUFFIX} in words, for a sentence. */
  static readonly DOCUMENT_SUFFIX_RULE = '".<word>.js" or ".<word>.json", the word of lowercase letters, digits and "-", starting with a letter';

  private static readonly SLOTS: readonly string[] = ['split', 'full'];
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

  /** `('@acme/nest', 'sheets')` → `@acme/nest:sheets`: the key a panel or command is known by outside its package (lib `FeatureKey.of`'s rule). */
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
   * What a package's panels may do with the permission `name`, in one
   * sentence the user reads before trusting the package: the install
   * dialog, the Packages lists, `fluidcad install` and the MCP tools all
   * show these words. Each says what the panel's page may do, and no more:
   * the package's own code (a feature, a part) runs in the engine whatever
   * its panels may do. `panels` is how many the package has, for the
   * subject's number. A name this FluidCAD does not know is said as such:
   * it is not granted. The page (`PackageText` in
   * `ui/src/ui/packages/packages-state.ts`) and the MCP server keep the
   * same words; `server/tests/panel-api-version.test.ts` and the MCP's hub
   * tests fail when they differ.
   */
  static permissionSentence(name: string, panels: number): string {
    const subject = panels === 1 ? 'Its panel' : 'Its panels';
    switch (name) {
      case 'scene:read':
        return `${subject} can read the model on screen: which file is open, the name and type of each feature, `
          + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.';
      case 'selection':
        return `${subject} can see what you point at and select in the 3D view, clear the selection, `
          + 'light up faces and edges there, and ask you to click on the model to pick something.';
      default:
        return `${subject} ${panels === 1 ? 'asks' : 'ask'} for ${JSON.stringify(name)}, which this FluidCAD does not know and will not grant.`;
    }
  }

  /** What a package's panels may do when they ask for no permission, in the words of {@link permissionSentence}. */
  static noPermissionSentence(panels: number): string {
    return panels === 1
      ? 'Its panel draws in its own frame and reads nothing of the model.'
      : 'Its panels draw in their own frame and read nothing of the model.';
  }

  /**
   * What an installed or inspected package's panels are and what they may
   * do, as the user is told before trusting it; null for a package without
   * panels. `lines` holds a {@link permissionSentence} for each permission
   * this FluidCAD grants, in the order of {@link PERMISSIONS}, or the
   * {@link noPermissionSentence} when there is none; then one for each name
   * the manifest declares that this FluidCAD does not know.
   */
  static accessOf(manifest: unknown): { panels: { id: string; title: string }[]; lines: string[] } | null {
    const panels = PackageContributions.read(manifest).panels.map((panel) => ({ id: panel.id, title: panel.title }));
    if (panels.length === 0) {
      return null;
    }
    const declared = PackageContributions.asRecord(manifest)?.permissions;
    const names = Array.isArray(declared) ? declared.filter((name): name is string => typeof name === 'string') : [];
    const granted = PackageContributions.PERMISSIONS.filter((name) => names.includes(name));
    const unknown = [...new Set(names.filter((name) => !PackageContributions.isPermission(name)))];
    const lines = granted.length > 0
      ? granted.map((name) => PackageContributions.permissionSentence(name, panels.length))
      : [PackageContributions.noPermissionSentence(panels.length)];
    return { panels, lines: [...lines, ...unknown.map((name) => PackageContributions.permissionSentence(name, panels.length))] };
  }

  /**
   * The panel API a manifest's panels were packed against when it is newer
   * than `engineApi`, the reader's own `PANEL_API_VERSION`: those panels
   * may call what this engine does not have, so they are refused, and the
   * rest of the package loads. Null for a package without panels, and for
   * one whose `panelApi` is absent (packed before it was written, against
   * version 1), not above `engineApi`, or no whole number: an archive with
   * such a value is refused at install (`PackageArchive`), so an installed
   * manifest never holds one.
   */
  static newerPanelApi(manifest: unknown, engineApi: number): number | null {
    const api = PackageContributions.asRecord(manifest)?.panelApi;
    if (!Number.isSafeInteger(api) || (api as number) <= engineApi) {
      return null;
    }
    return PackageContributions.read(manifest).panels.length > 0 ? api as number : null;
  }

  /** Whether `value` may be a manifest's `panelApi`: a whole number above zero. */
  static isPanelApi(value: unknown): value is number {
    return Number.isSafeInteger(value) && (value as number) > 0;
  }

  /** Whether a set declares nothing. */
  static isEmpty(set: PackageContributionSet): boolean {
    return set.permissions.length === 0 && set.panels.length === 0 && set.commands.length === 0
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
   * Every file of `ui/` a set names, with who names it (`panel "sheets"`,
   * `command "nest"`, `document "job"`) and as what (`entry`, `icon`,
   * `template`), in declaration order.
   */
  static filesOf(set: Pick<PackageContributionSet, 'panels' | 'commands' | 'documents'>): { path: string; owner: string; role: 'entry' | 'icon' | 'template' }[] {
    const out: { path: string; owner: string; role: 'entry' | 'icon' | 'template' }[] = [];
    for (const panel of set.panels) {
      const owner = `panel ${JSON.stringify(panel.id)}`;
      out.push({ path: panel.entry, owner, role: 'entry' });
      if (panel.icon !== undefined) {
        out.push({ path: panel.icon, owner, role: 'icon' });
      }
      for (const button of panel.commands ?? []) {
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
   * The fact a panel's `when` names, as the scene tells it: a core fact as
   * it is, the plain id of one of the package's providers keyed by the
   * package (`@acme/nest:sheets`, {@link keyOf}), as the engine keys the
   * provider whose fact it is.
   */
  static factOf(packageName: string, when: string): string {
    return PackageContributions.CORE_FACTS.includes(when) ? when : PackageContributions.keyOf(packageName, when);
  }

  /**
   * Why a panel's `when` names no fact the scene can tell, as a clause
   * after the panel (`has a "when" … that is …`); null when it does. A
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
   * the same words; `server/tests/panel-api-version.test.ts` and the MCP's
   * hub tests fail when they differ.
   */
  static providerCodeSentence(): string {
    return 'Its code runs in FluidCAD whenever a project is open, to work out what its panels and exports show.';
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
   * "package" whose panel "sheets" has no "entry"`).
   *
   * A panel's `when` is a core fact or a plain id. `facts`, when the caller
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

    const panels: PackagePanel[] = [];
    if (record.panels !== undefined) {
      if (!Array.isArray(record.panels)) {
        return { problem: 'whose "panels" is not a list' };
      }
      for (const raw of record.panels) {
        const panel = PackageContributions.panelOf(raw, false, options.facts);
        if (typeof panel === 'string') {
          return { problem: panel };
        }
        if (panels.some((other) => other.id === panel.id)) {
          return { problem: `with two panels of the id ${JSON.stringify(panel.id)}: give each panel its own id` };
        }
        panels.push(panel);
      }
    }

    const commands: PackageCommand[] = [];
    if (record.commands !== undefined) {
      if (!Array.isArray(record.commands)) {
        return { problem: 'whose "commands" is not a list' };
      }
      for (const raw of record.commands) {
        const command = PackageContributions.commandOf(raw, panels, false);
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
        const document = PackageContributions.documentOf(raw, panels, false);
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
    return { contributions: { permissions, panels, commands, ...(documents.length > 0 ? { documents } : {}) } };
  }

  /**
   * The lenient reading of an installed package's manifest: what holds
   * together is kept, in the manifest's order, and the rest is left out (a
   * document whose suffix another of the package's documents already has,
   * the later one). A manifest from before panels reads as nothing.
   */
  static read(manifest: unknown): PackageContributionSet {
    const record = PackageContributions.asRecord(manifest) ?? {};
    const permissions: PackagePermission[] = [];
    for (const name of Array.isArray(record.permissions) ? record.permissions : []) {
      if (PackageContributions.isPermission(name) && !permissions.includes(name)) {
        permissions.push(name);
      }
    }
    const panels: PackagePanel[] = [];
    for (const raw of Array.isArray(record.panels) ? record.panels : []) {
      const panel = PackageContributions.panelOf(raw, true);
      if (typeof panel !== 'string' && !panels.some((other) => other.id === panel.id)) {
        panels.push(panel);
      }
    }
    const commands: PackageCommand[] = [];
    for (const raw of Array.isArray(record.commands) ? record.commands : []) {
      const command = PackageContributions.commandOf(raw, panels, true);
      if (typeof command !== 'string' && !commands.some((other) => other.id === command.id)) {
        commands.push(command);
      }
    }
    const documents: PackageDocument[] = [];
    for (const raw of Array.isArray(record.documents) ? record.documents : []) {
      const document = PackageContributions.documentOf(raw, panels, true);
      if (typeof document !== 'string' && !documents.some((other) => other.id === document.id || other.suffix === document.suffix)) {
        documents.push(document);
      }
    }
    return { permissions, panels, commands, ...(documents.length > 0 ? { documents } : {}) };
  }

  /**
   * Why an archive's manifest cannot be installed for its contributions, as
   * a sentence; null when nothing is wrong. Each of the four keys it has
   * must be a list, and every entry, icon and template they name must be
   * one of the archive's `files`: a panel whose page is not shipped could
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
    for (const panel of PackageContributions.records(record.panels)) {
      const name = typeof panel.id === 'string' ? `the panel '${panel.id}'` : 'a panel';
      if (named(panel.entry)) {
        return `${name} declares the entry ${panel.entry}, which the package doesn't ship`;
      }
      const icons = [panel.icon, ...PackageContributions.records(panel.commands).map((button) => button.icon)];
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
   * One panel as declared, `slot` filled in; a problem clause when it does
   * not hold together. `lenient` drops a button's malformed shortcut
   * instead of refusing the panel for it. `facts`, when known, are the
   * package's providers that tell a fact (see {@link parse}).
   */
  private static panelOf(raw: unknown, lenient: boolean, facts?: readonly string[]): PackagePanel | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return 'with a panel that is not an object { id, title, entry, … }';
    }
    if (record.id === undefined) {
      return 'with a panel without an "id"';
    }
    if (!PackageContributions.isPlainId(record.id)) {
      return `with a panel whose "id" ${JSON.stringify(record.id)} is not a plain id (${PackageContributions.ID_RULE})`;
    }
    const who = `whose panel ${JSON.stringify(record.id)}`;
    if (!lenient) {
      const stray = PackageContributions.strayKey(record, PackageContributions.PANEL_KEYS)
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
    const panel: PackagePanel = { id: record.id, title: record.title, entry: record.entry as string, slot: 'split' };

    if (record.slot !== undefined) {
      if (!PackageContributions.SLOTS.includes(record.slot as string)) {
        return `${who} has a "slot" ${JSON.stringify(record.slot)} that is not one of: ${PackageContributions.SLOTS.join(', ')}`;
      }
      panel.slot = record.slot as PackagePanel['slot'];
    }
    if (record.scenes !== undefined) {
      if (!Array.isArray(record.scenes) || !record.scenes.every((scene) => PackageContributions.SCENES.includes(scene))) {
        return `${who} has "scenes" that is not a list of: ${PackageContributions.SCENES.join(', ')}`;
      }
      panel.scenes = [...new Set(record.scenes)] as PackagePanel['scenes'];
    }
    if (record.when !== undefined) {
      const problem = PackageContributions.whenProblem(record.when, facts);
      if (problem !== null) {
        return `${who} ${problem}`;
      }
      panel.when = record.when as string;
    }
    if (record.whenMissing !== undefined) {
      if (typeof record.whenMissing !== 'string') {
        return `${who} has a "whenMissing" that is not a string`;
      }
      panel.whenMissing = record.whenMissing;
    }
    if (record.icon !== undefined) {
      const icon = PackageContributions.uiFileProblem(record.icon, PackageContributions.ICON_FILE, 'an .svg or .png image');
      if (icon !== null) {
        return `${who} has an "icon" ${icon}`;
      }
      panel.icon = record.icon as string;
    }
    if (record.rail !== undefined) {
      if (typeof record.rail === 'boolean' && (record.rail === false || panel.icon !== undefined)) {
        panel.rail = record.rail;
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
      panel.split = split;
    }
    if (record.commands !== undefined) {
      if (!Array.isArray(record.commands)) {
        return `${who} has "commands" that is not a list`;
      }
      if (record.commands.length > PackageContributions.PANEL_COMMANDS) {
        return `${who} has ${record.commands.length} buttons; a panel can have at most ${PackageContributions.PANEL_COMMANDS}`;
      }
      const buttons: PackagePanelCommand[] = [];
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
      panel.commands = buttons;
    }
    return panel;
  }

  /** One title bar button of the panel `who` names; a problem clause when it does not hold together. */
  private static buttonOf(raw: unknown, who: string, lenient: boolean): PackagePanelCommand | string {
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
    const button: PackagePanelCommand = { id: record.id, title: record.title, icon: record.icon as string };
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
   * One command, whose `run` may name one of `panels`; a problem clause
   * when it does not hold together. `lenient` drops a malformed shortcut
   * instead of refusing the command for it.
   */
  private static commandOf(raw: unknown, panels: readonly PackagePanel[], lenient: boolean): PackageCommand | string {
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
    const run = PackageContributions.runOf(record.run, panels);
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
   * One kind of document, whose `panel` must be one of `panels`; a problem
   * clause when it does not hold together. The lenient reading leaves out
   * what the strict one refuses, but for a key it does not read.
   */
  private static documentOf(raw: unknown, panels: readonly PackagePanel[], lenient: boolean): PackageDocument | string {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return 'with a document that is not an object { id, suffix, title, panel, … }';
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
      return record.panel !== undefined
        ? `${who} has both a "panel" and a "workbench": a document opens one of them`
        : `${who} has a "workbench", which this FluidCAD does not read yet: name a "panel" instead`;
    }
    if (record.panel === undefined) {
      return `${who} has no "panel"`;
    }
    const panel = panels.find((candidate) => candidate.id === record.panel);
    if (typeof record.panel !== 'string' || panel === undefined) {
      return `${who} opens the panel ${JSON.stringify(record.panel)}, which the package does not declare`;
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
    if (subject === 'none' && panel.slot !== 'full') {
      return `${who} is about no model ("subject" "none") and opens the panel ${JSON.stringify(panel.id)} beside the model: `
        + 'give that panel "slot": "full", in the model\'s place, or give the document a "subject"';
    }
    if (subject !== 'none' && panel.slot === 'full') {
      return `${who} names its model by ${JSON.stringify(subject)} and opens the panel ${JSON.stringify(panel.id)} in the model's place, `
        + 'which would hide that model: give the panel "slot": "split", or the document "subject": "none"';
    }

    const document: PackageDocument = { id: record.id, suffix: suffix[0], title: record.title, panel: panel.id, subject };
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
    if (typeof value === 'string' && value.startsWith(PackageContributions.PANEL_TOOLBAR_PREFIX)) {
      return `has a "toolbar" ${JSON.stringify(value)} that starts with "${PackageContributions.PANEL_TOOLBAR_PREFIX}", which names a panel's own title bar: declare the button under the panel's "commands"`;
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

  /** A command's `run`: exactly one of `panel` and `output`; a problem clause (after the command's name) otherwise. */
  private static runOf(raw: unknown, panels: readonly PackagePanel[]): PackageCommandRun | string {
    const record = PackageContributions.asRecord(raw);
    const forms = 'has a "run" that is not { "panel": "<panel id>" } or { "output": "<output id>" }, each with optional "args"';
    if (record === null) {
      return raw === undefined ? 'has no "run"' : forms;
    }
    const keys = Object.keys(record).filter((key) => key !== 'args');
    if (keys.length !== 1 || (keys[0] !== 'panel' && keys[0] !== 'output')) {
      return forms;
    }
    const args = record.args === undefined ? {} : { args: record.args };
    if (keys[0] === 'panel') {
      if (typeof record.panel !== 'string' || !panels.some((panel) => panel.id === record.panel)) {
        return `runs the panel ${JSON.stringify(record.panel)}, which the package does not declare`;
      }
      return { panel: record.panel, ...args };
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

  /** A panel's `split` with each share in range, or null. */
  private static splitOf(raw: unknown): PackagePanel['split'] | null {
    const record = PackageContributions.asRecord(raw);
    if (record === null) {
      return null;
    }
    const [least, most] = PackageContributions.SPLIT_RANGE;
    const split: NonNullable<PackagePanel['split']> = {};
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
