import { fileURLToPath } from 'node:url';

export const HERE = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
export const FLUIDCAD = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '');
