/**
 * What a panel was given by the part picker (`docs/workspace-panels-plan.md`,
 * WP 5.10): the shapes the page and a framed panel trade, and the store the
 * host keeps the picks in.
 *
 * A pick is the panel's grant, as a file chosen in a browser's file dialog
 * is a page's: a panel holds no permission to read the workspace's parts,
 * and learns of a part or an assembly only when the user chose it for that
 * panel in the picker. What it was told it picked, it may describe
 * (`parts.describe`), and later build with other values (WP 5.11b.4).
 */

/** What the picker lists: parts, sub-assemblies, or both. */
export type PickKind = 'part' | 'assembly';

/** Every kind, in the order the picker lists them. */
export const PICK_KINDS: readonly PickKind[] = ['part', 'assembly'];

/**
 * How a panel asks for the picker: what it lists, whether the user may
 * choose several exports, whether each is chosen a number of times (the
 * Insert dialog's counts), and the line the panel shows the user, already
 * cut to one line of at most `FRAME_HINT_MAX_CHARS` characters (null for
 * none).
 */
export type PartsPickOptions = {
  kinds: readonly PickKind[];
  multiple: boolean;
  quantities: boolean;
  hint: string | null;
};

/** One opening of the picker, for one panel. */
export type PartPickRequest = PartsPickOptions & {
  /** The title of the panel that asks: the picker names it, so the user knows who will be given what they choose. */
  panel: string;
};

/**
 * One export the user chose, as the page keeps it. The frame is told all
 * of it but {@link absPath} and {@link package}.
 */
export type PartPick = {
  /** The defining file, absolute: never told to a frame. */
  absPath: string;
  /** The file from the workspace's root; for a package's file, `@scope/name/<module>`, as the part catalog names it. */
  path: string;
  exportName: string;
  kind: PickKind;
  /** The part's or the assembly's own name (`part('Bracket', …)`), else its export's. */
  name: string;
  /** How many the user chose; present only when the picker asked for counts. */
  quantity?: number;
  /** The installed package the file belongs to (read-only); absent for the workspace's own. */
  package?: { name: string; version: string };
};

/** One parameter of a picked definition, with its default value. */
export type PartParameter = {
  name: string;
  value: unknown;
  /** How the parameter is edited: `number`, `slider`, `checkbox`, `text`, `select`, … */
  type: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  description?: string;
  group?: string;
};

/**
 * What `parts.describe` answers of a pick: the definition's parameters at
 * their defaults, its configuration rows, and its picture.
 */
export type PartDescription = {
  /** The unit the definition's lengths are in; null when the server can't say. A parameter has no unit of its own. */
  unit: string | null;
  parameters: PartParameter[];
  /** The rows of its `configurations()` table, in order: the name and the cells each sets. */
  configurations: { name: string; values: Record<string, unknown> }[];
  /** A PNG of the definition at its defaults, as a `data:image/png;base64,` URL; null when it draws nothing. */
  thumbnail: string | null;
};

/** The picker on screen, as one panel's request holds it. */
export type PartPickSession = {
  /** What the user chose, in the order chosen; null when the picker was cancelled. */
  result: Promise<PartPick[] | null>;
  /** Close the picker as cancelled: the panel that asked is gone. */
  cancel(): void;
};

/**
 * What the page lends a framed panel for picks: the picker (one at a time
 * for the whole page) and the description of a pick.
 */
export type PanelParts = {
  /** Whether a picker is on screen now, whichever panel asked. */
  picking(): boolean;
  pick(request: PartPickRequest): PartPickSession;
  /** Rejects with a sentence the frame is told. */
  describe(pick: PartPick): Promise<PartDescription>;
};

/**
 * The picks the host holds for panels: by panel and by the document the
 * panel holds (`PanelContext.document`, null for none), outside any
 * frame's reach. A framed panel adds what its frame was told it picked and
 * clears it when the frame is taken down, so a pick lasts for the frame's
 * life (WP 5.10). The store is the page's, not the frame's, so a later
 * package can keep picks past the frame (D30, WP 5.12) and the off-screen
 * build (WP 5.11b.4) reads it as the grant to build a picked model.
 *
 * Picks are matched by their file's path as the frame was told it and their
 * export: the frame names a pick by what it was told, never by anything
 * else.
 */
export class PanelPicks {
  private readonly held = new Map<string, PartPick[]>();

  /** The key of a panel and the document it holds. */
  static keyOf(panel: string, document: string | null): string {
    return `${panel}\u0000${document ?? ''}`;
  }

  /**
   * Add `picks` to what the panel holds for `document`: one of the same
   * file and export replaces the one held, its quantity with it.
   */
  grant(panel: string, document: string | null, picks: readonly PartPick[]): void {
    const key = PanelPicks.keyOf(panel, document);
    const held = [...(this.held.get(key) ?? [])];
    for (const pick of picks) {
      const at = held.findIndex(other => other.path === pick.path && other.exportName === pick.exportName);
      if (at >= 0) {
        held[at] = { ...pick };
      } else {
        held.push({ ...pick });
      }
    }
    if (held.length > 0) {
      this.held.set(key, held);
    }
  }

  /** The pick of that file and export the panel holds for `document`; null when it holds none. */
  find(panel: string, document: string | null, path: string, exportName: string): PartPick | null {
    const pick = (this.held.get(PanelPicks.keyOf(panel, document)) ?? [])
      .find(other => other.path === path && other.exportName === exportName);
    return pick ? { ...pick } : null;
  }

  /** Everything the panel holds for `document`, in the order granted. */
  list(panel: string, document: string | null): PartPick[] {
    return (this.held.get(PanelPicks.keyOf(panel, document)) ?? []).map(pick => ({ ...pick }));
  }

  /** Forget what the panel holds for `document`. */
  clear(panel: string, document: string | null): void {
    this.held.delete(PanelPicks.keyOf(panel, document));
  }
}
