import { Navbar } from './navbar';
import { ICON_IMG_FALLBACK } from './object-icons';
import { isShownOnBar, toolIndex, toolSlug } from './quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE, TOOLBAR_BTN_ICON, TOOLBAR_BTN_LABEL } from './toolbar-styles';
import type { AssemblyMateType, AssemblyRelationType } from '../api';
import { iconUrl } from './icon-url';

/** The tools that stay open until they are done; Insert closes its dialog before the part is placed. */
export type AssemblyTool = AssemblyMateType | AssemblyRelationType | 'replicate' | 'connector' | 'move';

/** The click handlers main.ts wires the implemented assembly tools to. */
export type AssemblyToolbarHandlers = {
  onInsert?: () => void;
  /** The Move button — opens (or closes) the snap-move tool. */
  onMove?: () => void;
  /** The Connector button — opens the assembly-connector dialog. */
  onConnector?: () => void;
  /** The Replicate button — opens the replicate dialog on the selection, or arms a seed pick. */
  onReplicate?: () => void;
  /** A mate button — opens the mate dialog with that type preselected. */
  onMate?: (type: AssemblyMateType) => void;
  /** A relation button (Gear, Rack) — opens the relation dialog with that type preselected. */
  onRelation?: (type: AssemblyRelationType) => void;
  /** Whether the tool is open now, for Quick Find to show. */
  isOpen?: (tool: AssemblyTool) => boolean;
};

/**
 * The assembly workbench's tool groups on the {@link Navbar}. Registered once
 * at startup with `mode: 'assembly'`, so the navbar shows them (and hides
 * every part-design group) whenever the scene kind flips to assembly — see
 * `Navbar.setMode`.
 *
 * Insert opens the part-catalog dialog; the mate buttons open the mate
 * dialog with a type preselected; Replicate the replicate dialog on the
 * selected seed; Connector the assembly-connector dialog (a mate frame
 * placed freely in the assembly's space); Move (last) the snap-move tool
 * (pick a vertex of a part, click where it goes). Buttons without a
 * handler are placeholders that render like the real tools but only
 * announce themselves as unimplemented when clicked.
 */
export class AssemblyToolbar {
  private moveButton: HTMLButtonElement | null = null;

