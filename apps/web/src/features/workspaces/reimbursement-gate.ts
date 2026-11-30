/*
 * Work workspaces, Counts as and Reimbursement wait for every linked device of the owner to be on 0.5.16
 * (REIMBURSEMENT_MIN_APP_VERSION). Until then they are not offered at all, rather than shown and refused on Save (final
 * review M1); the database still refuses them, the backstop. `behind` is `devicesBehindReimbursement`, undefined while
 * it is still being read.
 */

/** Whether Work, Counts as and Reimbursement may be offered: the device list read, and none behind. */
export function reimbursementReady(behind: readonly string[] | undefined): boolean {
  return behind !== undefined && behind.length === 0;
}

/** The workspace kinds a picker offers: Work only when ready, or when it is the kind already chosen (`current`). */
export function kindsOffered<T extends string | { value: string }>(options: readonly T[], ready: boolean, current?: string | null): T[] {
  return options.filter((option) => {
    const value = typeof option === 'string' ? option : option.value;
    return value !== 'work' || ready || value === current;
  });
}
