/**
 * Maps the public access modes to Node.js flags. Directory contexts resolve the
 * path and perform the access check so native filesystem errors reach the caller.
 */

import { constants } from 'node:fs';
import type { AccessMode } from '../types';

const modes = { e: constants.F_OK, r: constants.R_OK, w: constants.W_OK, x: constants.X_OK };

/** Validate JavaScript inputs before passing a single access flag to Node.js. */
export function accessMode(mode: AccessMode = 'e') {
  if (!Object.hasOwn(modes, mode)) {
    throw new TypeError('Expected an access mode of e, r, w or x');
  }
  return modes[mode];
}
