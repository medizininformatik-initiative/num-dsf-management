/**
 * csvExport.ts – pure CSV serialiser (RFC 4180) with spreadsheet formula-injection guard
 * Output: UTF-8 BOM (so Excel reads umlauts), comma separator, CRLF line endings.
 * Dependencies: none
 */

const BOM = '﻿';
const FORMULA_START = /^[=+\-@\t\r]/;

/** Neutralise cells a spreadsheet would interpret as a formula, then quote per RFC 4180. */
export function csvCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(header: string[], rows: string[][]): string {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}
