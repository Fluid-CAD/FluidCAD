// Parts panel — assembly mode left rail.
//
// Manual test plan:
//  1. Open a `.assembly.js` file with two `insert(...)` calls.
//     → See one row per insert: the instance's name over its part's.
//  2. Click a row → instance highlights in the viewport. Editor stays put.
//  3. Click 👁 → instance hides; click again → reappears.
//  4. Click ⋮ (or right-click the row) → menu shows Show in source,
//     Toggle grounded, Rename, Delete, each with its icon.
//  5. Toggle grounded on row B → ground glyph moves from row A (if previously
//     grounded) to row B; source updates accordingly. Toggling it again on
//     row B drops `.grounded()` and the glyph with it.
//  6. Rename → inline input commits on Enter or blur.
//  7. Insert a sub-assembly (`insert(xAxis())`) → its instances group under a
//     collapsible occurrence header carrying the assembly's name. The header's
//     menu edits the occurrence's own insert() statement (ground/rename/
//     delete); member rows only offer Show in source — their statements live
//     in the sub-assembly's file, where an edit would hit every occurrence.
//  8. Header 👁 hides/shows all member instances at once.
//  9. ⋮ → Transparency… on a row → the slider opens at 100% for an opaque
//     part; lowering it fades the part live, releasing writes
//     `.transparent(1 - v)` onto the insert() (back at 100% drops the call).
//     A part dragged by hand stays where it is through that re-render.
//
// Companion to timeline-panel.ts (part-design rail). Both are mounted on the
// same container and selected by ui/main.ts based on `sceneKind`.

import type { RenderedInstance, SerializedAssemblyOccurrence } from '../types';
import { closerOf, onLongPress } from './long-press';
import { MOUSE_OPENER, openerAt, openerOf, settleTouchMenu, type MenuOpener } from './touch-menu';
import {
  ICON_ADJUSTMENTS,
  ICON_CHEVRON_RIGHT,
  ICON_CODE,
  ICON_COPY,
  ICON_CUBE,
  ICON_DOTS_VERTICAL,
  ICON_EYE,
  ICON_EYE_OFF,
  ICON_GROUND,
  ICON_PENCIL,
  ICON_TRANSPARENCY,
  ICON_TRASH,
} from './icons';
import { AccordionSection } from './accordion-section';
import { railSplit, type RailSection } from './assembly-rail-split';
import { PANEL_ROW_COMFORTABLE, RAIL_PANEL_CLASS } from './rail-styles';

/** The ⧉ marker on a replica row/header — its statement is the replicate() call. */
const REPLICA_BADGE = '<span class="text-[10px] text-base-content/40 shrink-0" data-replica-badge title="Replica — its statement is the replicate() call; edit or trim it by row">⧉</span>';

/** Statement-editing actions on a top-level occurrence's own insert() chain. */
export type OccurrenceHandlers = {
  onShowInSource: (occurrenceId: string) => void;
  /** Sets (`grounded: true`) or clears (`false`) the occurrence's ground. */
  onSetGround: (occurrenceId: string, grounded: boolean) => void;
  onRename: (occurrenceId: string, newName: string) => void;
  onDelete: (occurrenceId: string) => void;
};

type RenameTarget = { kind: 'instance' | 'occurrence'; id: string };

/**
 * The replicate dialog's entry points: "Replicate…" on root-scope rows and
 * occurrence headers (disabled until the record has a mate), and the
 * edit/remove actions on the replicas a statement produced.
 */
export type ReplicateHandlers = {
  /** Whether the record has a mate in its scope — Replicate… is disabled otherwise. */
  canReplicate: (kind: 'instance' | 'occurrence', id: string) => boolean;
  onReplicate: (kind: 'instance' | 'occurrence', id: string) => void;
  onEditReplicate: (kind: 'instance' | 'occurrence', id: string) => void;
  onRemoveReplica: (kind: 'instance' | 'occurrence', id: string) => void;
};

/**
 * The Transparency… popover's hooks: the slider previews through the
 * viewport and commits by rewriting the instance's insert() chain.
 */
export type TransparencyHandlers = {
  /** The popover opened on the instance: what it shows now, 0–1 — the slider's start. */
  open: (instanceId: string) => number;
  /** Fade the instance live while the slider moves — display only. */
  preview: (instanceId: string, transparency: number) => void;
  /** Write `.transparent(v)` onto the insert() — 0 drops the call. */
  commit: (instanceId: string, transparency: number) => void;
  /** The popover closed: settle the preview against what was written. */
  end: (instanceId: string) => void;
};

export interface PartsPanelOptions {
  /**
   * A host that cannot edit source (the browser viewer): rows keep select /
   * visibility, and lose the ⋮ menu, the context menu and inline rename —
   * every action there rewrites an insert() statement. The page makes an
   * editing host read-only for a while with {@link PartsPanel.setReadOnly}
   * (an assembly preview on screen).
   */
  readOnly?: boolean;
  /** Replicate entry points; absent on hosts without the replicate dialog. */
  replicate?: ReplicateHandlers;
  /** Transparency… on instance rows; absent hides the item. */
  transparency?: TransparencyHandlers;
}

