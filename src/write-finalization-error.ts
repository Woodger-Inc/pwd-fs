/** A failed final step of a write. Check published before deciding whether to retry. */
export class WriteFinalizationError extends Error {
  readonly code: string;
  readonly path: string;
  readonly phase: 'cleanup';
  readonly published: boolean;

  constructor(path: string, phase: WriteFinalizationError['phase'], published: boolean, cause: unknown) {
    super('Write failed during ' + phase + ': ' + path, { cause });
    this.name = 'WriteFinalizationError';
    this.code = cause instanceof Error && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : 'ERR_FS_WRITE_FINALIZATION';
    this.path = path;
    this.phase = phase;
    this.published = published;
  }
}
