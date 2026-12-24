export type PackageInstallErrorCode =
  | 'unknown-token'
  | 'conflict'
  | 'not-a-package-folder'
  | 'not-installed'
  | 'which-version'
  | 'copy-changed'
  | 'no-library';

/** A refusal of an install, copy or remove, worded for the user. */
export class PackageInstallError extends Error {
  constructor(readonly code: PackageInstallErrorCode, message: string) {
    super(message);
    this.name = 'PackageInstallError';
  }
}
