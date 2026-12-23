/**
 * exactAddress.ts – Exact comparison of a stored e-mail address with a given one.
 * The database collation ignores accents, so a row selected by address is only
 * that address's row when this check holds.
 * Dependencies: none
 */

/** True when `stored` is exactly `normalized` (already trimmed, lower-case). */
export function isExactAddress(stored: string, normalized: string): boolean {
  return stored.trim().toLowerCase() === normalized;
}
