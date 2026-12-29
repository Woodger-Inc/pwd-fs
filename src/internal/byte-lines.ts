/**
 * Split LF and CRLF before decoding UTF-8. An empty block finishes a finite
 * input. A live reader keeps the unfinished record until a separator arrives.
 */
export function byteLines(
  path: string,
  maxLineBytes?: number,
  signal?: AbortSignal,
  label = 'Line'
) {
  signal?.throwIfAborted();
  if (maxLineBytes !== undefined && (!Number.isSafeInteger(maxLineBytes) || maxLineBytes <= 0)) {
    throw new RangeError('maxLineBytes must be a positive safe integer');
  }

  const parts: Buffer[] = [];
  let size = 0;
  let lineNumber = 1;

  /** A CR at the end of a block might introduce a CRLF across the boundary. */
  function checkSize(length: number) {
    if (maxLineBytes !== undefined && length > maxLineBytes) {
      const error = new RangeError(label + ' exceeds maxLineBytes at ' + path + ':' + lineNumber);
      throw Object.assign(error, { path, lineNumber });
    }
  }

  /** Exclude the CR only if the record ends with CRLF. */
  function finish(tail: Buffer, terminated: boolean) {
    const length = size + tail.length;
    const last = tail.length ? tail.at(-1) : parts.at(-1)?.at(-1);
    const bytes = terminated && last === 13 ? length - 1 : length;
    checkSize(bytes);
    const data = size ? Buffer.concat([...parts, tail], length) : tail;
    parts.length = 0;
    size = 0;
    return { bytes: data.subarray(0, bytes), lineNumber: lineNumber++ };
  }

  /** Copy only fragments that must outlive the current reusable block. */
  function* lines(block: Buffer) {
    let start = 0;
    for (;;) {
      signal?.throwIfAborted();
      const end = block.indexOf(10, start);
      if (end === -1) break;
      yield finish(block.subarray(start, end), true);
      start = end + 1;
    }
    if (start < block.length) {
      const tail = block.subarray(start);
      size += tail.length;
      checkSize(tail.at(-1) === 13 ? size - 1 : size);
      parts.push(Buffer.from(tail));
    }
    if (block.length === 0 && size) yield finish(block, false);
  }

  return lines;
}
