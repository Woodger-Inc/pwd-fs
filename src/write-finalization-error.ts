/** A failed final step of a write. Check published before deciding whether to retry. */
export class WriteFinalizationError extends Error {
  readonly code: string;
  readonly path: string;
  readonly phase: 'file-sync' | 'close' | 'cleanup' | 'directory-sync';
  readonly published: boolean;
  /** Also available if exclusive creation left its temporary name and directory sync failed. */
  readonly cleanupError?: WriteFinalizationError;

  constructor(
    path: string,
    phase: WriteFinalizationError['phase'],
    published: boolean,
    cause: unknown,
    cleanupError?: WriteFinalizationError
  ) {
    super('Write failed during ' + phase + ': ' + path, { cause });
    this.name = 'WriteFinalizationError';
    this.code = cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : 'ERR_FS_WRITE_FINALIZATION';
    this.path = path;
    this.phase = phase;
    this.published = published;
    if (cleanupError) this.cleanupError = cleanupError;
  }
}
