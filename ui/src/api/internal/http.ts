// The requests every module of the client is built from. Not part of the
// client's surface.

import { engineFetch } from '../../engine-transport/engine-transport';
import type { SetUnitResult } from '../unit';

/** The response header a drawing export's warnings travel in: a URI-encoded JSON array of strings. */
export const EXPORT_WARNINGS_HEADER = 'X-FluidCAD-Export-Warnings';

export const JSON_HEADERS = { 'Content-Type': 'application/json' };

export function postFireAndForget(url: string, body?: unknown): void {
  engineFetch(url, {
    method: 'POST',
    headers: body !== undefined ? JSON_HEADERS : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch((err) => console.error(`POST ${url} failed:`, err));
}

export async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await engineFetch(url, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.error(`POST ${url} failed:`, err);
    }
    return null;
  }
}

export async function getJson<T>(
  url: string,
  params?: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<T | null> {
  try {
    let fullUrl = url;
    if (params) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        qs.set(k, String(v));
      }
      fullUrl += '?' + qs.toString();
    }
    const res = await engineFetch(fullUrl, { signal });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.error(`GET ${url} failed:`, err);
    }
    return null;
  }
}

export async function postAcked(url: string, body: unknown): Promise<SetUnitResult> {
  try {
    const res = await engineFetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success !== true) {
      return { success: false, reason: answer?.reason ?? answer?.error ?? `HTTP ${res.status}` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}
