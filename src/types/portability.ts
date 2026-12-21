/** A name that may fail or collide when a tree moves to a different filesystem. */
export type PortabilityIssue = {
  /** Native path relative to the selected directory. */
  readonly path: string;
} & (
  | { readonly type: 'case-collision'; readonly conflictsWith: string }
  | { readonly type: 'reserved-name' | 'invalid-character' | 'trailing-dot' | 'trailing-space' }
);
