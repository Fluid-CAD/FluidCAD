/**
 * Signing in to the hub as the app's page follows it, however it is done:
 * `HubAppLogin` waits on a loopback for the browser to come back, and a
 * browser build signs in its own way.
 */

export type HubAppLoginStatus = 'pending' | 'signed-in' | 'denied' | 'expired' | 'cancelled' | 'failed';

/** Why a `failed` sign-in failed. */
export type HubAppLoginFailure = 'hub-unreachable' | 'exchange-failed' | 'state-mismatch' | 'callback-error' | 'loopback';

/** `GET /api/hub/login`: one sign-in, as the page follows it. */
export type HubAppLoginState = {
  /** Tells one sign-in from the next. */
  id: string;
  /** The hub's origin. */
  hub: string;
  status: HubAppLoginStatus;
  /** The page to open in the browser, while it waits; null once it has ended. */
  authorizeUrl: string | null;
  startedAt: string;
  /** When a sign-in still waiting for the browser ends as `expired`. */
  expiresAt: string;
  /** Who signed in (`signed-in`); null otherwise, or for an account without a handle yet. */
  handle: string | null;
  /** Why it `failed`; null otherwise. */
  code: HubAppLoginFailure | null;
  /** What happened, for any ended state but `signed-in`. */
  error: string | null;
};

/** `POST /api/hub/login`. */
export type HubAppLoginStart = {
  login: HubAppLoginState;
  /** True when a sign-in was already waiting and this is it. */
  resumed: boolean;
};

export interface HubSignIn {
  /**
   * Begin a sign-in, or answer the one already waiting for this hub. Throws
   * a `HubRequestError` when the hub doesn't answer and `HubConfigError` for
   * a bad hub URL.
   */
  start(): Promise<HubAppLoginStart>;
  /** The sign-in waiting or last ended, or null when there was none. */
  current(): HubAppLoginState | null;
  /** Stop the waiting sign-in; answers {@link current} as it then is. */
  cancel(): HubAppLoginState | null;
}
