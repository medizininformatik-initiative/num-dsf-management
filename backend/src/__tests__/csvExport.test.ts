/**
 * csvExport.test.ts – unit tests for the CSV serialiser (quoting, injection guard, BOM, CRLF)
 * Dependencies: lib/csvExport
 */
import { csvCell, toCsv } from '../lib/csvExport';

describe('csvCell', () => {
  it('leaves plain values untouched', () => {
    expect(csvCell('ukm.de')).toBe('ukm.de');
  });
  it('quotes fields with comma, quote, CR or LF and doubles inner quotes', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('a\nb')).toBe('"a\nb"');
    expect(csvCell('a\rb')).toBe('"a\rb"');
  });
  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])('prefixes %j with an apostrophe', (v) => {
    expect(csvCell(v).replace(/^"/, '').startsWith("'")).toBe(true);
  });
  it('guards and quotes when both apply', () => {
    expect(csvCell('=A,B')).toBe('"\'=A,B"');
  });
});

describe('toCsv', () => {
  it('starts with a BOM, uses CRLF and writes the header row', () => {
    const out = toCsv(['A', 'B'], [['1', 'Müller, Uni']]);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe('A,B\r\n1,"Müller, Uni"\r\n');
  });
  it('emits only the header for no rows', () => {
    expect(toCsv(['A'], []).slice(1)).toBe('A\r\n');
  });
});
