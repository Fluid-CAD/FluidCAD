import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '../../..');
export const DIST = resolve(HERE, 'dist');
export const SERVER_SRC = resolve(REPO, 'server/src');
export const LIB = resolve(REPO, 'lib');
