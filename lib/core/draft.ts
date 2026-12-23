import { Draft, type DraftValues } from "../features/draft.js";
import { SceneObject } from "../common/scene-object.js";
import { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { AxisObjectBase } from "../features/axis-renderable-base.js";
import { ConnectorAxis } from "../features/connector-axis.js";
import { resolveAxis, resolvePlane } from "../helpers/resolve.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { ISceneObject, IDraft } from "./interfaces.js";
import { type NumberParam } from "./param.js";
import type { PlaneLike } from "../math/plane.js";
import type { AxisLike } from "../math/axis.js";
import { FeatureCall } from "../sdk/call-shape.js";
import { FeatureMetas, type FeatureMeta } from "../sdk/meta.js";

/**
 * What a draft tilts its faces about. Both are optional, and what is left
 * out is worked out from the drafted faces of each solid.
 */
export type DraftOptions = {
  /**
   * The neutral plane: the draft hinges on it, so each drafted face keeps
   * the line it crosses the plane on. A `plane()` statement, an origin
   * plane (`'xy'`), or a planar face selection (`e.endFaces()`). Its normal
   * — a face's outward normal — is the pull direction unless `pull` names
   * another.
   */
  neutral?: PlaneLike | ISceneObject;
  /**
   * The pull direction, when it is not the neutral plane's normal: an
   * `axis()` statement, a world axis (`'z'`), or a straight edge selection.
   */
  pull?: AxisLike | ISceneObject;
};

interface DraftFunction {
  /**
   * Applies a draft angle to the last selected faces.
   *
   * Each face is tilted by the angle about a neutral plane, flaring outward
   * along the pull direction for a positive angle and inward for a negative
   * one.
   *
   * The pull direction is read off the drafted faces of each solid — a
   * cylindrical face's axis, else the direction two planar faces share,
   * pointing along its dominant positive world axis, else +Z (one planar
   * face lying nearer to horizontal than to vertical is pulled along +Y) —
   * and the neutral plane is perpendicular to it at the lowest reach of
   * those faces, so a rib standing on a plate hinges at its own root. Pass
   * `{ neutral }` or `{ pull }` to name them instead.
   *
   * A draft the kernel cannot build — the angle too large for the wall, or
   * faces that are not parallel to the pull direction — is a build error on
   * the draft, and leaves the solid as it was.
   * @param angle - The draft angle in degrees
   */
  (angle: NumberParam): IDraft;
  /**
   * Applies a draft angle to the given face selections (see the first form
   * for how the neutral plane and the pull direction are chosen).
   * @param angle - The draft angle in degrees
   * @param selections - The face selections to draft
   */
  (angle: NumberParam, ...selections: ISceneObject[]): IDraft;
  /**
   * Applies a draft angle about a named neutral plane, or along a named pull
   * direction. The draft hinges on the neutral plane — each drafted face
   * keeps the line it crosses that plane on — and pulls along its normal (a
   * face's outward normal), unless `pull` names another direction. With no
   * selections it drafts the last selected faces.
   * @param angle - The draft angle in degrees
   * @param options - `neutral` (a `plane()`, an origin plane such as `'xy'`, or a planar face selection: the plane the draft hinges on) and `pull` (an `axis()`, a world axis such as `'z'`, or a straight edge selection: the pull direction, when it is not the neutral plane's normal).
   * @param selections - The face selections to draft
   */
  (angle: NumberParam, options: DraftOptions, ...selections: ISceneObject[]): IDraft;
}

/** The angle a statement that writes none drafts by. */
const DEFAULT_ANGLE = 5;

/**
 * Draft, described the way a custom feature describes itself: the editor's
 * catalog finds it in `fluidcad/core` and gives it a toolbar button, a
 * dialog, a preview and timeline editing — with no Draft-specific code in
 * the editor.
 */
const DRAFT_FEATURE: FeatureMeta = {
  class: Draft,
  label: 'Draft',
  description: 'Tilts faces by an angle about a neutral plane — outward along the pull direction for a positive angle, inward for a negative one. Unless named, the neutral plane sits at the lowest edge of the drafted faces and the pull direction is the one they were extruded along.',
  group: 'modify',
  kind: 'modifier',
  params: {
    angle: { type: 'angle', label: 'Angle', default: DEFAULT_ANGLE },
    faces: { picker: 'face', label: 'Faces', multiple: true },
    neutral: {
      picker: 'plane',
      label: 'Neutral plane',
      optional: true,
      description: 'The plane the draft hinges on: a plane or a flat face. The draft pulls along its normal. Left empty, the lowest edge of the drafted faces.',
    },
    pull: {
      picker: 'axis',
      label: 'Pull direction',
      optional: true,
      description: "The direction the draft pulls along: an axis or a straight edge. Left empty, the neutral plane's normal — or, with no neutral plane, the direction the drafted faces were extruded along.",
    },
  },
  call: ['angle', { neutral: 'neutral', pull: 'pull' }, '...faces'],
  // The dialog previews from the start, with no Preview toggle.
  ghost: 'always',
};

/**
 * The call's object of options with each reference in the form the feature
 * reads: a planar face selection given as `neutral` becomes the plane on it
 * and an edge selection given as `pull` the axis along it, the way
 * `mirror()` and `revolve()` take theirs. Names and resolved planes or axes
 * are left to the metadata's own reading.
 */
function resolveOptions(options: Record<string, unknown>, context: SceneParserContext): Record<string, unknown> {
  const resolved = { ...options };
  const { neutral, pull } = options;
  if (neutral instanceof SceneObject && !(neutral instanceof PlaneObjectBase)) {
    resolved.neutral = resolvePlane(neutral, context);
  }
  if (pull instanceof SceneObject && !(pull instanceof AxisObjectBase) && !ConnectorAxis.connectorOf(pull)) {
    resolved.pull = resolveAxis(pull, context);
  }
  return resolved;
}

function build(context: SceneParserContext): DraftFunction {
  return function draft() {
    const args: unknown[] = Array.from(arguments);

    // `draft(e.sideFaces())` and `draft({ neutral }, …)` leave the angle
    // out: they draft by the default.
    if (args[0] instanceof SceneObject || FeatureCall.isPlainObject(args[0])) {
      args.unshift(undefined);
    }
    if (args.length === 0) {
      args.push(undefined);
    }

    // The object of options, when the call has one, sits right after the angle.
    if (FeatureCall.isPlainObject(args[1])) {
      args[1] = resolveOptions(args[1], context);
    }
    const first = FeatureCall.isPlainObject(args[1]) ? 2 : 1;

    // `draft(5)` drafts the last selection.
    if (args.length <= first) {
      const implicit = context.getLastSelection();
      if (implicit) {
        args.push(implicit);
      }
    }

    let feature: Draft;
    if (args.length <= first) {
      // Nothing to draft: the statement fails on its own row, and the rest
      // of the model still builds.
      const angle = typeof args[0] === 'number' ? args[0] : DEFAULT_ANGLE;
      feature = new Draft({ angle, faces: [] });
      feature.refuse('draft() has no faces to draft — pass them, as in draft(5, e.sideFaces()), or select them just before');
    } else {
      feature = new Draft(FeatureMetas.values(FeatureMetas.resolve(DRAFT_FEATURE, true), args) as DraftValues);
    }
    return feature.addTo(context);
  } as DraftFunction;
}

export default registerBuilder(build, { feature: DRAFT_FEATURE, builtIn: true });
