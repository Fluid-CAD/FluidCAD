import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Matrix4 } from "../math/matrix4.js";
import { Plane } from "../math/plane.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { PlaneObjectBase } from "./plane-renderable-base.js";
import { fuseWithSceneObjects, cutWithSceneObjects } from "../helpers/scene-helpers.js";
import type { TopoDS_Face } from "ocjs-fluidcad";
import type { CarriedColor } from "../oc/color-transfer.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Face } from "../common/face.js";
import { ShapeHistoryTracker, type ShapeHistory } from "../common/shape-history-tracker.js";
import { requireShapes } from "../common/operand-check.js";
import { transformTargets } from "../helpers/transform-targets.js";
import { BuildError } from "../common/build-error.js";
import type { Solid } from "../common/solid.js";
import { SheetMetalPart } from "./sheet-metal/sheet-metal-part.js";
import { SheetModel } from "./sheet-metal/sheet-model.js";
import { SheetRecords, type KeptSheetRecord } from "./sheet-metal/sheet-record.js";

export class MirrorShape extends SceneObject {
  private _excludedObjects: SceneObject[] = [];

  constructor(
    public plane: PlaneObjectBase,
    public targetObjects: SceneObject[] | null = null
    ) {
    super();
  }

  exclude(...objects: SceneObject[]): this {
    this._excludedObjects.push(...objects);
    return this;
  }

  override validate() {
    if (!this.targetObjects || this.targetObjects.length === 0) {
      return;
    }
    for (let i = 0; i < this.targetObjects.length; i++) {
      requireShapes(this.targetObjects[i], `target ${i + 1}`, "mirror");
    }
  }

  build(context: BuildSceneObjectContext) {
    let objects: SceneObject[];
    let plane: Plane;

    const allSceneObjects = context.getSceneObjects();
    const lastObj = context.getLastObject();

    if (this.parentId) {
      objects = this.getParent().getPreviousSiblings(this);
    }
    else {
      objects = allSceneObjects;
    }

    const named = this.targetObjects && this.targetObjects.length > 0
      ? objects.filter(obj => this.targetObjects.includes(obj))
      : null;
    const exclude = (list: SceneObject[]) => list.filter(obj => !this._excludedObjects.includes(obj));
    // Without targets a mirror reflects the last statement's bodies, not the whole scope.
    const scope = lastObj ? [lastObj] : objects;

    if (this.plane) {
      this.plane.removeShapes(this)
    }

    plane = this.plane.getPlane();
    const matrix = Matrix4.mirrorPlane(plane.normal, plane.origin);

    const transformedShapes: Shape[] = [];
    const mirroredColors: CarriedColor[] = [];
    // A surface or a curve has no material to join: its image is a body of
    // its own whatever the operation mode.
    const standalone: Shape[] = [];
    const standaloneColors: CarriedColor[] = [];

    // A named target's body is read wherever the features since left it;
    // the mirror never takes it, so no holder to update.
    const held = transformTargets("mirror", named && exclude(named), exclude(scope), allSceneObjects);
    this.requireNewBodyInSheetMetal(held, allSceneObjects);
    const sheetRecords: KeptSheetRecord[] = [];
    for (const { holder, shape } of held) {
      const colors = holder.getFaceColors(shape);
      try {
        const sheet = this.sheetModelToCarry(shape, allSceneObjects);
        const faces = sheet ? sheet.solid.getFaces() : [];
        const { shape: transformed, colors: carried, images } = ShapeOps.transformColored({ shape, colors }, matrix, faces);
        transformed.setMeshSource(shape, matrix);
        if (sheet) {
          // The transform itself says where each face went: the image's
          // record names those, side for side.
          const imageOf = new Map(faces.map((face, at) => [face, images[at]]));
          sheetRecords.push(sheet.imageRecord(face => imageOf.get(face) ?? null));
          if (sheet.foreign.length > 0) {
            SheetRecords.noteUnrecordedMaterial(this, transformed);
          }
        }
        if (shape.isSolid()) {
          transformedShapes.push(transformed);
          mirroredColors.push(...carried);
        } else {
          standalone.push(transformed);
          standaloneColors.push(...carried);
        }
      } finally {
        colors.delete();
      }
    }
    if (sheetRecords.length > 0) {
      SheetRecords.keep(this, {
        rules: sheetRecords[0].rules,
        walls: sheetRecords.flatMap(record => record.walls),
        bends: sheetRecords.flatMap(record => record.bends),
        rim: sheetRecords.flatMap(record => record.rim),
      });
    }

    this.addShapes(standalone);
    this.recordCarriedColors(standaloneColors);

    if (transformedShapes.length === 0) {
      return;
    }

    const stock = this.resolveFusionStock(allSceneObjects);

    if (this._operationMode === 'new') {
      // Only a kept image is a body of this statement's; as a boolean tool
      // its colours are the stock's business (the fuse/cut colour rules).
      this.addShapes(transformedShapes);
      this.recordCarriedColors(mirroredColors);
    } else if (this._operationMode === 'remove') {
      cutWithSceneObjects(stock, transformedShapes, plane, 0, this, {
        recordHistoryFor: this,
      });
    } else {
      // Recording the fuse for this statement carries the stock's colours
      // onto the result, as an extrude's fuse does: a painted body the
      // images join keeps its paint.
      const fusionResult = fuseWithSceneObjects(stock, transformedShapes, { recordHistoryFor: this });

      for (const modifiedShape of fusionResult.modifiedShapes) {
        if (modifiedShape.object) {
          modifiedShape.object.removeShape(modifiedShape.shape, this, modifiedShape.successors)
        }
      }

      for (const shape of fusionResult.newShapes) {
        this.addShape(shape);
      }
      this.recordCarriedColors(MirrorShape.throughFuse(mirroredColors, fusionResult.newShapes, fusionResult.toolHistory));
    }
  }

