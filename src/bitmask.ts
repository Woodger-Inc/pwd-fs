/**
 * Module permission mask normalization helper for public stat-derived mode values.
 *
 * Allowed here:
 * - extracting standard rwxrwxrwx permission bits;
 * - rejecting non-number input before bit operations;
 * - staying independent from filesystem reads and platform state.
 *
 * This file must not contain path resolution, filesystem access, or wrapper method wiring.
 */

/**
 * Extract the nine rwx permission bits from a numeric file mode.
 *
 * @param mode A mode such as `stats.mode` from `stat` or `lstat`.
 * @returns The permission bits, excluding the file type and special bits.
 * @throws TypeError if the argument is not a number.
 * @example
 * bitmask(0o100640) // 0o640
 */
export function bitmask(mode: number): number {
  if (typeof mode !== 'number') {
    throw new TypeError(`Expected 'number', got '${typeof mode}'`);
  }

  const permissions: number[] = [
    0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001
  ];

  return permissions.reduce((umask, flag) => {
    return (mode & flag) ? umask + flag : umask;
  }, 0);
}
