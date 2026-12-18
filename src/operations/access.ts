import { constants } from 'node:fs';
import type { AccessMode } from '../types';

const modes = { e: constants.F_OK, r: constants.R_OK, w: constants.W_OK, x: constants.X_OK };

export function accessMode(mode: AccessMode = 'e') {
  if (!Object.hasOwn(modes, mode)) {
    throw new TypeError('Expected an access mode of e, r, w or x');
  }
  return modes[mode];
}

/** Only use around the filesystem call, never around user code. */
export function ignoreMissing(reason: unknown) {
  if (!isMissing(reason)) throw reason;
  return undefined;
}

export function isMissing(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
