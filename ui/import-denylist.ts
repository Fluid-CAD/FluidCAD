import path from 'path';
import type { Plugin } from 'vite';

const UI_ROOT = path.resolve(import.meta.dirname);

export type DeniedModule = { pattern: RegExp; what: string };

/**
 * Modules a page must never bundle. A build that pulls one in fails, naming
 * the import chain, rather than quietly growing by it.
 */
export function importDenylist(page: string, denylist: readonly DeniedModule[]): Plugin {
  return {
    name: 'fluidcad-import-denylist',
    apply: 'build',
    buildEnd(error) {
      if (error) {
        return;
      }
      for (const id of this.getModuleIds()) {
        const denied = denylist.find((entry) => entry.pattern.test(id));
        if (!denied) {
          continue;
        }
        // Walk back to the entry through first importers, for a message that
        // says which import to cut.
        const chain = [id];
        for (let current = id; chain.length < 20; ) {
          const importer = this.getModuleInfo(current)?.importers[0];
          if (!importer || chain.includes(importer)) {
            break;
          }
          chain.push(importer);
          current = importer;
        }
        const shown = chain.map((entry) => path.relative(UI_ROOT, entry.split('?')[0]));
        this.error(`${page} must not bundle ${denied.what}. Import chain: ${shown.join(' ← ')}`);
      }
    },
  };
}
