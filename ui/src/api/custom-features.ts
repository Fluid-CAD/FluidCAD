// Custom features: the project's `*.feature.js` builders, described by data.

import { engineImages } from '../engine-transport/engine-images';
import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable, ValueExpr } from './wire';
import { getJson } from './internal/http';
import { postApplyFeature } from './internal/apply-feature-request';
import type { ApplyFeatureEntity, ApplyFeatureResponse, ConnectorAnchor, SketchSourceRef } from './apply-feature';
import type { EditSessionFields, FeatureEditTarget, FeatureOpKind, ScopeTargetRef } from './feature-edit';
import type { PackageRef } from './packages';

/** A typed-in value a custom feature's `visibleWhen` can compare. */
export type FeatureScalarValue = number | string | boolean;

/** What a select of several (`multiple`) holds: the chosen options' values, in the options' order. */
export type FeatureListValue = (string | number)[];

/**
 * A select's, radio's or select-of-several's value naming a variable in place
 * of an option: an identifier or a dotted member path (`holeSize`,
 * `inst.properties.kind`), written bare into the statement, where the
 * variable's value has to be one of the options when the feature runs.
 */
export type FeatureRefValue = { ref: string };

/**
 * A typed-in value written as a source expression in place of a literal —
 * `left ? 'left' : 'right'` on a select, `count > 4` on a boolean, a
 * template string on a text: the text as the statement has it, which the
 * row shows (with what it resolves to, when the scope says) and writes back
 * as it is. A number row carries its expression as a bare string instead.
 */
export type FeatureExprValue = { expr: string };

/** What a picked face is, as a custom feature's `visibleWhen` tells picks apart (mirror of the engine's `PickedSurface`). */
export type FeaturePickedSurface = 'planar' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform' | 'other';

/**
 * A condition on a picked value (mirror of the engine's `PickCondition`):
 * every field given holds — `picked`, whether it holds anything; `count`, it
 * holds this many picks (or one of these counts); `surface`, it holds picks
 * and each is a face of this surface (or one of these); `not`, the condition
 * given does not hold.
 */
export type FeaturePickCondition = {
  picked?: boolean;
  count?: number | number[];
  surface?: FeaturePickedSurface | FeaturePickedSurface[];
  not?: FeaturePickCondition;
};

/**
 * One case a value's row shows in: every named typed-in value equals the
 * given one, or one of the listed ones, and every named picked value meets
 * its condition.
 */
export type FeatureVisibleCase = Record<string, FeatureScalarValue | FeatureScalarValue[] | FeaturePickCondition>;

/** When a value's row shows: one case, or a list of cases of which any one holds. */
export type FeatureVisibleWhen = FeatureVisibleCase | FeatureVisibleCase[];

/** One case an option is offered in: every named typed-in value equals the given one, or one of the listed ones. */
export type FeatureOptionCase = Record<string, FeatureScalarValue | FeatureScalarValue[]>;

/** When an option is offered: one case, or a list of cases of which any one holds. */
export type FeatureOptionWhen = FeatureOptionCase | FeatureOptionCase[];

/**
 * One conditional default of a typed-in value (mirror of the engine's
 * `ConditionalDefault`): the value it takes while `when` holds. The first
 * entry whose `when` holds wins over the plain `default`.
 */
export type FeatureConditionalDefault = { when: FeatureOptionWhen; value: FeatureScalarValue | FeatureListValue };

/**
 * What a picked value holds, as a `visibleWhen` reads it: each pick's
 * surface — null for a pick that is not a face, or not told apart yet.
 */
export type FeaturePickState = { picks: (FeaturePickedSurface | null)[] };

/** What every value of a custom feature declares (mirror of the engine's snapshot). */
type FeatureParamCommon = {
  /** Always present in a snapshot — filled from the name when the author left it out. */
  label: string;
  description?: string;
  /** A heading the row sits under. */
  group?: string;
  /** The dialog tab the row sits on; rows without one sit above the tabs. */
  tab?: string;
  /** A line of small text under the row's control; `description` stays the tooltip. */
  hint?: string;
  /** What the card beside the dialog shows in place of the feature's aside while this value's row has the focus or the pointer. */
  aside?: FeatureStaticItem[];
  visibleWhen?: FeatureVisibleWhen;
  /** The value may be left out. */
  optional?: boolean;
};

