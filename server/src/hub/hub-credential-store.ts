/**
 * The hub sign-ins of this machine as the hub classes use them, wherever
 * they are kept: `HubCredentials` over a file only its user can read, or
 * what a browser build puts in its place. Only a sign-in writes one, and
 * that is not asked for here.
 */

export type HubCredentialEntry = {
  token: string;
  /** The hub's id for the token; null when unknown. */
  tokenId: string | null;
  handle: string | null;
  email: string | null;
};

export type HubCredentialSource = 'env' | 'file';

/** The token a request to one hub would carry, and where it came from. */
export type ResolvedHubCredential = HubCredentialEntry & { source: HubCredentialSource };

export interface HubCredentialStore {
  /** The credential for `origin`: the environment's token when one is set, else the saved entry, else null. */
  read(origin: string): ResolvedHubCredential | null;
  /** The saved entry for `origin` alone, whatever the environment says. */
  stored(origin: string): HubCredentialEntry | null;
  /** Forgets `origin`'s entry and keeps the others. False when there was none. */
  clear(origin: string): boolean;
  /** Whether `FLUIDCAD_HUB_TOKEN` is set, which signing out leaves alone. */
  hasEnvToken(): boolean;
}
