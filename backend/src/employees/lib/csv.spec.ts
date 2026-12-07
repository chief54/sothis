import { parseCsv, parseCsvToObjects } from './csv';

describe('parseCsv', () => {
  it('splits plain comma-separated rows', () => {
    expect(parseCsv('a,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('handles quoted fields with embedded commas and escaped quotes', () => {
    expect(parseCsv('name,note\n"Doe, Jane","She said ""hi"""')).toEqual([
      ['name', 'note'],
      ['Doe, Jane', 'She said "hi"'],
    ]);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('ignores trailing blank lines', () => {
    expect(parseCsv('a,b\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('parseCsvToObjects', () => {
  it('maps rows to header-keyed objects', () => {
    expect(parseCsvToObjects('firstName,lastName\nJane,Doe\nJohn,Smith')).toEqual([
      { firstName: 'Jane', lastName: 'Doe' },
      { firstName: 'John', lastName: 'Smith' },
    ]);
  });

  it('returns an empty array for empty input', () => {
    expect(parseCsvToObjects('')).toEqual([]);
  });
});
