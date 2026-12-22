/**
 * The version of the custom-feature SDK this engine speaks: the surface a
 * package's feature and part modules are written against (`fluidcad/sdk`,
 * its metadata vocabulary, `fluidcad/sdk/kernel`, `fluidcad/sdk/occt`).
 *
 * A package records the SDK version it was packed against beside the
 * lowest engine it supports (`minEngine`), and an engine outside that range
 * refuses the package with a sentence naming both versions (packages K10) —
 * rather than failing later with a confusing "unknown field" from the
 * metadata validator.
 *
 * Bump it on a breaking SDK change only: a removed or renamed export, a
 * metadata field or call shape an older engine cannot read, a changed
 * meaning of a value. Adding an optional field an older engine may safely
 * reject is not breaking. It is an integer, not the engine's version, so
 * engine releases that leave the SDK alone never strand a package.
 */
export const SDK_VERSION = 1;

/**
 * The first FluidCAD version whose engine speaks {@link SDK_VERSION}: the
 * lowest `minEngine` a package packed against this SDK may declare.
 * `fluidcad pack` refuses an older one, so a package's `minEngine` alone
 * says which FluidCAD it needs (hub-plan H11 decision 3: the SDK ships
 * with the engine, so "Requires FluidCAD X+" is the one message an
 * incompatible package needs).
 *
 * Set it to the new engine's version whenever `SDK_VERSION` is bumped. For
 * SDK 1 it is 0.0.45: the branch's engines reported 0.0.45 when the
 * `fluidcad/sdk` surface (the `Feature` base, `registerBuilder` metadata)
 * first appeared on 2026-10-03, before `SDK_VERSION` named it on
 * 2026-10-09, and every package packed since declares 0.0.45 or later.
 */
export const SDK_SINCE = '0.0.45';

/**
 * The minor revision of SDK {@link SDK_VERSION}: bumped when the SDK gains
 * something an older engine of the same SDK lacks — a new export, a new
 * option — without breaking what was there. A package and an engine of one
 * `SDK_VERSION` stay compatible whatever their minor revisions; a package
 * that uses an addition runs only on an engine that has it, so it declares
 * a `minEngine` no older than the FluidCAD that shipped the revision
 * ({@link SDK_MINOR_SINCE}).
 *
 * - 0: the SDK as {@link SDK_SINCE} shipped it.
 * - 1: `definePart` (a part made by running a feature, inserted with its
 *   values by id), named frames (`Feature.with(params, { frames })`,
 *   `this.setFrames()`, `feature.frame(name)`), and generated assemblies
 *   (`Generator`, `defineAssembly`: a sub-assembly made by code, inserted
 *   with its values by id).
 * - 2: providers and outputs (`defineProvider`, `defineOutput`,
 *   `ProviderArgsError`, `OutputRefusal` and their types): named questions
 *   the engine answers about a rendered scene, and the files it writes from
 *   their answers, which a package exports from the modules of its
 *   `providers/` folder and the engine loads whenever a project that can
 *   use the package is open.
 * - 3: what a provider reads of the model: `context.model` and the model a
 *   `fact` is told (`ProviderModel`, `ProviderPart`, `ProviderInstance`,
 *   `ProviderOccurrence`), a documented, read-only view of the rendered
 *   model: its kind and unit, its parts with their files, materials,
 *   properties and solids, and an assembly's instances, sub-assemblies and
 *   mates (`model.mates()`: `ProviderMate`, `ProviderMateSide`), and where
 *   the mates put the instances (`model.solution()`: `ProviderSolution`,
 *   `ProviderPose`, `ProviderMateState`);
 *   what the kernel measures them with: `ShapeOps.orientedBox`,
 *   `ShapeProps` (`volume`, `area`, `centroid`) and `Mesh.of`, in
 *   `fluidcad/sdk/kernel`; another provider's answer, `context.query(id,
 *   args)`; and the materials table, `context.materials`
 *   (`ProviderMaterial`, `ProviderMaterials`). Packing cannot tell from a
 *   module's exports that a provider reads these, so a package that does
 *   declares this revision's `minEngine` itself. And outputs that take
 *   the page's data: `OutputSpec.input` (`input: true`, which lets an
 *   output leave `from` out) and `OutputContext.input`, the plain JSON a
 *   request hands it (`outputs.open { id, input }`, `--input`); packing
 *   tells this one from the output's listing, and holds the package's
 *   `minEngine` to this revision. What else the SDK gains before the
 *   release that ships this revision joins it here.
 */
