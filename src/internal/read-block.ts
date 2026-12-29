import type { AdapterHandle } from '../adapters/adapter';

/** Fill a block across short reads and expose only the initialized bytes. */
export async function readBlock(
  handle: AdapterHandle,
  buffer: Buffer,
  signal?: AbortSignal,
  position?: number
) {
  let offset = 0;
  while (offset < buffer.length) {
    signal?.throwIfAborted();
    const at = position === undefined ? null : position + offset;
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, at);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  signal?.throwIfAborted();
  return offset === buffer.length ? buffer : buffer.subarray(0, offset);
}