export class PartsPanel {
  private panel: HTMLDivElement;
  private partsSection: AccordionSection;
  private partsBody: HTMLDivElement;
  /** The column's three slots, in order; each holds one section's header + body. */
  private hosts: Record<RailSection, HTMLDivElement>;
  /**
   * The section mounted in each slot, learned from the sections' own
   * change events — Connectors and Joints are built by the caller against
   * the slots, so the column never sees them constructed.
   */
  private sections = new Map<HTMLElement, AccordionSection>();
  private instances: RenderedInstance[] = [];
  private occurrences: SerializedAssemblyOccurrence[] = [];
  private selectedId: string | null = null;
  private loaded = false;
  private userHidden = false;
  private activeDropdown: HTMLDivElement | null = null;
  private dropdownCleanup: (() => void) | null = null;
  /** The open Transparency… popover — hosted by the panel, so it survives row re-renders. */
  private transparencyPopover: { element: HTMLDivElement; instanceId: string; cleanup: () => void } | null = null;
  private inlineRename: RenameTarget | null = null;
  private collapsedGroups = new Set<string>();

  private onSelectInstance: (instanceId: string) => void;
  private onToggleVisibility: (instanceId: string, visible: boolean) => void;
  private onShowInSource: (instanceId: string) => void;
  private onSetGround: (instanceId: string, grounded: boolean) => void;
  private onRename: (instanceId: string, newName: string) => void;
  private onDeleteInstance: (instanceId: string) => void;
  private occurrenceHandlers: OccurrenceHandlers | null;
  private onEditParams: ((kind: 'instance' | 'occurrence', id: string) => void) | null;
  private readOnly: boolean;
  private readonly replicate: ReplicateHandlers | null;
  private readonly transparency: TransparencyHandlers | null;

  constructor(
    container: HTMLElement,
    onSelectInstance: (instanceId: string) => void,
    onToggleVisibility: (instanceId: string, visible: boolean) => void,
    onShowInSource: (instanceId: string) => void,
    /** Sets (`grounded: true`) or clears (`false`) the instance's ground. */
    onSetGround: (instanceId: string, grounded: boolean) => void,
    onRename: (instanceId: string, newName: string) => void,
    onDeleteInstance: (instanceId: string) => void,
    occurrenceHandlers?: OccurrenceHandlers,
    onEditParams?: (kind: 'instance' | 'occurrence', id: string) => void,
    options: PartsPanelOptions = {},
  ) {
    this.readOnly = options.readOnly === true;
    this.replicate = options.replicate ?? null;
    this.transparency = options.transparency ?? null;
    this.onSelectInstance = onSelectInstance;
    this.onToggleVisibility = onToggleVisibility;
    this.onShowInSource = onShowInSource;
    this.onSetGround = onSetGround;
    this.onRename = onRename;
    this.onDeleteInstance = onDeleteInstance;
    this.occurrenceHandlers = occurrenceHandlers ?? null;
    this.onEditParams = onEditParams ?? null;

    this.panel = document.createElement('div');
    // Placed exactly like the part-design timeline (see RAIL_PANEL_CLASS).
    // The TopBar owns the logo and file name for both rails.
    this.panel.className = RAIL_PANEL_CLASS;
    this.panel.dataset.railPanel = 'parts';
    container.appendChild(this.panel);

    // One slot per section, so the three share one left-rail column under
    // the top bars: Parts mounts in its own here, the connectors and joints
    // panels mount themselves in theirs. How the column divides between the
    // slots is the split policy (assembly-rail-split.ts), re-applied whenever
    // any section — this one or a caller-built one — mounts or toggles, which
    // every section announces up the DOM from its header.
    this.hosts = {
      parts: document.createElement('div'),
      connectors: document.createElement('div'),
      joints: document.createElement('div'),
      params: document.createElement('div'),
    };
    this.panel.append(this.hosts.parts, this.hosts.connectors, this.hosts.joints, this.hosts.params);
    this.panel.addEventListener(AccordionSection.CHANGE_EVENT, (event) => {
      const section = (event as CustomEvent<AccordionSection>).detail;
      const host = section.header.parentElement;
      if (host) {
        this.sections.set(host, section);
      }
      this.applySplit();
    });

    this.partsSection = new AccordionSection('Parts', {
      trailing: '<span data-ref="parts-count" class="text-xs text-base-content/40 tabular-nums"></span>',
    });
    this.partsSection.mount(this.hosts.parts);
    this.partsBody = this.partsSection.body;
  }

  /** Slot in which the connectors panel appends its header + body (above the joints). */
  getConnectorsHost(): HTMLElement {
    return this.hosts.connectors;
  }

  /**
   * Slot in which the joints panel appends its header + body.
   * Returned so PartsPanel can own the overall left-rail layout.
   */
  getJointsHost(): HTMLElement {
    return this.hosts.joints;
  }

  getParamsHost(): HTMLElement {
    return this.hosts.params;
  }