export const SDK_MINOR = 3;

/**
 * The first FluidCAD version whose engine speaks {@link SDK_MINOR}: the
 * lowest `minEngine` a package using what that revision added may declare.
 * Set it to the new engine's version whenever `SDK_MINOR` is bumped, and
 * give the revision its line in {@link SDK_REVISION_SINCE}.
 *
 * For SDK minor 3 it is 0.3.0. The provider model came after the 0.2.0
 * release, and the next release is 0.3.0, the first to give it: the
 * version is set ahead of that release, as 0.2.0 was for minor 2.
 */
export const SDK_MINOR_SINCE = '0.3.0';

/**
 * The first FluidCAD version of each minor revision of SDK
 * {@link SDK_VERSION}, by revision: the lowest `minEngine` a package that
 * uses what that revision added may declare. `fluidcad pack` tells which
 * revision a package's code needs from what it exports (a generated
 * definition, `definePart` or `defineAssembly`, needs 1; a provider or an
 * output needs 2; an output that takes input needs 3) and refuses a
 * `minEngine` below that revision's line.
 *
 * Add the new revision's line whenever {@link SDK_MINOR} is bumped. A line
 * already here never changes: a package that uses only what an older
 * revision added is never asked for a newer engine than that revision's.
 */
export const SDK_REVISION_SINCE: Readonly<Record<number, string>> = Object.freeze({
  0: SDK_SINCE,
  1: '0.0.49',
  2: '0.2.0',
  3: SDK_MINOR_SINCE,
});

/**
 * The version of what a package's workspace may rely on: the frame protocol a
 * workspace's page speaks with the app (the methods it may call, the events it
 * is told, what `init` carries; `ui/src/workspace/frame-bridge.ts`) and
 * the manifest keys that declare workspaces and commands. `fluidcad pack`
 * writes it into the manifest of a package with workspaces (`workspaceApi`), and
 * an engine whose version is lower refuses that package's workspaces, saying
 * a newer FluidCAD is needed, and loads the rest of it: a package's
 * features and parts do not depend on its workspaces.
 *
 * Bump it when a workspace written for the old version could fail on the new
 * one: a removed or renamed method or event, a field that changed meaning.
 * An added method, event or field is not a bump: a page that does not use
 * it never sees it, and one that does finds it missing on an older engine
 * and is told so (`unknown-method`).
 *
 * The page keeps the same number as `FRAME_API_VERSION`, and the frame's
 * client (`server/src/html-view/workspace-client.js`) says it in its `hello`;
 * `server/tests/workspace-api-version.test.ts` fails when the three differ.
 */
export const WORKSPACE_API_VERSION = 1;

/**
 * The first FluidCAD version that reads a package's workspaces: the lowest
 * `minEngine` a package with workspaces may declare, since an older engine
 * shows none of them and cannot say why. `fluidcad pack` refuses an older
 * one, so a package's `minEngine` alone says which FluidCAD it needs.
 *
 * Set it to the version of the release that first ships workspaces when that
 * release is cut, as {@link SDK_MINOR_SINCE} was set. It stays as it is
 * when {@link WORKSPACE_API_VERSION} is bumped: from this version on, an
 * engine reads `workspaceApi` and refuses only the workspaces of a package whose
 * workspace API it lacks, so raising this floor with each bump would turn
 * that into a refusal of the whole package on every older engine.
 */
export const WORKSPACE_API_SINCE = '0.2.0';

/**
 * What a package block may declare for its workspaces that came after them,
 * by the first FluidCAD version that reads it: the `files` permission, a
 * workspace that follows the project (`"follows": "project"`) and a title
 * bar button that starts hidden (`"hidden": true`). An older engine grants
 * no such permission and reads neither key, so the package installs there
 * and its workspace fails without saying why. `fluidcad pack` refuses a
 * `minEngine` below the line of anything the block declares.
 *
 * Add a line for each permission or key a later version adds; a line
 * already here never changes. A method or an event the page uses is in no
 * line: packing cannot tell what a page calls, and an older engine answers
 * it with `unknown-method`.
 */
export const WORKSPACE_DECLARATION_SINCE: Readonly<Record<'files' | 'followsProject' | 'hiddenButton', string>> = Object.freeze({
  files: '0.3.0',
  followsProject: '0.3.0',
  hiddenButton: '0.3.0',
});
