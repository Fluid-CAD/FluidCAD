import path from 'path';
import { serverPlatform } from './platform/index.ts';

/**
 * The per-user FluidCAD directory, the home directory's `~/.fluidcad`, or
 * `$FLUIDCAD_HOME` when that is set (CI, and the desktop shell's E2E
 * isolation). The launcher keeps its engines and app state there and has
 * its own copy of this rule (`launcher/src/paths.ts`); the launcher and the
 * server deliberately never import each other.
 *
 * `global-registry.ts` does not use this: `instances.json` stays in the
 * home directory's `~/.fluidcad` whatever `FLUIDCAD_HOME` says, so every
 * MCP process finds every running engine.
 */
export class FluidcadHome {
  static readonly DIR_NAME = '.fluidcad';

  /**
   * `$FLUIDCAD_HOME`, resolved, or the home directory's `~/.fluidcad`; null
   * where there is neither, as in a browser. Code a browser shares asks this
   * and does without what it would keep there.
   */
  static find(): string | null {
    const override = serverPlatform.env('FLUIDCAD_HOME');
    if (override) {
      return path.resolve(override);
    }
    const home = serverPlatform.homeDirectory();
    return home === null ? null : path.join(home, FluidcadHome.DIR_NAME);
  }

  /** The folder the packages' data of the user is in, {@link find} but where the host has one just for that; null where there is none. */
  static forPackageData(): string | null {
    return serverPlatform.userDataDirectory?.() ?? FluidcadHome.find();
  }

  /** {@link find}, for what only runs where there is one: throws when there is none. */
  static dir(): string {
    const found = FluidcadHome.find();
    if (found === null) {
      throw new Error('There is no home directory here, so no FluidCAD folder of yours.');
    }
    return found;
  }

  /** A path inside {@link dir}. */
  static file(...segments: string[]): string {
    return path.join(FluidcadHome.dir(), ...segments);
  }
}
