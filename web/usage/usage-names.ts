/**
 * Every word a report may hold. What is sent is always one of these and
 * never something read from a project: a tool of a package, say, goes by
 * `custom feature`, whatever its name.
 */

const names = (bench: string, tools: string) => tools.trim().split(/\s+/).map((tool) => `${bench}:${tool}`);

const CUSTOM_FEATURE = 'custom feature';

/** The tools of the toolbars, by their ids in `ui/src/ui/quick-find/tool-index.ts`. */
const TOOLS: ReadonlySet<string> = new Set([
  ...names('part', `sketch finish-sketch part plane extrude revolve sweep loft shell fillet chamfer rib hole wrap thicken split boolean
    repeat copy mirror translate rotate color connector helix intersection-curve projected-curve offset-curve bridge curve
    offset-surface fill delete-face draft section expose
    sheet-metal-rules tab flange contour-flange lofted-flange bend jog hem cutout unbend rebend flat-pattern`),
  ...names('sketch', `line polyline bezier spline circle ellipse polygon rect arc3 arc2 earc slot text image dxf svg fillet offset split trim
    project intersect copy mirror guide`),
  ...names('constraint', `coincident horizontal vertical parallel perpendicular tangent equal concentric collinear midpoint symmetric fix
    dimension angle`),
  ...names('assembly', 'insert move fastened revolute slider cylindrical planar tangent gear rack replicate connector'),
  CUSTOM_FEATURE,
]);

/** These are switched on, which is all there is to using them. */
export const SWITCHES: ReadonlySet<string> = new Set(['sketch:guide', 'part:flat-pattern']);

/** What the tool with this id is reported as, or null for one that is not. */
export function toolName(id: string): string | null {
  return /^(custom|part:feature):/.test(id) ? CUSTOM_FEATURE : TOOLS.has(id) ? id : null;
}

/** What a request to the engine says of what the user did. */
export type Deed =
  | { kind: 'tool'; tool: string }
  /** With the tool that is open, preferably the one of this name. */
  | { kind: 'open tool'; feature: string | null }
  | { kind: 'action'; action: string };

const FORMATS = new Set(['step', 'stl', '3mf', 'glb', 'gltf', 'obj', 'dxf', 'svg']);
/** A dimension is one tool, whatever it measures. */
const DIMENSIONS = new Set(['distance', 'radius', 'diameter', 'length']);

const deedOf = (id: string): Deed | null => {
  const tool = toolName(id);
  return tool === null ? null : { kind: 'tool', tool };
};
const constraintDeed = (kind: string) => deedOf(`constraint:${DIMENSIONS.has(kind) ? 'dimension' : kind}`);
const action = (name: string) => (): Deed => ({ kind: 'action', action: name });

/** By method and path. Of a body only the one field that says which tool it was is looked at, and only to find it in the lists above. */
const DEEDS: Readonly<Record<string, (body: () => any) => Deed | null>> = {
  'POST apply-feature': (body) => {
    const { feature, preview } = body();
    if (preview || typeof feature !== 'string') {
      return null;
    }
    return feature === 'custom' ? { kind: 'tool', tool: CUSTOM_FEATURE } : { kind: 'open tool', feature };
  },
  'POST sketch/insert-solved': (body) => {
    const { geometry, texts, constraints } = body();
    if (geometry?.length > 0 || texts?.length > 0) {
      return { kind: 'open tool', feature: null };
    }
    return constraints?.length > 0 ? constraintDeed(constraints[0].kind) : { kind: 'action', action: 'delete in sketch' };
  },
  'POST insert-geometry': () => ({ kind: 'open tool', feature: null }),
  'POST sketch-image': () => deedOf('sketch:image'),
  'POST sketch/trim': () => deedOf('sketch:trim'),
  'POST sketch/split': () => deedOf('sketch:split'),
  'POST sketch/fillet': () => deedOf('sketch:fillet'),
  'POST sketch/add-constraint': (body) => constraintDeed(body().kind),
  'POST part/new': () => deedOf('part:part'),
  'POST instance-pose': () => deedOf('assembly:move'),
  'POST part-catalog/insert': () => deedOf('assembly:insert'),
  'POST assembly-mate': (body) => {
    const { create, edit } = body();
    return deedOf(`assembly:${(create ?? edit)?.type}`);
  },
  'POST assembly-relation': (body) => {
    const { create, edit } = body();
    return deedOf((create ?? edit)?.type === 'gear' ? 'assembly:gear' : 'assembly:rack');
  },
  'POST assembly-replicate': () => deedOf('assembly:replicate'),
  'POST assembly-connector': () => deedOf('assembly:connector'),
  'POST assembly-connector-copy': () => deedOf('assembly:connector'),
  'POST export': (body) => {
    const { format } = body();
    return { kind: 'action', action: `export ${FORMATS.has(format) ? format : 'other'}` };
  },
  'POST sketch/delete': action('delete in sketch'),
  'POST remove-feature': (body) => (body().preview || body().dryRun ? null : { kind: 'action', action: 'delete feature' }),
  'POST move-to-part': (body) => (body().dryRun ? null : { kind: 'action', action: 'move to part' }),
  'POST rename-feature': action('rename'),
  'POST rename-part': action('rename'),
  'POST rename-instance': action('rename'),
  'POST update-dimension': action('edit dimension'),
  'POST update-dimension-expression': action('edit dimension'),
  'POST set-part-material': action('set material'),
  'POST set-part-appearance': action('set appearance'),
  'POST set-param': action('change parameter'),
  'POST params/value': action('change parameter'),
  'POST global-params/set': action('change parameter'),
  'POST params/add': action('add parameter'),
  'POST properties/add': action('add property'),
  'POST configurations/add': action('add configuration'),
  'POST configurations/table': action('edit configurations'),
  'POST configurations/select': action('switch configuration'),
  'POST timeline-breakpoint': action('go back in history'),
  'POST rollback': action('go back in history'),
  'POST editor/undo': action('undo'),
  'POST editor/redo': action('redo'),
  'POST files/create': action('create file'),
  'POST files/write': action('save code'),
  'POST import-file': action('import file'),
  'POST measure': action('measure'),
  'POST interfere': action('check interference'),
  'POST set-unit': action('change unit'),
  'POST project/unit': action('change unit'),
  'POST packages/install': action('install package'),
  'POST print-view': action('print'),
  'GET hub/search': action('browse packages'),
  'GET share-files': action('share'),
};

/** What a request to a route of the engine does for the user, or null for the many that only serve the page. */
export function deedOfRequest(method: string, url: string, body: unknown): Deed | null {
  const route = url.replace(/^\/?api\//, '').replace(/\?.*$/, '');
  const read = Object.hasOwn(DEEDS, `${method} ${route}`) ? DEEDS[`${method} ${route}`] : null;
  if (read === null) {
    return null;
  }
  try {
    return read(() => (typeof body === 'string' ? JSON.parse(body) ?? {} : {}));
  } catch {
    return null;
  }
}
