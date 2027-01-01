import { iconUrl } from './icon-url';
import { engineImages } from '../engine-transport/engine-images';
/**
 * Artwork for the 17 solved-sketch constraint kinds, keyed by the kind itself
 * (`SOLVED_CONSTRAINT_KINDS`) rather than by the `constraint-<kind>` unique
 * type, so the constraint toolbar — whose button ids ARE the kinds — and the
 * timeline read one set of names. Most map straight through; the exceptions:
 * `collinear` borrows the artwork's own one-l spelling, and radius/diameter/
 * offsetFrom borrow the distance dimension until they have art of their own.
 */
export const CONSTRAINT_KIND_ICONS: Record<string, string> = {
  'angle': 'constraint-angle',
  'coincident': 'constraint-coincident',
  'collinear': 'constraint-colinear',
  'concentric': 'constraint-concentric',
  'diameter': 'constraint-distance',
  'distance': 'constraint-distance',
  'equal': 'constraint-equal',
  'fix': 'constraint-fix',
  'horizontal': 'constraint-horizontal',
  'midpoint': 'constraint-midpoint',
  'offsetFrom': 'constraint-distance',
  'parallel': 'constraint-parallel',
  'perpendicular': 'constraint-perpendicular',
  'radius': 'constraint-distance',
  'symmetric': 'constraint-symmetric',
  'tangent': 'constraint-tangent',
  'vertical': 'constraint-vertical',
};

/** Undoing a constraint: the toolbar's delete button and nothing else. */
export const CONSTRAINT_REMOVE_ICON = 'constraint-remove';

export const UNIQUE_TYPE_ICONS: Record<string, string> = {
  'aline': 'aline',
  'axis-from-edge': 'axis',
  'connector': 'mate-connector',
  ...Object.fromEntries(
    Object.entries(CONSTRAINT_KIND_ICONS).map(([kind, icon]) => [`constraint-${kind}`, icon]),
  ),
  'axis-middle': 'axis',
  'copy-circular-2d': 'copy-circular2d',
  'copy-linear-2d': 'copy-linear2d',
  'copy-pattern': 'copy-linear',
  'cut': 'cut',
  'cut-symmetric': 'cut',
  'drawing-angle': 'dimension-angle',
  'drawing-diameter': 'dimension-diameter',
  'drawing-radius': 'dimension-radius',
  'exposed': 'select',
  'extrude-by-distance': 'extrude',
  'extrude-by-two-distance': 'extrude',
  'extrude-symmetric': 'extrude',
  'extrude-to-face': 'extrude',
  'hline': 'hline',
  'lazy-select': 'select',
  'line-two-points': 'line',
  'mirror-feature': 'mirror',
  'mirror-shape': 'mirror',
  'mirror-shape-2d': 'mirror2d',
  'one-object-tline': 'tline',
  'plane-from-face': 'plane',
  'repeat-circular': 'repeat-circular',
  'repeat-linear': 'repeat-linear',
  'repeat-matrix': 'repeat-linear',
  'rotate-shape': 'rotate',
  'slot-from-edge': 'slot',
  'solved-earc': 'earc',
  'split-solid': 'split',
  'tarc-radius-to-point': 'tarc',
  'tarc-to-point': 'tarc',
  'tarc-to-point-tangent': 'tarc',
  'tarc-with-tangent': 'tarc',
  'tline': 'tline',
  'two-objects-tarc': 'tarc',
  'two-objects-tcircle': 'arc',
  'two-objects-tline': 'tline',
  'vline': 'vline',
};

export function resolveIconName(uniqueType: string | undefined, type: string | undefined): string {
  if (uniqueType && UNIQUE_TYPE_ICONS[uniqueType]) {
    return UNIQUE_TYPE_ICONS[uniqueType];
  }
  return type || 'solid';
}

/**
 * Where an object's icon comes from. The product's own types resolve to
 * their PNG ({@link resolveIconName}); a type whose artwork lives elsewhere
 * — a custom feature's, served from its module's directory — is registered
 * here by whoever knows it (the feature catalog), keyed by the type the
 * object's row carries.
 */
export class ObjectIcons {
  private static readonly byType = new Map<string, string>();

  /** Serve `src` as the icon of every object of `type`. */
  static register(type: string, src: string): void {
    ObjectIcons.byType.set(type, src);
  }

  static unregister(type: string): void {
    ObjectIcons.byType.delete(type);
  }

  /** The icon URL of an object of this unique type and type. */
  static srcFor(uniqueType: string | undefined, type: string | undefined): string {
    const registered = type ? ObjectIcons.byType.get(type) : undefined;
    return registered ?? iconUrl(resolveIconName(uniqueType, type));
  }
}

/**
 * Generic icon shown when a feature or shape has no PNG of its own (e.g. a newly
 * added feature/shape type that predates its artwork). `solid` is a neutral grey
 * cube and is already the catch-all returned by resolveIconName.
 */
export const DEFAULT_ICON_SRC = iconUrl('solid');

/**
 * Inline `onerror` attribute for icon `<img>` tags built via innerHTML. When the
 * resolved PNG is missing (404), swap in the default icon and detach the handler
 * so a missing default can't trigger an infinite loop.
 */
export const ICON_IMG_FALLBACK = `onerror="this.onerror=null;this.src='${DEFAULT_ICON_SRC}'"`;

/**
 * An icon `<img>` built in code: a picture a package gives (a workspace's, a
 * command's), set only as the image's source and never as markup. A
 * picture that does not load shows the default icon instead, once.
 */
export function iconImage(src: string, className: string): HTMLImageElement {
  const img = document.createElement('img');
  img.src = engineImages.srcOf(src);
  img.alt = '';
  img.draggable = false;
  img.className = className;
  img.addEventListener('error', () => {
    img.src = DEFAULT_ICON_SRC;
  }, { once: true });
  return img;
}
