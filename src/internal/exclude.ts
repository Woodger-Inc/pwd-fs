import path from 'node:path';

export function exclusionPatterns(exclude: readonly string[] = []) {
  if (!Array.isArray(exclude)) throw new TypeError('exclude must be an array of glob patterns');
  return Array.from(exclude, (pattern: unknown) => {
    if (typeof pattern !== 'string') throw new TypeError('Each exclusion pattern must be a string');
    return pattern;
  });
}

// The starting directory is the base for both walking and copying.
// Only copies consider the source itself, which can also be a single file.
export function exclusions(root: string, exclude?: readonly string[]) {
  const patterns = exclusionPatterns(exclude);
  return (file: string) => {
    if (!patterns.length) return false;
    const relative = path.relative(root, file) || path.basename(file);
    return patterns.some(pattern => path.matchesGlob(relative, pattern));
  };
}
