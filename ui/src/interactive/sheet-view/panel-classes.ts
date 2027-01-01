/**
 * What the sheet's dialogs are drawn with, so a view's, an annotation's and
 * the insert tool's read as one: a field is its label over its control, a
 * switch its label with the toggle at the row's end (as in a feature's
 * dialog), and fields that belong together are a group under a heading,
 * parted from the next by a hairline.
 */
export class PanelClasses {
  static readonly LABEL = 'text-xs text-base-content/70';
  /** A remark beside a label or under a field: quieter than the label by its size, and still dark enough to read. */
  static readonly NOTE = 'text-[11px] leading-snug text-base-content/65';
  static readonly LINK = 'link link-hover text-[11px] text-primary shrink-0';
  static readonly HEADING = 'text-xs font-semibold text-base-content';
  static readonly FIELD = 'flex flex-col gap-1 min-w-0';
  static readonly SELECT = 'select select-sm select-bordered w-full min-w-0';
  static readonly INPUT = 'input input-sm input-bordered w-full min-w-0';
  static readonly TOGGLE = 'toggle toggle-sm toggle-primary shrink-0';
  static readonly TOGGLE_ROW = 'flex items-center justify-between gap-3 min-h-6 min-w-0';
  /** The fields of a panel: its groups, each with room round it. */
  static readonly FIELDS = 'flex flex-col gap-3.5 min-w-0 border-0 p-0 m-0 disabled:opacity-60';
  static readonly FIRST_GROUP = 'flex flex-col gap-3 min-w-0';
  static readonly GROUP = `${PanelClasses.FIRST_GROUP} border-t border-base-content/10 pt-3.5`;
  /** A group of a list: its heading, and close under it what it has. */
  static readonly LIST_GROUP = 'flex flex-col gap-1.5 min-w-0 border-t border-base-content/10 pt-3.5';
  /** A group's heading with what acts on the group at its end. */
  static readonly GROUP_HEAD = 'flex items-center justify-between gap-2 min-h-6';
  static readonly PAIR = 'grid grid-cols-2 gap-2';
  /** One thing of a list (a point, a crop, a break): what it is, then what is done with it. */
  static readonly ITEM = 'flex items-center gap-2 min-h-7 min-w-0';
  /** A list of things with the same few numbers each: a small table, its columns named once. */
  static readonly TABLE_FRAME = 'overflow-hidden rounded-md border border-base-content/15';
  static readonly TABLE = 'w-full table-fixed text-left tabular-nums [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1 [&_tbody_tr]:border-t [&_tbody_tr]:border-base-content/10';
  static readonly TABLE_HEAD = 'bg-base-200 text-[11px] text-base-content/70 [&_th]:font-medium [&_th]:whitespace-nowrap';
  static readonly ITEM_REMOVE = 'btn btn-ghost btn-xs btn-square shrink-0 -mr-1 text-base-content/65 hover:text-error [&>svg]:size-3.5';
}
