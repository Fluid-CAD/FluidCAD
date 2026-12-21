import { PanelShell } from './panel-controls';
import { PickSlot, type PickSlotChip } from '../pick-slot';
import { iconUrl } from '../../ui/icon-url';
import { viewerSettings } from '../../scene/viewer-settings';

/** How the dialog opened — see {@link SketchStartPanel.setMode}. */
export type SketchPanelMode = 'create' | 'adopted' | 'edit';

/**
 * The sketch dialog: a single face/plane pick slot and a close button —
 * picking IS the action (the first pick writes the sketch statement and
 * enters the sketch), so there is nothing to Apply. The dialog stays docked
 * for the whole session of the sketch it started, showing the picked target
 * as a chip; the chip's ✕ exits the sketch-mode view (free camera, grid
 * restored) so a different face/plane can be picked, which moves the sketch
 * statement onto it in place. The close button deletes the sketch statement
 * only when this dialog wrote it — see {@link SketchStartPanel.setMode}.
 * Pure DOM — the modify-pick service owns picking, the session, and the
 * applies.
 */
export class SketchStartPanel {
  /** The chip's ✕ — leave the sketch view and re-arm picking. */
  onClear?: () => void;
  /** The close button — Cancel (delete the sketch) or Exit, per the mode. */
  onCancel?: () => void;
  /** Escape pressed inside the dialog — cancel the re-pick / close. */
  onEscape?: () => void;
  /** The section-view toggle — clip the scene at the sketch plane. */
  onSectionViewToggle?: (enabled: boolean) => void;
  /** The lock-camera toggle — block rotation while sketching (pan/zoom only). */
  onLockCameraToggle?: (enabled: boolean) => void;
  /** The snap-to-vertices toggle — snapping while drawing/dragging. */
  onSnapVerticesToggle?: (enabled: boolean) => void;
  /** The snap-to-grid toggle — snapping while drawing/dragging. */
  onSnapGridToggle?: (enabled: boolean) => void;
  /** The auto-constraints toggle — constraint inference (snap coincidents,
   * auto horizontal/vertical) while drawing in solved sketches. */
  onAutoConstraintsToggle?: (enabled: boolean) => void;
  /** The dimensional-constraints toggle — distance/angle/radius/diameter
   * annotations (leaders, readouts, angle arcs). */
  onDimensionsToggle?: (enabled: boolean) => void;
  /** The positional-constraints toggle — every other constraint's badges
   * and coincidence dots. */
  onPositionalToggle?: (enabled: boolean) => void;

  private shell: PanelShell;
  private slot: PickSlot;
  private closeBtn: HTMLButtonElement;
  private sketchOptionsWrap: HTMLDivElement;
  private sectionViewInput: HTMLInputElement;

