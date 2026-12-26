/**
 * Where the bridge keeps what the hub says never changes, by its hub URL:
 * `HubFileCache` on disk. It may forget anything at any time.
 */

/** One cached answer: the bytes and what to serve them with. */
export type HubCachedFile = {
  body: Uint8Array;
  contentType: string;
  /** The hub's headers worth passing on (`content-security-policy`, `content-disposition`), lower-cased. */
  headers: Record<string, string>;
};

export interface HubFileStore {
  /** The entry for `url`, or null when there is none. */
  read(url: string): Promise<HubCachedFile | null>;
  /** Keeps `file` for `url`, or doesn't: a failure is not the caller's to know. */
  write(url: string, file: HubCachedFile): Promise<void>;
}
