import type { SourceLocation } from "../common/scene-object.js";
import { SceneObject } from "../common/scene-object.js";
import type { Scene } from "../rendering/scene.js";
import { getActiveUnit } from "../units/registry.js";
import { Connector } from "./connector.js";
import { isConnectorInput } from "./connector-frame.js";
import type { Part } from "./part.js";

/** What a declared connector's source callback is handed: the variant being built. */
export type DefinitionConnectorSource = (part: Part) => unknown;

type DeclaredTransform =
  | { kind: "rotate"; axis: "x" | "y" | "z"; angle: number }
  | { kind: "offset"; x: number; y: number; z: number };

/**
 * A connector an assembly declares on a part definition it cannot edit — a
 * package's part, a generated part:
 *
 *     connector(bearing, 'seat', () => select(face().cylinder()).center());
 *
 * The declaration is the assembly's; the connector it makes is the part's.
 * Each variant of the definition the assembly builds runs the source
 * callback at the end of its own body — inside the part, in the part's unit
 * — and registers the connector there, so every instance carries it as
 * `instance.connectors.<name>` exactly like one the part declared itself.
 *
 * `.rotate()`, `.offset()` and `.implicit()` are recorded here and applied
 * to each variant's connector as it is made.
 */
export class DefinitionConnector {
  private readonly transforms: DeclaredTransform[] = [];
  private madeForMate = false;

  constructor(
    public readonly connectorName: string,
    private readonly source: DefinitionConnectorSource,
    private readonly sourceLocation: SourceLocation | null,
  ) {}

  rotate(axis: "x" | "y" | "z", angle: number): this {
    this.transforms.push({ kind: "rotate", axis, angle });
    return this;
  }

  offset(x: number, y: number = 0, z: number = 0): this {
    this.transforms.push({ kind: "offset", x, y, z });
    return this;
  }

  /** Mark the connector as made for a mate — see `Connector.implicit()`. */
  implicit(): this {
    this.madeForMate = true;
    return this;
  }

  /**
   * Make this connector on `part`, the variant whose body just ran and is
   * still the scene's active container. A source that is not connector
   * geometry and a name the part already uses throw, naming the statement.
   */
  attach(scene: Scene, part: Part): Connector {
    if (part.getDeclaredConnectors().some(c => c.connectorName === this.connectorName)) {
      throw new Error(
        `connector(): the part "${part.partName}" already has a connector named "${this.connectorName}" — `
        + `pick another name for the one this assembly adds.`,
      );
    }
    const source = this.source(part);
    if (!isConnectorInput(source)) {
      throw new Error(
        `connector(): the callback of "${this.connectorName}" must return what the connector stands on — `
        + `a face/edge/vertex selection (select(face()…).center()), or one of the part's exposures (part.features.<name>).`,
      );
    }
    for (const dependency of source.getDependencies()) {
      this.register(scene, dependency);
    }
    this.register(scene, source);

    const connector = new Connector(this.connectorName, source, {});
    for (const transform of this.transforms) {
      if (transform.kind === "rotate") {
        connector.rotate(transform.axis, transform.angle);
      } else {
        connector.offset(transform.x, transform.y, transform.z);
      }
    }
    if (this.madeForMate) {
      connector.implicit();
    }
    this.register(scene, connector);
    return connector;
  }

  /**
   * Add `object` to the scene as the statement's own: located at the
   * declaration, in the part's unit — what `registerBuilder` stamps on an
   * object a part body makes. An object already stamped keeps its own.
   */
  private register(scene: Scene, object: SceneObject): void {
    if (this.sourceLocation && !object.getSourceLocation()) {
      object.setSourceLocation(this.sourceLocation);
    }
    if (!object.hasUnit()) {
      object.setUnit(getActiveUnit());
    }
    scene.addSceneObject(object);
  }
}