/** One choice of a select or a radio (mirror of the engine's `ChoiceOption`); only `value` reaches the feature. */
export type FeatureChoiceOption = {
  label: string;
  value: string | number;
  /** When the dialog offers the option: typed-in values to match, or a list of such cases, any one matching. Always, without one. */
  when?: FeatureOptionWhen;
  /** A picture of the choice: a file next to the module, served as the icon is. */
  image?: string;
  /** A line under the label. */
  description?: string;
  /** The heading the option is listed under. */
  group?: string;
  /** Further words a search finds the option by. */
  keywords?: string[];
};

/** A value the dialog types in. Lengths are in the document's unit, angles in degrees. */
/** A number's declaration: its range, and how its row looks beside the input. */
export type FeatureNumberSpec = {
  type: 'number' | 'integer' | 'length' | 'angle'; default?: number; min?: number; max?: number; step?: number;
  /** A `slider` (a track from `min` to `max`, its default `min`) or a `stepper` (− / +); left out, the plain input. */
  display?: 'slider' | 'stepper';
  /** A short unit shown at the end of the input. */
  suffix?: string;
};

/** A boolean's declaration: a `checkbox` in place of the toggle. */
export type FeatureBooleanSpec = { type: 'boolean'; default?: boolean; display?: 'checkbox' };

/** A text's declaration: several lines, what the empty input shows, and the limits the whole value keeps to. */
export type FeatureTextSpec = { type: 'text'; default?: string; multiline?: boolean; placeholder?: string; maxLength?: number; pattern?: string };

export type FeatureScalarParam = FeatureParamCommon & {
  /** Defaults that follow other typed-in values: the first whose `when` holds wins over `default`, which applies when none does. */
  defaults?: FeatureConditionalDefault[];
} & (
  | FeatureNumberSpec
  | FeatureBooleanSpec
  | {
    type: 'select'; options: FeatureChoiceOption[];
    /** One option's value; with `multiple`, a list of them — always there, empty when the declaration names none. */
    default?: string | number | FeatureListValue;
    /** Several options may be chosen: the value is a list of theirs. */
    multiple?: boolean;
    /** With `multiple`: the fewest and the most options the list may hold. */
    min?: number;
    max?: number;
    /** A `list` of rows (the default) or a `grid` of images. */
    display?: 'list' | 'grid';
    /** A grid's columns, 2 to 6. */
    columns?: number;
    /** Whether the options can be searched; left out, on above twelve of them. */
    search?: boolean;
  }
  | {
    type: 'radio'; options: FeatureChoiceOption[]; default?: string | number;
    /** Stacked radios (`list`, the default), `inline` on one line, a row of `buttons`, or image `cards`. */
    display?: 'list' | 'inline' | 'buttons' | 'cards';
    /** The cards' columns, 2 to 6. */
    columns?: number;
  }
  | FeatureTextSpec
);

/** The public picker kinds. */
export type FeaturePickerKind =
  | 'sketch' | 'face' | 'edge' | 'axis' | 'plane' | 'solid' | 'feature' | 'connector' | 'point' | 'anchor';

/**
 * A value the dialog picks in the viewport or the timeline; each kind reads
 * its own fields. A list of kinds takes any of them, each click routed to
 * the one kind that takes it (`['connector', 'point', 'anchor']`).
 */
export type FeaturePickerParam = FeatureParamCommon & {
  picker: FeaturePickerKind | FeaturePickerKind[];
  /** The value is a list. */
  multiple?: boolean;
  /** The value is a list of at most this many. */
  max?: number;
  /** The list's order matters, and the dialog lets it be changed. */
  ordered?: boolean;
  /** sketch: left out, the value is the active sketch. */
  implicitDefault?: boolean;
  /** sketch: only sketches that hold geometry. */
  hasGeometry?: boolean;
  /** sketch: helices and other wire sources too. */
  wire?: boolean;
  /** face: only faces of this surface (the engine checks). */
  surface?: 'planar' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform';
  /** face: only faces of the model's own file. */
  sameFile?: boolean;
  /** edge: only edges of this curve (the engine checks). */
  curve?: 'line' | 'circle' | 'arc' | 'ellipse' | 'spline';
  /** edge: a picked face stands for all of its edges. */
  facesAsEdges?: boolean;
  /** feature: only features of these types or ids. */
  types?: string[];
  /** anchor: the well-known points offered on a face or an edge; all of them when left out. */
  anchors?: ('center' | 'start' | 'end' | 'offset')[];
};

export type FeatureParam = FeatureScalarParam | FeaturePickerParam;

