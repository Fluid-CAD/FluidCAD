import { SectionView } from "../features/section-view.js";
import { FlatPatterns } from "../features/sheet-metal/flat-pattern-service.js";
import { Providers } from "../sdk/provider-registry.js";
import type { ProviderQueryOptions } from "../sdk/provider-registry.js";
import { AssemblyScene } from "./assembly-scene.js";
import type { Scene } from "./scene.js";

/** The facts the engine tells of every scene itself, beside the ones providers add. */
export type CoreSceneFact = 'sheetMetal' | 'mates' | 'sectionView';

/**
 * Short yes-or-no statements about a rendered scene, told with every render
 * as the names of the ones that hold (`docs/workspace-panels-plan.md`, 2.5
 * and WP 4.1). A workspace waits on one (`WorkspaceSpec.when`), and its launcher
 * says why it is off while that one does not hold: the Flat Pattern cell
 * in a part with no sheet metal.
 *
 * - `sheetMetal`: a sheet metal part, one the flat patterns would unfold
 *   ({@link FlatPatterns.hasParts}).
 * - `mates`: an assembly with at least one mate.
 * - `sectionView`: a saved section view (`section()`), what the section
 *   menu lists, one that did not build included.
 * - Each registered provider's whose fact holds, by the provider's id
 *   (`ProviderSpec.fact`).
 *
 * They are asked after every render, whether any workspace waits on them or
 * not, so each is read off what the render built and computes nothing of
 * its own: no unfolding, no solve. A fact that throws does not hold; it
 * never fails the render.
 */
export class SceneFacts {

  /** The order the core facts are told in, before the providers' (sorted by id). */
  static readonly CORE: readonly CoreSceneFact[] = ['sheetMetal', 'mates', 'sectionView'];

  /**
   * The names of the facts that hold of `scene`: the core ones in
   * {@link CORE}'s order, then the providers'. `options` are what the
   * providers' model is read with (`Providers.facts`): the project's root.
   */
  static of(scene: Scene, options: ProviderQueryOptions = {}): string[] {
    const holding: string[] = [];
    for (const fact of SceneFacts.CORE) {
      try {
        if (SceneFacts.holds(fact, scene)) {
          holding.push(fact);
        }
      } catch (error) {
        console.error(`The scene fact "${fact}" could not be told:`, error);
      }
    }
    for (const id of Providers.facts(scene, options)) {
      if (!holding.includes(id)) {
        holding.push(id);
      }
    }
    return holding;
  }

  /** Whether core fact `fact` holds of `scene`. */
  static holds(fact: CoreSceneFact, scene: Scene): boolean {
    switch (fact) {
      case 'sheetMetal':
        return FlatPatterns.hasParts(scene);
      case 'mates':
        return scene instanceof AssemblyScene && scene.getMates().length > 0;
      case 'sectionView':
        return scene.getAllSceneObjects().some(object => object instanceof SectionView);
    }
  }
}