  constructor(navbar: Navbar, private readonly handlers: AssemblyToolbarHandlers = {}) {
    const insertGroup = navbar.addGroup('assembly-insert', { mode: 'assembly' });
    if (handlers.onInsert) {
      this.addButton(insertGroup, { icon: 'insert', label: 'Insert', tip: 'Insert part' }, handlers.onInsert);
    } else {
      this.addPlaceholder(insertGroup, { icon: 'insert', label: 'Insert', tip: 'Insert part' });
    }
    // One button per mate type the solver implements (JOINT_SPECS in
    // lib/assembly-solver/joint-model.ts). Types the solver doesn't support yet are
    // commented out below — restore each entry when its phase lands.
    const mateGroup = navbar.addGroup('assembly-mate', { mode: 'assembly' });
    const mates: { type: AssemblyMateType; label: string }[] = [
      { type: 'fastened', label: 'Fastened' },
      { type: 'revolute', label: 'Revolute' },
      { type: 'slider', label: 'Slider' },
      { type: 'cylindrical', label: 'Cylindrical' },
      { type: 'planar', label: 'Planar' },
      { type: 'tangent', label: 'Tangent' },
      // { type: 'parallel', label: 'Parallel' },
      // { type: 'pin-slot', label: 'Pin-slot' },
    ];
    for (const { type, label } of mates) {
      const opts = { icon: `joint-${type}`, label, tip: `${label} mate` };
      if (handlers.onMate) {
        this.addButton(mateGroup, opts, () => handlers.onMate!(type), type);
      } else {
        this.addPlaceholder(mateGroup, opts);
      }
    }
    // this.addPlaceholder(mateGroup, { icon: 'joint-spherical', label: 'Spherical', tip: 'Spherical mate' });

    // Relations couple two mates' motions: a gear ties two rotations, a
    // rack-and-pinion a rotation to a slide. One button per type.
    const relationGroup = navbar.addGroup('assembly-relation', { mode: 'assembly' });
    const relations: { type: AssemblyRelationType; icon: string; label: string; tip: string }[] = [
      { type: 'gear', icon: 'relation-gear', label: 'Gear', tip: 'Gear relation — couple two rotating mates' },
      { type: 'rack-and-pinion', icon: 'relation-rack-pinion', label: 'Rack', tip: 'Rack and pinion relation — couple a rotating mate to a slider' },
    ];
    for (const { type, icon, label, tip } of relations) {
      const opts = { icon, label, tip };
      if (handlers.onRelation) {
        this.addButton(relationGroup, opts, () => handlers.onRelation!(type), type);
      } else {
        this.addPlaceholder(relationGroup, opts);
      }
    }

    // Last group, the occasional tools after the daily mates: Replicate
    // (copies of a mated seed onto new targets), Connector, then Move.
    const connectorGroup = navbar.addGroup('assembly-connector', { mode: 'assembly' });
    const replicateOpts = { icon: 'replicate', label: 'Replicate', tip: 'Replicate a mated part or sub-assembly onto new targets' };
    if (handlers.onReplicate) {
      this.addButton(connectorGroup, replicateOpts, handlers.onReplicate, 'replicate');
    } else {
      this.addPlaceholder(connectorGroup, replicateOpts);
    }
    const connectorOpts = { icon: 'assembly-connector', label: 'Connector', tip: 'Assembly connector' };
    if (handlers.onConnector) {
      this.addButton(connectorGroup, connectorOpts, handlers.onConnector, 'connector');
    } else {
      this.addPlaceholder(connectorGroup, connectorOpts);
    }
    const moveOpts = { icon: 'snap-move', label: 'Move', tip: 'Move a part by snapping one of its vertices onto another part (M)' };
    if (handlers.onMove) {
      this.moveButton = this.addButton(connectorGroup, moveOpts, handlers.onMove, 'move');
    } else {
      this.addPlaceholder(connectorGroup, moveOpts);
    }
  }

  /** The Move button shows the tool open. */
  setMoveActive(active: boolean): void {
    if (this.moveButton) {
      this.moveButton.className = active ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE;
      this.moveButton.setAttribute('aria-pressed', String(active));
    }
  }

  /** Standard toolbar button markup: icon over muted caption in a tooltip wrapper. */
  private addButton(
    group: HTMLElement,
    opts: { icon: string; label: string; tip: string },
    onClick: () => void,
    tool: AssemblyTool | null = null,
    tipSuffix = '',
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.className = TOOLBAR_BTN_BASE;
    button.setAttribute('aria-label', opts.tip);
    button.innerHTML =
      `<img src="${iconUrl(opts.icon)}" ${ICON_IMG_FALLBACK} class="${TOOLBAR_BTN_ICON}" alt="" />`
      + `<span class="${TOOLBAR_BTN_LABEL}">${opts.label}</span>`;
    button.addEventListener('click', onClick);
    const wrap = document.createElement('span');
    wrap.className = 'tooltip tooltip-bottom shrink-0';
    wrap.dataset.tip = `${opts.tip}${tipSuffix}`;
    wrap.appendChild(button);
    group.appendChild(wrap);
    toolIndex.register({
      id: `assembly:${toolSlug(opts.label)}`,
      label: opts.label,
      tip: opts.tip,
      bench: 'Assembly',
      iconSrc: iconUrl(opts.icon),
      isAvailable: () => isShownOnBar(wrap),
      isActive: () => tool !== null && (this.handlers.isOpen?.(tool) ?? false),
      run: onClick,
    });
    return button;
  }

  /** A not-yet-implemented tool: real-looking button that only warns on click. */
  private addPlaceholder(group: HTMLElement, opts: { icon: string; label: string; tip: string }): void {
    this.addButton(group, opts, () => {
      console.warn(`${opts.tip} not implemented yet`);
    }, null, ' (coming soon)');
  }
}
