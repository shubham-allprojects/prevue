import { readPort } from './port.js';

describe('readPort', () => {
  it('defaults to 3101 when PORT is omitted', () => {
    expect(readPort(undefined)).toBe(3101);
    expect(readPort('')).toBe(3101);
  });

  it('accepts an integer port in range', () => {
    expect(readPort('3101')).toBe(3101);
    expect(readPort('1')).toBe(1);
    expect(readPort('65535')).toBe(65535);
  });

  it.each(['0', '65536', '3101.5', 'abc', '-1', '3101abc'])('rejects %s', (value) => {
    expect(() => readPort(value)).toThrow('PORT must be an integer between 1 and 65535.');
  });
});