/** A custom feature's metadata, as the engine snapshots it — pure data, no code. */
export type FeatureMetaSnapshot = {
  id: string;
  label: string;
  description?: string;
  /** The icon file, relative to the feature's module, verbatim. */
  icon?: string;
  group: 'create' | 'modify';
  kind: 'tool' | 'modifier';
  /** The operations the feature offers; empty for none. */
  operations: FeatureOpKind[];
  /**
   * What a statement without an operation chain does — Add when offered,
   * else the first operation listed; null without operations. The dialog
   * opens on it.
   */
  defaultOperation: FeatureOpKind | null;
  /** Every value, in declaration order. */
  params: Record<string, FeatureParam>;
  call: unknown;
  /** Whether the dialog draws a preview at all. */
  ghost: boolean;
  /**
   * `'always'`: drawn from the start with no toggle. Left out — the default,
   * and every snapshot an older engine packed — it is behind the Preview
   * toggle.
   */
  ghostMode?: 'toggle' | 'always';
  contexts: string[];
  /**
   * Where every value's row sits in the dialog: the author's tree, or the
   * one derived from the values' `group` and `tab`. Each value exactly once.
   */
  layout: FeatureLayoutItem[];
  /** A wider dialog, when the feature asks for one. */
  width?: 'wide' | 'wider';
  /** What the card beside the dialog shows — notes, images and dividers only. */
  aside?: FeatureStaticItem[];
};

/** A line of small text among the rows. */
export type FeatureLayoutNote = { note: string; tone?: 'info' | 'warning'; visibleWhen?: FeatureVisibleWhen };

/** A picture among the rows: a file relative to the feature's module, `height` in px. */
export type FeatureLayoutImage = { image: string; alt?: string; height?: number; visibleWhen?: FeatureVisibleWhen };

export type FeatureLayoutDivider = { divider: true };

/** An item that holds no value. */
export type FeatureStaticItem = FeatureLayoutNote | FeatureLayoutImage | FeatureLayoutDivider;

/** Two to four typed-in rows, notes or images side by side; `widths` one relative share per cell. */
export type FeatureLayoutRow = {
  row: (string | FeatureLayoutNote | FeatureLayoutImage)[];
  widths?: number[];
  visibleWhen?: FeatureVisibleWhen;
};

/** Items under a heading; `collapsed` starts folded and implies `collapsible`. */
export type FeatureLayoutSection = {
  section: string;
  items: (string | FeatureLayoutRow | FeatureStaticItem)[];
  collapsible?: boolean;
  collapsed?: boolean;
  visibleWhen?: FeatureVisibleWhen;
};

export type FeatureLayoutTab = { label: string; items: (string | FeatureLayoutRow | FeatureLayoutSection | FeatureStaticItem)[] };

/** The one set of tabs, at the top level only. */
export type FeatureLayoutTabs = { tabs: FeatureLayoutTab[] };

/** One item of a dialog's layout; a string is a declared value's name. */
export type FeatureLayoutItem = string | FeatureLayoutRow | FeatureLayoutSection | FeatureLayoutTabs | FeatureStaticItem;

/**
 * One entry of the project's feature catalog. A module that fails to load,
 * a builder whose id another shares, or a module exporting no feature is an
 * entry with an `error` (and, for the first and last, no id or metadata).
 */
export type FeatureCatalogEntry = {
  id: string | null;
  exportName: string | null;
  modulePath: string;
  builtIn: boolean;
  meta: FeatureMetaSnapshot | null;
  error?: string;
  /**
   * The installed package the feature comes from; absent for the
   * project's own and the engine's. `library`: in the user library but
   * not used by this project yet — using it pins it first.
   */
  package?: PackageRef;
};

/**
 * `POST /api/engine/restart` — end this engine so the host that runs it
 * starts a fresh one on the same port (`fluidcad serve` does); the page's
 * socket reconnects to it by itself. `error` says why when this engine
 * can't restart itself.
 */