  /**
   * In a sheet metal part a mirrored solid is kept as a body of its own:
   * the image is then a sheet metal body with the record of the one it
   * mirrors. Joined to the part, the image's material would be material no
   * sheet metal tool recorded. Surfaces and curves join nothing and pass.
   */
  private requireNewBodyInSheetMetal(held: readonly { holder: SceneObject; shape: Shape }[], sceneObjects: readonly SceneObject[]): void {
    if (this._operationMode !== 'add') {
      return;
    }
    if (!held.some(({ holder, shape }) => shape.isSolid() && SheetMetalPart.holds(holder, sceneObjects))) {
      return;
    }
    throw new BuildError(
      "mirror: a sheet metal part can only be mirrored as a new body.",
      "Add `.new()` to keep the image as a body of its own, or mirror the part's sheet metal features with `repeat('mirror', …)`.",
    );
  }

  /**
   * The sheet model the image of `shape` takes over: that of a solid sheet
   * metal tools built, when the image is kept as a body of its own. Any
   * other body has none, and its image is an ordinary body.
   */
  private sheetModelToCarry(shape: Shape, sceneObjects: SceneObject[]): SheetModel | null {
    if (this._operationMode !== 'new' || !shape.isSolid()) {
      return null;
    }
    const model = SheetModel.of(shape as Solid, sceneObjects);
    return SheetModel.isFailure(model) ? null : model;
  }

  /**
   * The images' own colours as the fused result holds them: an image is
   * the mirror of a painted body and is painted as it is, so each of its
   * coloured faces follows the fuse — onto what the fuse made of it, or
   * itself where the fuse left it whole — and lands on the result holding
   * that. Recorded after the stock's colours, an image's own colour wins
   * over one that bled onto it from a neighbour. A face the fuse swallowed
   * has no image and carries nothing; the wrappers no record keeps are
   * freed.
   */
  private static throughFuse(colors: CarriedColor[], results: Shape[], toolHistory: ShapeHistory | undefined): CarriedColor[] {
    const carried: CarriedColor[] = [];
    const kept = new Set<Face>();
    for (const { face, color, setBy } of colors) {
      const images = toolHistory ? ShapeHistoryTracker.remapFaces([face], toolHistory) : [face];
      for (const image of images) {
        const holder = results.find(result => result.isBody() && (result as BodyShape).hasFace(image.getShape() as TopoDS_Face));
        if (holder) {
          carried.push({ shape: holder, face: image, color, setBy });
          kept.add(image);
        }
      }
    }
    for (const { face } of colors) {
      if (!kept.has(face)) {
        face.dispose();
      }
    }
    return carried;
  }

  compareTo(other: MirrorShape): boolean {
    if (!(other instanceof MirrorShape)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!this.plane.compareTo(other.plane)) {
      return false;
    }

    const thisTargetObjects = this.targetObjects || [];
    const otherTargetObjects = other.targetObjects || [];

    if (thisTargetObjects.length !== otherTargetObjects.length) {
      return false;
    }

    for (let i = 0; i < thisTargetObjects.length; i++) {
      if (!thisTargetObjects[i].compareTo(otherTargetObjects[i])) {
        return false;
      }
    }

    if (this._excludedObjects.length !== other._excludedObjects.length) {
      return false;
    }

    for (let i = 0; i < this._excludedObjects.length; i++) {
      if (!this._excludedObjects[i].compareTo(other._excludedObjects[i])) {
        return false;
      }
    }

    return true;
  }

  getType(): string {
    return "mirror";
  }

  getUniqueType(): string {
    return 'mirror-shape'
  }

  serialize() {
    return {
      // plane: this.plane,
    }
  }
}
