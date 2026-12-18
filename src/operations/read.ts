import type { ReadOptions } from '../types';

export function textOptions(options: BufferEncoding | ReadOptions = 'utf8') {
  if (typeof options === 'string') return { encoding: options };
  return { ...options, encoding: options.encoding ?? 'utf8' };
}