export async function restartEngine(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await engineFetch('api/engine/restart', { method: 'POST' });
    if (res.ok) {
      return { ok: true };
    }
    const body = await res.json().catch(() => null) as { error?: string } | null;
    return { ok: false, error: body?.error ?? `The engine answered ${res.status}.` };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

/**
 * `GET /api/features/catalog` — the features the project offers. Null
 * while the engine is not up, or when the server can't answer.
 */
export async function getFeatureCatalog(signal?: AbortSignal): Promise<FeatureCatalogEntry[] | null> {
  const data = await getJson<{ features: FeatureCatalogEntry[] }>('api/features/catalog', undefined, signal);
  if (!data?.features) {
    return null;
  }
  await engineImages.load('features', data.features.flatMap(featureImageUrls));
  return data.features;
}

/** Every image a feature of the project declares: its icon, its options', its layout's and its asides'. */
function featureImageUrls({ id, builtIn, meta }: FeatureCatalogEntry): string[] {
  if (id === null || builtIn || !meta) {
    return [];
  }
  const paths = meta.icon ? [meta.icon] : [];
  // Only an option and an image of a layout or an aside have an `image`, wherever they stand.
  JSON.stringify([meta.params, meta.layout, meta.aside], (key, value) => {
    if (key === 'image' && typeof value === 'string') {
      paths.push(value);
    }
    return value;
  });
  return paths.map((path) => featureAssetUrl(id, path));
}

/**
 * Where a feature's icon is served — `path` exactly as its metadata
 * declares it. `revision` busts the browser's copy after the module
 * changed.
 */
export function featureAssetUrl(id: string, path: string, revision = 0): string {
  const qs = new URLSearchParams({ id, path });
  if (revision > 0) {
    qs.set('v', String(revision));
  }
  return `api/features/asset?${qs.toString()}`;
}

/** A button of a package workspace's title bar, as the workspace catalog lists it. */
export type WorkspaceCatalogButton = {
  id: string;
  /** The tooltip. */
  title: string;
  label?: string;
  /** A package path under `ui/` to its picture. */
  icon: string;
  toggle?: boolean;
  /** Off the title bar until the workspace's page shows it (`command.set`), and again with each new page. */
  hidden?: boolean;
  keywords?: string[];
  shortcut?: string;
  /**
   * The button opens the part picker (WP 5.10), asking for this: a press
   * opens it, and the workspace's page is told what the user chose.
   */
  pick?: { kinds?: ('part' | 'assembly')[]; multiple?: boolean; quantities?: boolean; hint?: string };
};

/** Where a catalog entry comes from, and what its package's workspaces may ask of the host. */
export type WorkspaceCatalogSource = {
  /** The installed package it comes from; null for the open project's own, read from its `fluidcad.json`. */
  package: PackageRef | null;
  permissions: string[];
  /** Why the package can't be used here: its workspace is offered refused, saying this. */
  problem?: string;
};

/** A package's workspace, as `GET /api/workspaces/catalog` lists it: its id keyed by the package (`@acme/nest:sheets`). */
export type WorkspaceCatalogEntry = WorkspaceCatalogSource & {
  id: string;
  title: string;
  /** Its page: a package path under `ui/`. */
  entry: string;
  slot: 'split' | 'full';
  /** What a `split` workspace is open for: the model files it was opened beside (`model`, the default) or the project. */
  follows?: 'model' | 'project';
  scenes?: ('part' | 'assembly')[];
  when?: string;
  whenMissing?: string;
  /** A package path under `ui/` to its picture. */
  icon?: string;
  /** A button in the side rail. */
  rail?: boolean;
  split?: { ratio?: number; stackedRatio?: number };
  commands?: WorkspaceCatalogButton[];
};

/** A package's command, as `GET /api/workspaces/catalog` lists it: keyed by the package (`@acme/nest:nest`), and so the workspace its `run` opens. */
export type CommandCatalogEntry = WorkspaceCatalogSource & {
  id: string;
  title: string;
  tip?: string;
  icon?: string;
  keywords?: string[];
  context?: 'part' | 'assembly';
  /** The toolbar group its button sits in. */
  toolbar?: string;
  shortcut?: string;
  run: { workspace: string; args?: unknown } | { output: string; args?: unknown };
};

/**
 * The workspaces and commands the project's packages add to the page, and the
 * workspace API the engine speaks (its `WORKSPACE_API_VERSION`, kept equal to
 * `FRAME_API_VERSION`; absent from an engine older than the number).
 */
export type WorkspaceCatalog = { workspaces: WorkspaceCatalogEntry[]; commands: CommandCatalogEntry[]; api?: number };

/**
 * `GET /api/workspaces/catalog` — the workspaces and commands the project's
 * packages and the project's own declare. Null when the server can't
 * answer.
 */
export async function fetchWorkspaceCatalog(signal?: AbortSignal): Promise<WorkspaceCatalog | null> {
  const data = await getJson<Partial<WorkspaceCatalog>>('api/workspaces/catalog', undefined, signal);
  if (!data || !Array.isArray(data.workspaces) || !Array.isArray(data.commands)) {
    return null;
  }
  await engineImages.load('workspaces', workspaceImageUrls(data.workspaces, data.commands));
  return { workspaces: data.workspaces, commands: data.commands, ...(typeof data.api === 'number' ? { api: data.api } : {}) };
}

/** Every icon the packages' workspaces and commands declare, a workspace's buttons' among them. */
function workspaceImageUrls(workspaces: WorkspaceCatalogEntry[], commands: CommandCatalogEntry[]): string[] {
  const icons = [
    ...workspaces.flatMap((entry) => [entry, ...entry.commands ?? []].map(({ icon }) => ({ entry, icon }))),
    ...commands.map((entry) => ({ entry, icon: entry.icon })),
  ];
  return icons.flatMap(({ entry, icon }) => (icon === undefined ? [] : [workspaceAssetUrl(entry.id, icon, entry.package?.version)]));
}

/**
 * Where a package workspace's page is served (`/api/package-ui/…`, the
 * sandboxed route): an installed package's at its version, the open
 * project's own read from its `ui/` folder. `packagePath` is under `ui/`.
 */
export function packageUiUrl(ref: PackageRef | null, packagePath: string): string {
  const inUi = packagePath.replace(/^ui\//, '').split('/').map(encodeURIComponent).join('/');
  // The name goes in as it is, `@` and all: the page's policy names the same prefix.
  return ref ? `api/package-ui/${ref.name}/${encodeURIComponent(ref.version)}/${inUi}` : `api/package-ui/project/${inUi}`;
}

/**
 * Where an icon of a package's workspace or command is served: `key` the
 * workspace's or the command's keyed id, `packagePath` as its declaration names
 * it. `version` keeps a newer version's picture from being one cached for
 * an older.
 */
export function workspaceAssetUrl(key: string, packagePath: string, version?: string): string {
  const qs = new URLSearchParams({ workspace: key, path: packagePath });
  if (version) {
    qs.set('v', version);
  }
  return `api/workspaces/asset?${qs.toString()}`;
}

/** One thing a custom feature dialog picked for a value. */
export type CustomPickInput =
  /** Faces or edges picked in the viewport — one per value, every picked shape in it. */
  | { kind: 'entities'; entities: ApplyFeatureEntity[] }
  /**
   * A statement picked in the viewport or the timeline: a sketch, an axis or
   * plane statement, a solid, a feature, a connector — `picker` the kind it
   * was picked as when the value takes several, `slot` a connector copy's.
   */
  | ({ kind: 'statement'; picker?: FeaturePickerKind; slot?: number } & SketchSourceRef)
  /** A vertex picked in the viewport: a point value's. */
  | { kind: 'point'; entity: { shapeId: string; sub: { type: 'vertex'; index: number } } }
  /** A face or an edge picked in the viewport and the point taken on it: an anchor value's. */
  | { kind: 'anchor'; entity: ApplyFeatureEntity; anchor: ConnectorAnchor }
  /** A world axis or an origin plane. */
  | { kind: 'standard'; name: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' }
  /** Edit only: one element of the statement's own value, by position. */
  | { kind: 'verbatim'; sourceIndex: number };

/** The request fields a custom feature's create and edit share. */
type CustomFeatureFields = {
  /** The feature's catalog id. */
  id: string;
  /** Typed-in values by name, a select of several's as a list (`[]` writes an empty one), a choice naming a variable as `{ ref }`, any kind's expression as `{ expr }`; `null` drops one (edit). */
  values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue | null>;
  /** Picked values by name, element by element; an empty list drops one (edit). */
  picks: Record<string, CustomPickInput[]>;
  operation?: FeatureOpKind;
  newVariables?: NewVariable[];
  preview?: true;
  signal?: AbortSignal;
};

/** A custom feature create: the `.scope(…)` solids by call site. */
export type CustomFeatureApplyOptions = CustomFeatureFields & { scope?: SketchSourceRef[] };

/**
 * A custom feature edit: a value or pick left out keeps the statement's own
 * text; `scope` is the full replacement list (omitted keeps the chain).
 */
export type CustomFeatureEditOptions = CustomFeatureFields & EditSessionFields & { scope?: ScopeTargetRef[] };

/** Write (or preview) a custom feature's statement. */
export async function applyCustomFeature(options: CustomFeatureApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'custom',
    custom: CustomFeatureRequests.body(options),
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** Rewrite (or preview) the custom feature statement at `edit` in place. */
export async function applyCustomFeatureEdit(
  edit: FeatureEditTarget,
  options: CustomFeatureEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'custom',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    custom: CustomFeatureRequests.body(options),
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The `custom` object of an apply request. */
class CustomFeatureRequests {
  static body(options: CustomFeatureFields & { scope?: unknown[] }): Record<string, unknown> {
    return {
      id: options.id,
      values: options.values,
      picks: options.picks,
      ...(options.operation ? { operation: options.operation } : {}),
      ...(options.scope !== undefined ? { scope: options.scope } : {}),
    };
  }
}
