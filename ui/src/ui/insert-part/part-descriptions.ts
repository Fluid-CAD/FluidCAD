import { scanPartCatalogFile, type CatalogAssembly, type CatalogParamDef, type CatalogPart } from '../../api';
import { PartThumbnailRenderer } from './part-thumbnails';
import type { PartDescription, PartParameter, PartPick } from '../../workspace/workspace-picks';

/** A description's picture, in pixels a side: larger than a grid tile's, for a workspace that shows it bigger. */
const THUMBNAIL_SIZE = 256;

/**
 * What a workspace is told of a part or an assembly the user picked for it
 * (`parts.describe`, WP 5.10): the definition's parameters at their
 * defaults, its configuration rows, and a picture of it at its defaults.
 *
 * Read from the part catalog's scan of the file (`POST
 * /api/part-catalog/scan`), the one the picker listed it from: the server
 * answers it from its scan cache while the file is unchanged, so a
 * description costs a round trip, not a build. The picture is drawn as the
 * picker's tiles are ({@link PartThumbnailRenderer}), with a renderer made
 * for the one picture and freed after it.
 */
export class PartDescriptions {
  /** The description of `pick`; rejects with a sentence the workspace is told. */
  static async describe(pick: PartPick, signal?: AbortSignal): Promise<PartDescription> {
    const result = await scanPartCatalogFile(pick.absPath, signal);
    if (result === null) {
      throw new Error(`FluidCAD could not read ${pick.path} now.`);
    }
    const entry: CatalogPart | CatalogAssembly | undefined = pick.kind === 'assembly'
      ? (result.assemblies ?? []).find(sub => sub.exportName === pick.exportName)
      : result.parts.find(part => part.exportName === pick.exportName);
    if (!entry) {
      const failed = result.errors.find(error => error.exportName === pick.exportName);
      throw new Error(failed
        ? `${pick.path} · ${pick.exportName} does not build: ${failed.message}`
        : `${pick.path} no longer exports the ${pick.kind} ${pick.exportName}.`);
    }
    return {
      unit: result.unit ?? null,
      parameters: (entry.params ?? []).map(def => PartDescriptions.parameterOf(def)),
      configurations: (entry.configurations ?? []).map(row => ({ name: row.name, values: { ...row.values } })),
      thumbnail: entry.definitionKind === 'generated' ? null : PartDescriptions.picture(entry),
    };
  }

  /** A parameter as a workspace is told it: its name, its default, how it is edited, and the limits it declares. */
  static parameterOf(def: CatalogParamDef): PartParameter {
    return {
      name: def.label,
      value: def.defaultValue,
      type: def.controlType,
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
      ...(def.step !== undefined ? { step: def.step } : {}),
      ...(def.options !== undefined ? { options: def.options.map(option => ({ label: option.label, value: option.value })) } : {}),
      ...(def.description !== undefined ? { description: def.description } : {}),
      ...(def.group !== undefined ? { group: def.group } : {}),
    };
  }

  /** The PNG of a scanned part or assembly at its defaults; null when it draws nothing. */
  private static picture(entry: CatalogPart | CatalogAssembly): string | null {
    const renderer = new PartThumbnailRenderer({ size: THUMBNAIL_SIZE });
    try {
      return entry.kind === 'assembly'
        ? renderer.renderAssembly(entry.objects, entry.instances, entry.mates, entry.connectors ?? [])
        : renderer.render(entry.objects, entry.rootId);
    } catch {
      return null;
    } finally {
      renderer.dispose();
    }
  }
}
