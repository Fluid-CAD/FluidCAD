import type { Matrix4 } from 'three';
import { fetchConnectorAnchors, type ConnectorAnchorCandidate } from '../../api';
import type { SubSelection } from '../../types';
import type { Viewer } from '../../viewer';
import { anchorChipLabel, AnchorSuggestions, type LockedAnchor } from '../create-feature/anchor-suggestions';
import { ConnectorGhostOverlay } from '../create-feature/connector-ghost';

/** A face or edge of an instance, clicked at one of its anchors. */
export type MateAnchorPick = {
  instanceId: string;
  entity: LockedAnchor['entity'];
  /** The anchor nearest the click: its point, its frame in the part's own space, and the connector standing on it, if any. */
  anchor: ConnectorAnchorCandidate;
  /** `Face center`, `Edge start`. */
  label: string;
};

/**
 * What the mate dialog reads a face or an edge of the model through: the
 * hover floats the anchor nearest the cursor as a faint connector, a click
 * takes it. The connector tool's own rail, placed per instance — an
 * assembly draws one part many times, and the kernel answers in the part's
 * space.
 */
export interface MateAnchorSource {
  onPick?: (pick: MateAnchorPick) => void;
  /** The kernel refused the clicked face or edge; null when it gave no reason. */
  onRefuse?: (reason: string | null) => void;
  setEnabled(enabled: boolean): void;
  handleHover(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null): void;
  /** Whether the click was a face or an edge of an instance, which the rail then answers through `onPick` or `onRefuse`. */
  handleClick(shapeId: string | null, sub: SubSelection, instanceId: string | null): boolean;
  /** The scene re-rendered: every answer named its ids. */
  clear(): void;
}

export class MateAnchorRail implements MateAnchorSource {
  onPick?: (pick: MateAnchorPick) => void;
  onRefuse?: (reason: string | null) => void;

  private readonly ghost: ConnectorGhostOverlay;
  private readonly rail: AnchorSuggestions;

  constructor(private readonly viewer: Viewer) {
    this.ghost = new ConnectorGhostOverlay(viewer);
    this.rail = new AnchorSuggestions(viewer, this.ghost, {
      place: instanceId => this.placement(instanceId),
      // Asked as a mate's: an engine that cannot make the connector offers no anchor.
      request: (entity, signal, purpose, framesOnly) => fetchConnectorAnchors(entity, signal, purpose, framesOnly, true),
    });
    this.rail.onLock = (locked) => {
      const anchor = locked.anchors[locked.anchorIndex];
      if (!anchor || !locked.scope) {
        return;
      }
      this.onPick?.({
        instanceId: locked.scope,
        entity: locked.entity,
        anchor,
        label: anchorChipLabel(locked.entity, anchor),
      });
    };
    this.rail.onRefuse = reason => this.onRefuse?.(reason);
  }

  setEnabled(enabled: boolean): void {
    this.rail.setEnabled(enabled);
  }

  handleHover(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null): void {
    // Geometry outside every instance has no part to stand a connector on.
    if (!instanceId) {
      this.rail.handleHover(null, null, clientX, clientY, null);
      return;
    }
    this.rail.handleHover(shapeId, sub, clientX, clientY, instanceId);
  }

  handleClick(shapeId: string | null, sub: SubSelection, instanceId: string | null): boolean {
    if (!instanceId) {
      return false;
    }
    return this.rail.handleClick(shapeId, sub, instanceId);
  }

  clear(): void {
    this.rail.clear();
  }

  /** Where the instance stands now — the preview may have moved it. */
  private placement(instanceId: string | null): Matrix4 | null {
    const group = instanceId ? this.viewer.getAssemblyController()?.getInstanceGroup(instanceId) : null;
    if (!group) {
      return null;
    }
    group.updateWorldMatrix(true, false);
    return group.matrixWorld;
  }
}
