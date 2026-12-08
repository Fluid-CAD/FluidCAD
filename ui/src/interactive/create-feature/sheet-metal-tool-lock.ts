import type { FeatureLauncher } from './feature-button';

/**
 * Turns off the tools a sheet metal part cannot take — Translate, Rotate
 * and Copy put a body elsewhere as it is, and the engine refuses that of a
 * part that states sheet metal rules — while such a part is the one new
 * statements land in. Each launcher says why in its tooltip, and Quick Find
 * with it.
 */
export class SheetMetalToolLock {
  /** What a locked tool's tooltip says. */
  static readonly REASON = 'Not available in a sheet metal part: draw its first sketch where the part belongs, or place the part in an assembly';

  /**
   * @param launchers - The buttons and menu cells of the tools to lock.
   * @param inSheetMetalPart - Whether the part a new statement would land in states sheet metal rules.
   */
  constructor(
    private readonly launchers: readonly Pick<FeatureLauncher, 'setBlocked'>[],
    private readonly inSheetMetalPart: () => boolean,
  ) {}

  /** Lock or release the tools for the part at hand: after every render, and when the active part changes. */
  sync(): void {
    const reason = this.inSheetMetalPart() ? SheetMetalToolLock.REASON : null;
    for (const launcher of this.launchers) {
      launcher.setBlocked(reason);
    }
  }
}