  constructor(container: HTMLElement) {
    // The modify-pick service hears Escape on the document itself.
    this.shell = new PanelShell(container, 'fluidcad-sketch-panel', 'Sketch', iconUrl('sketch'), 'inside');
    this.shell.onEscape = () => this.onEscape?.();
    this.shell.body.insertAdjacentHTML('beforeend', `
      <div data-role="target-slot"></div>
      <div data-role="sketch-options" class="hidden flex-col gap-2">
        <label class="flex items-center justify-between cursor-pointer"
          title="Clip away everything in front of the sketch plane">
          <span class="text-base-content/70">Section view</span>
          <input data-role="section-view" type="checkbox" class="toggle toggle-sm toggle-primary" />
        </label>
        <label class="flex items-center justify-between cursor-pointer"
          title="Keep the view flat on the sketch plane — pan and zoom only, no rotating">
          <span class="text-base-content/70">Lock camera</span>
          <input data-role="lock-camera" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
        </label>
        <label class="flex items-center justify-between cursor-pointer"
          title="Snap to existing sketch vertices while drawing and dragging">
          <span class="text-base-content/70">Snap to vertices</span>
          <input data-role="snap-vertices" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
        </label>
        <label class="flex items-center justify-between cursor-pointer"
          title="Snap to the grid while drawing and dragging">
          <span class="text-base-content/70">Snap to grid</span>
          <input data-role="snap-grid" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
        </label>
        <div class="border-t border-base-content/10 pt-2 flex flex-col gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-base-content/50">Auto-constraints</span>
          <label class="flex items-center justify-between cursor-pointer"
            title="Add the constraints inferred while drawing — coincident on snapped vertices, horizontal/vertical on near-axis lines (Ctrl skips one commit)">
            <span class="text-base-content/70">Infer while drawing</span>
            <input data-role="auto-constraints" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
          </label>
        </div>
        <div class="border-t border-base-content/10 pt-2 flex flex-col gap-2">
          <span class="text-xs font-semibold uppercase tracking-wide text-base-content/50">Show constraints</span>
          <label class="flex items-center justify-between cursor-pointer"
            title="Show dimensional constraints — distance, angle, radius and diameter annotations">
            <span class="text-base-content/70">Dimensional</span>
            <input data-role="show-dimensions" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
          </label>
          <label class="flex items-center justify-between cursor-pointer"
            title="Show positional constraints — coincident, tangent, horizontal/vertical and the other relation markers">
            <span class="text-base-content/70">Positional</span>
            <input data-role="show-positional" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
          </label>
        </div>
      </div>
    `);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <button data-role="cancel" class="btn btn-ghost btn-sm flex-1"
        title="Remove the sketch from the code and close">Cancel</button>
    `);
    this.slot = new PickSlot(
      this.shell.body.querySelector('[data-role="target-slot"]')!,
      { label: 'Face / Plane', multiple: false },
    );
    this.slot.onRemove = () => this.onClear?.();
    this.closeBtn = this.shell.footer.querySelector('[data-role="cancel"]')!;
    this.closeBtn.addEventListener('click', () => this.onCancel?.());
    this.sketchOptionsWrap = this.shell.body.querySelector('[data-role="sketch-options"]')!;
    this.sectionViewInput = this.shell.body.querySelector('[data-role="section-view"]')!;
    this.sectionViewInput.addEventListener('change', () => {
      this.onSectionViewToggle?.(this.sectionViewInput.checked);
    });
    const lockCameraInput = this.shell.body.querySelector('[data-role="lock-camera"]') as HTMLInputElement;
    lockCameraInput.addEventListener('change', () => {
      this.onLockCameraToggle?.(lockCameraInput.checked);
    });
    // The projection dialog flips the same setting while this one is hidden.
    viewerSettings.subscribe((settings) => {
      lockCameraInput.checked = settings.sketchLockCamera;
    });
    const snapVerticesInput = this.shell.body.querySelector('[data-role="snap-vertices"]') as HTMLInputElement;
    snapVerticesInput.addEventListener('change', () => {
      this.onSnapVerticesToggle?.(snapVerticesInput.checked);
    });
    const snapGridInput = this.shell.body.querySelector('[data-role="snap-grid"]') as HTMLInputElement;
    snapGridInput.addEventListener('change', () => {
      this.onSnapGridToggle?.(snapGridInput.checked);
    });
    const autoConstraintsInput = this.shell.body.querySelector('[data-role="auto-constraints"]') as HTMLInputElement;
    autoConstraintsInput.addEventListener('change', () => {
      this.onAutoConstraintsToggle?.(autoConstraintsInput.checked);
    });
    const showDimensionsInput = this.shell.body.querySelector('[data-role="show-dimensions"]') as HTMLInputElement;
    showDimensionsInput.addEventListener('change', () => {
      this.onDimensionsToggle?.(showDimensionsInput.checked);
    });
    const showPositionalInput = this.shell.body.querySelector('[data-role="show-positional"]') as HTMLInputElement;
    showPositionalInput.addEventListener('change', () => {
      this.onPositionalToggle?.(showPositionalInput.checked);
    });
  }

  /**
   * The options block (section view + lock camera + snap toggles) only means something once
   * the sketch plane exists, so the viewer drives it from the scene: shown
   * while a sketch is active — including one whose face/plane is being
   * re-picked, where the camera leaves the sketch view but the sketch (and
   * this dialog) stay — and hidden once the scene has no sketch left.
   */
  setSectionViewVisible(visible: boolean): void {
    this.sketchOptionsWrap.classList.toggle('hidden', !visible);
    this.sketchOptionsWrap.classList.toggle('flex', visible);
  }

  setSectionViewActive(active: boolean): void {
    this.sectionViewInput.checked = active;
  }

  /**
   * How the dialog opened, which is what its close button means:
   * - `create` — this dialog wrote the sketch statement, so Cancel undoes it
   *   by deleting the statement again.
   * - `adopted` — the scene merely ended in a sketch (a page reload, a sketch
   *   entered by editing code); there is nothing to undo, so Exit just closes.
   * - `edit` — a timeline double-click opened the dialog over an existing
   *   sketch; it wears the edit title and the same non-destructive Exit every
   *   other edit dialog closes with.
   */
  setMode(mode: SketchPanelMode): void {
    this.shell.setTitle(mode === 'edit' ? 'Edit sketch' : null);
    // The close button is a Cancel that deletes the sketch this dialog wrote,
    // so it only makes sense in 'create' mode. In the adopted/edit modes there
    // is nothing to cancel, so the button is hidden entirely — Escape or the
    // Sketch toggle still closes the dialog.
    const isCreate = mode === 'create';
    this.closeBtn.textContent = 'Cancel';
    this.closeBtn.title = 'Remove the sketch from the code and close';
    this.closeBtn.parentElement!.classList.toggle('hidden', !isCreate);
  }

  // The dialog's logical visibility (what the session wants) is tracked
  // separately from the DOM: while suspended — another sketch-mode dialog
  // (the 2D fillet panel) occupies the docked spot — show() only records
  // intent, and lifting the suspension restores whatever state the session
  // moved to in the meantime.
  private logicalVisible = false;
  private suspended = false;

  get isVisible(): boolean {
    return this.logicalVisible;
  }

  show(): void {
    this.logicalVisible = true;
    if (!this.suspended) {
      this.shell.show();
    }
  }

  hide(): void {
    this.logicalVisible = false;
    this.shell.hide();
  }

  /** Step aside for (or return from) a dialog sharing the docked spot. */
  setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) {
      return;
    }
    this.suspended = suspended;
    if (suspended) {
      this.shell.hide();
    } else if (this.logicalVisible) {
      this.shell.show();
    }
  }

  /** Armed pick state: the empty slot wears the prompt and the active tint. */
  setPicking(prompt: string): void {
    this.slot.setChips([]);
    this.slot.setPrompt(prompt);
    this.slot.setArmed(true);
  }

  /** Tracking state: the picked target as a removable chip, reading as the service says. */
  setTarget(chip: PickSlotChip): void {
    this.slot.setChips([{ ...chip, badge: '●', removable: true }]);
    this.slot.setPrompt(null);
    this.slot.setArmed(false);
  }

  setMessage(text: string | null): void {
    this.shell.setMessage(text);
  }
}
