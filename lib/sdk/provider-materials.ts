import { DEFAULT_DENSITY_UNIT, isDensityUnit, type DensityUnit, type MaterialSource } from "../common/materials.js";

/**
 * One material as a provider reads it (`context.materials[id]`): its name,
 * its density in the unit it declares, and where it comes from: FluidCAD's
 * built-ins, the project's `fluidcad.json`, or the user's own list in
 * Settings, which a part's `.material(id)` does not resolve against until
 * the material is picked into the project.
 */
export type ProviderMaterial = Readonly<{
  name: string;
  density: number;
  densityUnit: DensityUnit;
  source: MaterialSource;
}>;

/** The materials table a provider reads (`context.materials`), by id: empty when FluidCAD told none. */
export type ProviderMaterials = Readonly<Record<string, ProviderMaterial>>;

/** One entry of the merged list the host tells: what `GET /api/materials` answers. */
type ToldMaterial = { id?: unknown; name?: unknown; density?: unknown; densityUnit?: unknown; source?: unknown };

/**
 * The materials table providers read, made from the list the host tells
 * (`SceneManager.setProviderMaterials`), and the text an answer is kept
 * under for it, so an answer asked under one table is not given under
 * another.
 */
export class ProviderMaterialTables {

  /** The table of a query no host told materials: a unit test, a model built with no project. */
  static readonly EMPTY: ProviderMaterials = Object.freeze(Object.create(null) as Record<string, ProviderMaterial>);

  /** The text each table is kept under, worked out once per table. */
  private static readonly keys = new WeakMap<ProviderMaterials, string>();

  /** Where a material may come from; any other source reads as the project's. */
  private static readonly SOURCES: readonly MaterialSource[] = ['builtin', 'project', 'global'];

  /**
   * The table of the merged list `GET /api/materials` answers, frozen, by
   * id. An entry with no id, no name or no density above zero is left out;
   * a density unit FluidCAD does not know reads as g/cm³, as
   * `fluidcad.json` defaults it. The first entry of an id wins, as the
   * list's merge already put the one that resolves first.
   */
  static of(list: unknown): ProviderMaterials {
    if (!Array.isArray(list) || list.length === 0) {
      return ProviderMaterialTables.EMPTY;
    }
    const table = Object.create(null) as Record<string, ProviderMaterial>;
    for (const entry of list as ToldMaterial[]) {
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const { id, name, density, densityUnit, source } = entry;
      if (typeof id !== 'string' || id === '' || id in table) {
        continue;
      }
      if (typeof name !== 'string' || typeof density !== 'number' || !Number.isFinite(density) || density <= 0) {
        continue;
      }
      table[id] = Object.freeze({
        name,
        density,
        densityUnit: isDensityUnit(densityUnit) ? densityUnit : DEFAULT_DENSITY_UNIT,
        source: ProviderMaterialTables.SOURCES.includes(source as MaterialSource) ? source as MaterialSource : 'project',
      });
    }
    return Object.freeze(table);
  }

  /**
   * The text answers asked under `table` are kept under: empty for the
   * empty table, else a hash of its entries in id order, so two tables
   * with the same entries share their answers and an edited material
   * asks again.
   */
  static keyOf(table: ProviderMaterials): string {
    const known = ProviderMaterialTables.keys.get(table);
    if (known !== undefined) {
      return known;
    }
    const ids = Object.keys(table).sort();
    const key = ids.length === 0
      ? ''
      : ProviderMaterialTables.hash(JSON.stringify(ids.map((id) => {
        const { name, density, densityUnit, source } = table[id];
        return [id, name, density, densityUnit, source];
      })));
    ProviderMaterialTables.keys.set(table, key);
    return key;
  }

  /** A 53-bit hash of `text` (cyrb53), in base 36: short, and two tables meet on one only by chance. */
  private static hash(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 2654435761);
      h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
}