  /** Re-divide the column between whichever sections are mounted and open. */
  private applySplit(): void {
    const isOpen = (host: HTMLElement): boolean => this.sections.get(host)?.isExpanded ?? false;
    const split = railSplit({
      parts: isOpen(this.hosts.parts),
      connectors: isOpen(this.hosts.connectors),
      joints: isOpen(this.hosts.joints),
      params: isOpen(this.hosts.params),
    });
    for (const section of ['parts', 'connectors', 'joints', 'params'] as const) {
      this.hosts[section].className = split[section];
    }
  }

  update(instances: RenderedInstance[], occurrences: SerializedAssemblyOccurrence[] = []): void {
    this.instances = instances;
    this.occurrences = occurrences;
    const popover = this.transparencyPopover;
    if (popover && !instances.some(i => i.instanceId === popover.instanceId && !i.owner && !i.replica)) {
      this.closeTransparencyPopover();
    }
    for (const id of [...this.collapsedGroups]) {
      if (!occurrences.some(o => o.occurrenceId === id)) {
        this.collapsedGroups.delete(id);
      }
    }
    if (!this.loaded) {
      this.loaded = true;
      this.syncVisibility();
    }
    const countLabel = this.partsSection.header.querySelector<HTMLSpanElement>('[data-ref="parts-count"]')!;
    countLabel.textContent = instances.length > 0 ? String(instances.length) : '';
    this.renderRows();
  }

  /**
   * Toggle the whole assembly rail, for a host that keeps no state of its
   * own for it (like the part-design timeline). The joints panel mounts
   * inside this panel's column, so one toggle covers both sections.
   */
  togglePanel(): void {
    this.setPanelOpen(this.userHidden);
  }

  /** Open or close the whole rail (same contract as the timeline). */
  setPanelOpen(open: boolean): void {
    this.userHidden = !open;
    this.syncVisibility();
  }

  /** What the top-bar menu's checkmark reflects (same contract as the timeline). */
  get isPanelVisible(): boolean {
    return this.loaded && !this.userHidden;
  }

  private syncVisibility(): void {
    this.panel.classList.toggle('hidden', !(this.loaded && !this.userHidden));
  }

  setSelected(instanceId: string | null): void {
    if (this.selectedId === instanceId) {
      return;
    }
    this.selectedId = instanceId;
    this.renderRows();
  }

