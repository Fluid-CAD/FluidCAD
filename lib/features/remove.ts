import { SceneObject } from "../common/scene-object.js";
import { sameObjects } from "../helpers/same-list.js";

export class Remove extends SceneObject {

  constructor(public objects: SceneObject[]) {
    super();
  }

  build() {
    for (const obj of this.objects) {
      obj.removeShapes(this, true);
    }
  }

  compareTo(other: Remove): boolean {
    if (!(other instanceof Remove)) {
      return false;
    }

    if (!sameObjects(this.objects, other.objects)) {
      return false;
    }

    return true;
  }

  override getDependencies(): SceneObject[] {
    return this.objects;
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const remappedObjects = this.objects.map(obj => remap.get(obj) || obj);
    return new Remove(remappedObjects);
  }

  getType(): string {
    return 'remove';
  }

  serialize() {
    return {
    }
  }
}
