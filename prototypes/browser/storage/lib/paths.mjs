import { fileURLToPath } from 'node:url';

export const HERE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
/** Generated output and every test folder; ignored by the repository's `dist/` rule. */
export const DIST = `${HERE}/dist`;
