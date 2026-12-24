/** How much of a project is taken at all. */
export interface TreeLimits {
  maxFiles: number;
  maxBytes: number;
}

/** Enough for a project; past them the memory of a browser's page would not do. */
export const PAGE_LIMITS: Readonly<TreeLimits> = { maxFiles: 50_000, maxBytes: 1024 * 1024 * 1024 };
