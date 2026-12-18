/**
 * Normalizes the public text read options for both interfaces. Directory contexts
 * handle path resolution, binary reads and the treatment of missing files.
 */

import type { ReadOptions } from '../types';

/** Accept an encoding shorthand or an options object and default text reads to UTF-8. */
export function textOptions(options: BufferEncoding | ReadOptions = 'utf8') {
  if (typeof options === 'string') return { encoding: options };
  return { ...options, encoding: options.encoding ?? 'utf8' };
}
