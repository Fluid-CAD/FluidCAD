// Project materials (the Manage materials… dialog): the `materials` map of
// `fluidcad.json`, written whole.

export type DensityUnit = 'g/cm³' | 'kg/m³' | 'g/mm³' | 'lbs/in³';

export const DENSITY_UNITS: readonly DensityUnit[] = ['g/cm³', 'kg/m³', 'g/mm³', 'lbs/in³'];

/** One custom material — a `fluidcad.json` entry or a Settings → Materials one; `densityUnit` defaults to g/cm³. */
export type ProjectMaterial = {
  name: string;
  density: number;
  densityUnit?: DensityUnit;
};

/** A `materials` map, keyed by the id `part(...).material(id)` refers to. */
export type ProjectMaterials = Record<string, ProjectMaterial>;