  /**
   * Take the rows' source actions away (`true`) or give them back: while an
   * assembly preview is on screen, its rows are the previewed code's, and no
   * write may address them. An open menu, rename or Transparency… closes.
   */
  setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) {
      return;
    }
    this.readOnly = readOnly;
    if (readOnly) {
      this.closeDropdown();
      this.closeTransparencyPopover();
      this.inlineRename = null;
    }
    this.renderRows();
  }

  get isReadOnly(): boolean {
    return this.readOnly;
  }

  /**
   * Whether an instance's row may edit a statement of its own: not one a
   * sub-assembly's body inserted (its statement is in that file, `owner`),
   * nor one a generator made (`generatedBy`: engine-owned, read-only, G8 —
   * its values are the insert's that made it). Those rows offer Show in
   * source only.
   */
  private static ownsStatement(inst: RenderedInstance): boolean {
    return (inst.owner ?? '') === '' && inst.generatedBy === undefined;
  }

  dispose(): void {
    this.closeDropdown();
    this.closeTransparencyPopover();
    this.panel.remove();
  }

  /** Top-level occurrences (parentPath ''), in creation order. */
  private topLevelOccurrences(): SerializedAssemblyOccurrence[] {
    return this.occurrences.filter(o => o.parentPath === '');
  }

  /**
   * All instances belonging to a top-level occurrence, nested sub-assemblies
   * flattened in (v1 renders one level of grouping). Path-segment prefix
   * match — a plain startsWith('asm-1') would also swallow 'asm-10/...'.
   */
  private membersOf(occurrenceId: string): RenderedInstance[] {
    return this.instances.filter(i =>
      i.owner === occurrenceId || (i.owner ?? '').startsWith(`${occurrenceId}/`),
    );
  }

  private renderRows(): void {
    if (this.instances.length === 0) {
      this.partsBody.innerHTML = AccordionSection.emptyState(
        'No instances yet — call <code>insert(part)</code> in the assembly file.',
      );
      return;
    }

    // Scene order, one level of grouping: root-owned instances render as
    // plain rows; the first member of a top-level occurrence emits the whole
    // group (header + members).
    let html = '';
    const emittedGroups = new Set<string>();
    for (const inst of this.instances) {
      const owner = inst.owner ?? '';
      if (owner === '') {
        html += this.instanceRowHtml(inst, false);
        continue;
      }
      const groupId = owner.split('/')[0];
      if (emittedGroups.has(groupId)) {
        continue;
      }
      emittedGroups.add(groupId);
      html += this.groupHtml(groupId);
    }
    // Occurrences with no instances (empty or failed bodies) still get their
    // header so ground/rename/delete stay reachable.
    for (const occ of this.topLevelOccurrences()) {
      if (!emittedGroups.has(occ.occurrenceId)) {
        emittedGroups.add(occ.occurrenceId);
        html += this.groupHtml(occ.occurrenceId);
      }
    }
    this.partsBody.innerHTML = html;

    this.bindInstanceRows();
    this.bindGroupHeaders();
    this.bindRenameInput();
  }

  private groupHtml(occurrenceId: string): string {
    const occ = this.occurrences.find(o => o.occurrenceId === occurrenceId);
    if (!occ) {
      // Owner path without an occurrence record (engine mismatch) — render
      // the members as plain rows rather than dropping them.
      return this.membersOf(occurrenceId).map(i => this.instanceRowHtml(i, false)).join('');
    }
    const members = this.membersOf(occurrenceId);
    const collapsed = this.collapsedGroups.has(occurrenceId);
    const allHidden = members.length > 0 && members.every(m => !m.visible);
    const groundOverlay = occ.grounded
      ? `<span class="absolute -bottom-1 -right-1 text-warning leading-none [&>svg]:size-3.5" title="Grounded">${ICON_GROUND}</span>`
      : '';
    const eyeIcon = allHidden ? ICON_EYE_OFF : ICON_EYE;
    const eyeVisibility = allHidden
      ? 'opacity-100 text-base-content/70'
      : 'opacity-0 group-hover:opacity-100 text-base-content/40';
    const nameCell = this.nameCellHtml({ kind: 'occurrence', id: occurrenceId }, occ.name, occ.assemblyName, occ.configuration);
    let html = `
      <div class="group flex items-center gap-1.5 px-2 py-1.5 ${PANEL_ROW_COMFORTABLE} cursor-pointer hover:bg-base-content/[0.06] text-sm text-base-content/80" data-occurrence-id="${occurrenceId}">
        <span data-ref="chevron" class="flex items-center justify-center w-4 h-4 opacity-50 transition-transform${collapsed ? '' : ' rotate-90'}">${ICON_CHEVRON_RIGHT}</span>
        <span class="relative shrink-0 inline-flex items-center justify-center w-4 h-4 text-base-content/60 [&>svg]:size-4">${ICON_CUBE}${groundOverlay}</span>
        ${nameCell}
        ${occ.replica ? REPLICA_BADGE : ''}
        <span class="text-xs text-base-content/40 tabular-nums shrink-0">${members.length}</span>
        <button class="ml-auto btn btn-ghost btn-square btn-xs ${eyeVisibility} hover:text-base-content/70 shrink-0 [&>svg]:size-3.5" data-group-eye="${occurrenceId}">${eyeIcon}</button>
        ${this.dotsButtonHtml('data-group-dots', occurrenceId)}
      </div>
    `;
    if (!collapsed) {
      html += members.map(m => this.instanceRowHtml(m, true)).join('');
    }
    return html;
  }

  private instanceRowHtml(inst: RenderedInstance, indented: boolean): string {
    const selected = this.selectedId === inst.instanceId;
    const selectedClass = selected ? ' bg-primary/10' : '';
    const groundOverlay = inst.grounded
      ? `<span class="absolute -bottom-1 -right-1 text-warning leading-none [&>svg]:size-3.5" title="Grounded">${ICON_GROUND}</span>`
      : '';
    const groundSlot = `<span class="relative shrink-0 inline-flex items-center justify-center w-4 h-4 text-base-content/60 [&>svg]:size-4">${ICON_CUBE}${groundOverlay}</span>`;
    const eyeIcon = inst.visible ? ICON_EYE : ICON_EYE_OFF;
    const eyeVisibility = inst.visible
      ? 'opacity-0 group-hover:opacity-100 text-base-content/40'
      : 'opacity-100 text-base-content/70';
    const nameCell = this.nameCellHtml({ kind: 'instance', id: inst.instanceId }, inst.name, inst.partName, inst.configuration);
    const padding = indented ? 'pl-8 pr-3' : 'px-3';
    return `
      <div class="group flex items-center gap-2 ${padding} py-1.5 ${PANEL_ROW_COMFORTABLE} cursor-pointer hover:bg-base-content/[0.06] text-sm text-base-content/80${selectedClass}" data-instance-id="${inst.instanceId}">
        ${groundSlot}
        ${nameCell}
        ${inst.replica ? REPLICA_BADGE : ''}
        <button class="ml-auto btn btn-ghost btn-square btn-xs ${eyeVisibility} hover:text-base-content/70 shrink-0 [&>svg]:size-3.5" data-eye="${inst.instanceId}">${eyeIcon}</button>
        ${this.dotsButtonHtml('data-dots', inst.instanceId)}
      </div>
    `;
  }

  /**
   * A row's name cell: the record's own name — or the inline rename input
   * standing in for it — over the part or assembly it was inserted from,
   * small and muted. The second line shows even when it repeats the first
   * (an insert that never took a name of its own), so every row reads the
   * same way. An occurrence's name reads heavier, marking its row as a
   * group header. An insert that picked a `configurations()` row names it
   * after the source (`frame · Wide`).
   */
  private nameCellHtml(target: RenameTarget, name: string, sourceName: string, configuration?: string): string {
    const renaming = this.inlineRename?.kind === target.kind && this.inlineRename.id === target.id;
    const weight = target.kind === 'occurrence' ? ' font-medium' : '';
    const nameLine = renaming
      ? `<input data-rename-input="${target.kind}" value="${escapeAttr(name)}" class="bg-base-100 border border-base-content/20 rounded px-1 py-0 text-sm w-full min-w-0" />`
      : `<span class="truncate${weight}">${escapeHtml(name)}</span>`;
    const configurationText = configuration
      ? ` · <span data-ref="configuration-name">${escapeHtml(configuration)}</span>`
      : '';
    const sourceLine = `<span data-ref="source-name" class="truncate text-[10px] text-base-content/50">${escapeHtml(sourceName)}${configurationText}</span>`;
    return `<span class="flex flex-col leading-tight min-w-0${renaming ? ' flex-1' : ''}">${nameLine}${sourceLine}</span>`;
  }

  /** The ⋮ menu button — omitted entirely on a read-only host (its every item edits source). */
  private dotsButtonHtml(attr: 'data-dots' | 'data-group-dots', id: string): string {
    if (this.readOnly) {
      return '';
    }
    return `<button class="opacity-0 group-hover:opacity-100 btn btn-ghost btn-square btn-xs text-base-content/40 hover:text-base-content/70 shrink-0" ${attr}="${id}">${ICON_DOTS_VERTICAL}</button>`;
  }

  private bindInstanceRows(): void {
    this.partsBody.querySelectorAll<HTMLElement>('[data-instance-id]').forEach((row) => {
      row.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-eye]') || target.closest('[data-dots]') || target.closest('[data-rename-input]')) {
          return;
        }
        const id = row.dataset.instanceId!;
        this.selectedId = id;
        this.renderRows();
        this.onSelectInstance(id);
      });
      row.addEventListener('contextmenu', (e) => {
        if ((e.target as HTMLElement).closest('[data-rename-input]')) {
          return;
        }
        e.preventDefault();
        const panelRect = this.panel.getBoundingClientRect();
        this.showDropdown(row.dataset.instanceId!, {
          top: e.clientY - panelRect.top,
          left: e.clientX - panelRect.left,
        }, undefined, openerAt(e));
      });
      // A finger's or a pen's right click: held still on the row, it opens
      // the same menu whether or not the browser sends a `contextmenu` for
      // it (an iPad sends none). The ⋮ button stays the visible way in.
      onLongPress(row, (press) => {
        if ((press.target as Element | null)?.closest('[data-rename-input]')) {
          return false;
        }
        const panelRect = this.panel.getBoundingClientRect();
        this.showDropdown(row.dataset.instanceId!, {
          top: press.clientY - panelRect.top,
          left: press.clientX - panelRect.left,
        }, undefined, openerAt(press));
        // A read-only panel opens nothing: the row's tap stays a tap.
        return closerOf(() => this.activeDropdown, () => this.closeDropdown());
      });
    });

    this.partsBody.querySelectorAll<HTMLElement>('[data-eye]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.eye!;
        const inst = this.instances.find(i => i.instanceId === id);
        if (!inst) return;
        inst.visible = !inst.visible;
        this.onToggleVisibility(id, inst.visible);
        this.renderRows();
      });
    });

    this.partsBody.querySelectorAll<HTMLElement>('[data-dots]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = btn.getBoundingClientRect();
        const panelRect = this.panel.getBoundingClientRect();
        this.showDropdown(btn.dataset.dots!, {
          top: rect.bottom - panelRect.top + 2,
          left: rect.left - panelRect.left - 140,
        }, btn, openerOf(e));
      });
    });
  }

  private bindGroupHeaders(): void {
    this.partsBody.querySelectorAll<HTMLElement>('[data-occurrence-id]').forEach((row) => {
      row.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-group-eye]') || target.closest('[data-group-dots]') || target.closest('[data-rename-input]')) {
          return;
        }
        const id = row.dataset.occurrenceId!;
        if (this.collapsedGroups.has(id)) {
          this.collapsedGroups.delete(id);
        } else {
          this.collapsedGroups.add(id);
        }
        this.renderRows();
      });
      row.addEventListener('contextmenu', (e) => {
        if ((e.target as HTMLElement).closest('[data-rename-input]')) {
          return;
        }
        e.preventDefault();
        const panelRect = this.panel.getBoundingClientRect();
        this.showOccurrenceDropdown(row.dataset.occurrenceId!, {
          top: e.clientY - panelRect.top,
          left: e.clientX - panelRect.left,
        }, undefined, openerAt(e));
      });
      // The long press of a finger or a pen, as on an instance row.
      onLongPress(row, (press) => {
        if ((press.target as Element | null)?.closest('[data-rename-input]')) {
          return false;
        }
        const panelRect = this.panel.getBoundingClientRect();
        this.showOccurrenceDropdown(row.dataset.occurrenceId!, {
          top: press.clientY - panelRect.top,
          left: press.clientX - panelRect.left,
        }, undefined, openerAt(press));
        return closerOf(() => this.activeDropdown, () => this.closeDropdown());
      });
    });

    this.partsBody.querySelectorAll<HTMLElement>('[data-group-eye]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const members = this.membersOf(btn.dataset.groupEye!);
        if (members.length === 0) return;
        const show = members.every(m => !m.visible);
        for (const m of members) {
          if (m.visible !== show) {
            m.visible = show;
            this.onToggleVisibility(m.instanceId, show);
          }
        }
        this.renderRows();
      });
    });

    this.partsBody.querySelectorAll<HTMLElement>('[data-group-dots]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = btn.getBoundingClientRect();
        const panelRect = this.panel.getBoundingClientRect();
        this.showOccurrenceDropdown(btn.dataset.groupDots!, {
          top: rect.bottom - panelRect.top + 2,
          left: rect.left - panelRect.left - 140,
        }, btn, openerOf(e));
      });
    });
  }

  private bindRenameInput(): void {
    if (!this.inlineRename) {
      return;
    }
    const input = this.partsBody.querySelector<HTMLInputElement>('[data-rename-input]');
    if (!input) {
      return;
    }
    input.focus();
    input.select();
    const commit = () => {
      const target = this.inlineRename;
      this.inlineRename = null;
      const value = input.value.trim();
      if (!target || value.length === 0) {
        this.renderRows();
        return;
      }
      if (target.kind === 'occurrence') {
        this.occurrenceHandlers?.onRename(target.id, value);
      } else {
        this.onRename(target.id, value);
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.inlineRename = null;
        this.renderRows();
      }
    });
    input.addEventListener('blur', commit);
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  /**
   * The row menu, opened either under the ⋮ button (`anchor` given) or at the
   * pointer on a row right-click or long press. `position` is relative to the
   * panel, which hosts the menu so it survives a row re-render. `opener` says
   * who asked: a finger's or a pen's menu has taller rows and, opened at the
   * pointer, goes clear of it.
   *
   * Occurrence-owned instances only offer Show in source: their statements
   * live in the SUB-ASSEMBLY's file, where a ground/rename/delete would edit
   * every occurrence — those actions belong to the group header instead.
   */
  private showDropdown(
    instanceId: string,
    position: { top: number; left: number },
    anchor?: HTMLElement,
    opener: MenuOpener = MOUSE_OPENER,
  ): void {
    this.closeDropdown();
    if (this.readOnly) {
      return;
    }
    const inst = this.instances.find(i => i.instanceId === instanceId);
    if (!inst) {
      return;
    }
    const owned = !PartsPanel.ownsStatement(inst);
    // A replica's statement is the replicate() call: its row edits or trims
    // that statement instead of an insert() of its own.
    const replica = inst.replica !== undefined;
    // Presence of resolved values ⇔ the definition declared param()s (or is
    // a generated part, whose dialog edits its values) — parameterless parts
    // keep the item visible but disabled (discoverability over hiding).
    const hasParams = inst.generated !== undefined
      || (!!inst.paramValues && Object.keys(inst.paramValues).length > 0);

    const dropdown = this.openDropdownShell(position, anchor);
    dropdown.innerHTML = `
      <ul class="menu menu-xs p-1 min-w-[160px]">
        ${PartsPanel.menuItem('show-in-source', ICON_CODE, 'Show in source')}
        ${replica ? this.replicaMenuItems() : owned ? '' : `
        ${PartsPanel.menuItem('edit-params', ICON_ADJUSTMENTS, 'Edit parameters…', '', !hasParams, 'This part has no parameters')}
        ${this.replicateMenuItem('instance', instanceId)}
        ${PartsPanel.menuItem('set-ground', ICON_GROUND, 'Toggle grounded', inst.grounded ? 'text-warning' : '')}
        ${this.transparency ? PartsPanel.menuItem('transparency', ICON_TRANSPARENCY, 'Transparency…') : ''}
        ${PartsPanel.menuItem('rename', ICON_PENCIL, 'Rename')}
        ${PartsPanel.menuItem('delete', ICON_TRASH, 'Delete', 'text-error')}`}
      </ul>
    `;
    settleTouchMenu(dropdown, opener);

    dropdown.querySelector('[data-action="show-in-source"]')!.addEventListener('click', () => {
      this.closeDropdown();
      this.onShowInSource(instanceId);
    });
    dropdown.querySelector('[data-action="transparency"]')?.addEventListener('click', () => {
      this.closeDropdown();
      this.showTransparencyPopover(instanceId, position);
    });
    if (replica) {
      this.bindReplicaActions(dropdown, 'instance', instanceId);
      return;
    }
    if (!owned && hasParams) {
      dropdown.querySelector('[data-action="edit-params"]')!.addEventListener('click', () => {
        this.closeDropdown();
        this.onEditParams?.('instance', instanceId);
      });
    }
    if (!owned) {
      this.bindReplicateAction(dropdown, 'instance', instanceId);
      dropdown.querySelector('[data-action="set-ground"]')!.addEventListener('click', () => {
        this.closeDropdown();
        // Toggle: a grounded instance drops its `.grounded()` again, rather than
        // re-writing the one it already has.
        this.onSetGround(instanceId, !inst.grounded);
      });
      dropdown.querySelector('[data-action="rename"]')!.addEventListener('click', () => {
        this.closeDropdown();
        this.inlineRename = { kind: 'instance', id: instanceId };
        this.renderRows();
      });
      dropdown.querySelector('[data-action="delete"]')!.addEventListener('click', () => {
        this.closeDropdown();
        this.onDeleteInstance(instanceId);
      });
    }
  }

  /**
   * The Transparency… popover at the menu's spot: a 0–100% slider of how
   * much of the part shows — like the shapes panel's, an opaque part opens
   * at 100% and lowering it fades the part — previewed live as it moves and
   * written as `.transparent(1 - v)` when released, one source edit per
   * release, not per pixel. Closed by ×, Escape or a click elsewhere;
   * closing settles the preview (see {@link TransparencyHandlers.end}).
   */
  private showTransparencyPopover(instanceId: string, position: { top: number; left: number }): void {
    this.closeTransparencyPopover();
    const handlers = this.transparency;
    const inst = this.instances.find(i => i.instanceId === instanceId);
    if (!handlers || !inst) {
      return;
    }
    const pct = Math.round((1 - handlers.open(instanceId)) * 100);
    const element = document.createElement('div');
    element.className = 'absolute z-[200] panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)] p-3 w-[200px]';
    element.dataset.transparencyPopover = instanceId;
    element.style.top = `${position.top}px`;
    element.style.left = `${Math.max(4, Math.min(position.left, this.panel.clientWidth - 204))}px`;
    element.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-2">
        <span class="text-xs font-medium truncate">Transparency — ${escapeHtml(inst.name)}</span>
        <button class="btn btn-ghost btn-xs btn-square shrink-0" data-action="close" title="Close">×</button>
      </div>
      <div class="flex items-center gap-2">
        <input type="range" min="0" max="100" step="1" value="${pct}" class="range range-xs flex-1" data-ref="slider" aria-label="Transparency" />
        <span class="text-xs text-base-content/60 w-9 text-right tabular-nums" data-ref="value">${pct}%</span>
      </div>
    `;
    this.panel.appendChild(element);

    const slider = element.querySelector<HTMLInputElement>('[data-ref="slider"]')!;
    const label = element.querySelector<HTMLElement>('[data-ref="value"]')!;
    const shown = (): number => Math.min(100, Math.max(0, parseInt(slider.value, 10) || 0));
    // The slider reads opacity; the handlers (and the code) take transparency.
    const transparencyOf = (): number => (100 - shown()) / 100;
    slider.addEventListener('input', () => {
      label.textContent = `${shown()}%`;
      handlers.preview(instanceId, transparencyOf());
    });
    // `change` fires once the thumb is released (or a key step lands).
    slider.addEventListener('change', () => {
      handlers.commit(instanceId, transparencyOf());
    });
    element.querySelector('[data-action="close"]')!.addEventListener('click', () => {
      this.closeTransparencyPopover();
    });

    const onPointerDown = (e: PointerEvent) => {
      if (!element.contains(e.target as Node)) {
        this.closeTransparencyPopover();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeTransparencyPopover();
      }
    };
    // Deferred like the menus: the click that opened the popover must not close it.
    const timer = setTimeout(() => document.addEventListener('pointerdown', onPointerDown, true), 0);
    document.addEventListener('keydown', onKeyDown);
    this.transparencyPopover = {
      element,
      instanceId,
      cleanup: () => {
        clearTimeout(timer);
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('keydown', onKeyDown);
      },
    };
    slider.focus();
  }

  private closeTransparencyPopover(): void {
    const popover = this.transparencyPopover;
    if (!popover) {
      return;
    }
    this.transparencyPopover = null;
    popover.cleanup();
    popover.element.remove();
    this.transparency?.end(popover.instanceId);
  }

  /** The group-header menu — actions target the occurrence's own insert() chain. */
  private showOccurrenceDropdown(
    occurrenceId: string,
    position: { top: number; left: number },
    anchor?: HTMLElement,
    opener: MenuOpener = MOUSE_OPENER,
  ): void {
    this.closeDropdown();
    const occ = this.occurrences.find(o => o.occurrenceId === occurrenceId);
    const handlers = this.occurrenceHandlers;
    if (!occ || !handlers || this.readOnly) {
      return;
    }

    const replica = occ.replica !== undefined;
    // A generated assembly's values are its interface, edited in its dialog.
    const hasParams = occ.generated !== undefined || (occ.params?.length ?? 0) > 0;
    const dropdown = this.openDropdownShell(position, anchor);
    dropdown.innerHTML = `
      <ul class="menu menu-xs p-1 min-w-[160px]">
        ${PartsPanel.menuItem('show-in-source', ICON_CODE, 'Show in source')}
        ${replica ? this.replicaMenuItems() : `
        ${PartsPanel.menuItem('edit-params', ICON_ADJUSTMENTS, 'Edit parameters…', '', !hasParams, 'This assembly has no parameters')}
        ${this.replicateMenuItem('occurrence', occurrenceId)}
        ${PartsPanel.menuItem('set-ground', ICON_GROUND, 'Toggle grounded', occ.grounded ? 'text-warning' : '')}
        ${PartsPanel.menuItem('rename', ICON_PENCIL, 'Rename')}
        ${PartsPanel.menuItem('delete', ICON_TRASH, 'Delete', 'text-error')}`}
      </ul>
    `;
    settleTouchMenu(dropdown, opener);
    dropdown.querySelector('[data-action="show-in-source"]')!.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onShowInSource(occurrenceId);
    });
    if (replica) {
      this.bindReplicaActions(dropdown, 'occurrence', occurrenceId);
      return;
    }
    if (hasParams) {
      dropdown.querySelector('[data-action="edit-params"]')!.addEventListener('click', () => {
        this.closeDropdown();
        this.onEditParams?.('occurrence', occurrenceId);
      });
    }
    this.bindReplicateAction(dropdown, 'occurrence', occurrenceId);
    dropdown.querySelector('[data-action="set-ground"]')!.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onSetGround(occurrenceId, !occ.grounded);
    });
    dropdown.querySelector('[data-action="rename"]')!.addEventListener('click', () => {
      this.closeDropdown();
      this.inlineRename = { kind: 'occurrence', id: occurrenceId };
      this.renderRows();
    });
    dropdown.querySelector('[data-action="delete"]')!.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onDelete(occurrenceId);
    });
  }

  /** "Replicate…" for a root record — visible but disabled (with the reason) until it has a mate. */
  private replicateMenuItem(kind: 'instance' | 'occurrence', id: string): string {
    if (!this.replicate) {
      return '';
    }
    const can = this.replicate.canReplicate(kind, id);
    return PartsPanel.menuItem('replicate', ICON_COPY, 'Replicate…', '', !can, 'Mate it first');
  }

  private bindReplicateAction(dropdown: HTMLElement, kind: 'instance' | 'occurrence', id: string): void {
    const handlers = this.replicate;
    if (!handlers || !handlers.canReplicate(kind, id)) {
      return;
    }
    dropdown.querySelector('[data-action="replicate"]')?.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onReplicate(kind, id);
    });
  }

  /** A replica's actions: its statement is the replicate() call, edited whole or trimmed by row. */
  private replicaMenuItems(): string {
    if (!this.replicate) {
      return '';
    }
    return PartsPanel.menuItem('edit-replicate', ICON_PENCIL, 'Edit replicate…')
      + PartsPanel.menuItem('remove-replica', ICON_TRASH, 'Remove this replica', 'text-error');
  }

  private bindReplicaActions(dropdown: HTMLElement, kind: 'instance' | 'occurrence', id: string): void {
    const handlers = this.replicate;
    if (!handlers) {
      return;
    }
    dropdown.querySelector('[data-action="edit-replicate"]')?.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onEditReplicate(kind, id);
    });
    dropdown.querySelector('[data-action="remove-replica"]')?.addEventListener('click', () => {
      this.closeDropdown();
      handlers.onRemoveReplica(kind, id);
    });
  }

  private openDropdownShell(
    position: { top: number; left: number },
    anchor?: HTMLElement,
  ): HTMLDivElement {
    const dropdown = document.createElement('div');
    dropdown.className = 'absolute z-[200] panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';
    dropdown.style.top = `${position.top}px`;
    dropdown.style.left = `${position.left}px`;
    this.panel.appendChild(dropdown);
    this.activeDropdown = dropdown;

    const onClickOutside = (e: MouseEvent) => {
      if (!dropdown.contains(e.target as Node) && !anchor?.contains(e.target as Node)) {
        this.closeDropdown();
      }
    };
    // A right-click elsewhere dismisses too — the row handler that opens the
    // next menu runs first (and clears this listener), so the fresh menu stays.
    setTimeout(() => {
      document.addEventListener('click', onClickOutside);
      document.addEventListener('contextmenu', onClickOutside);
    }, 0);
    this.dropdownCleanup = () => {
      document.removeEventListener('click', onClickOutside);
      document.removeEventListener('contextmenu', onClickOutside);
    };
    return dropdown;
  }

  /** One icon + label menu row, matching the timeline panel's context menu. */
  private static menuItem(
    action: string,
    icon: string,
    label: string,
    extraClass = '',
    disabled = false,
    disabledTip = '',
  ): string {
    // Disabled items stay VISIBLE (a grayed row with a tooltip beats a
    // mysteriously missing one) but never bind a handler.
    const li = disabled ? ' class="menu-disabled"' : '';
    const attrs = disabled ? ` disabled title="${disabledTip}"` : '';
    return `<li${li}><button data-action="${action}"${attrs} class="flex items-center gap-2 ${extraClass}">`
      + `<span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${icon}</span>`
      + `<span>${label}</span>`
      + `</button></li>`;
  }

  private closeDropdown(): void {
    if (this.activeDropdown) {
      this.activeDropdown.remove();
      this.activeDropdown = null;
    }
    if (this.dropdownCleanup) {
      this.dropdownCleanup();
      this.dropdownCleanup = null;
    }
  }
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}
