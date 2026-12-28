// The one POST to `api/apply-feature`, with the timeline's active part. Only
// `setActivePartProvider` is part of the client's surface.

import type { SourceLocation } from '../../types';
import { engineFetch } from '../../engine-transport/engine-transport';
import { JSON_HEADERS } from './http';
import type { ApplyFeatureResponse } from '../apply-feature';

/**
 * The timeline's active part, attached to every /api/apply-feature payload.
 * The server forwards it into the creates that can be built from sketches,
 * planes and axes alone, and lands those inside the part's callback body
 * whenever no input pins them elsewhere — the pick-less sketch, a standard
 * plane or helix, an extrude of a sketch drawn before the part. Picked
 * geometry and solid targets insert in their own scope regardless, so the
 * extra field is inert there.
 */
let activePartProvider: (() => SourceLocation | null) | null = null;

export function setActivePartProvider(provider: () => SourceLocation | null): void {
  activePartProvider = provider;
}

/** The timeline's active part as its provider reads it now, or null without one. */
export function currentActivePart(): SourceLocation | null {
  return activePartProvider?.() ?? null;
}

/** Shared POST for /api/apply-feature: failure bodies surface their reason. */
export async function postApplyFeature(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ApplyFeatureResponse> {
  const activePart = payload.activePart === undefined ? currentActivePart() : null;
  const requestBody = activePart ? { ...payload, activePart } : payload;
  try {
    const res = await engineFetch('api/apply-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(requestBody),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}
