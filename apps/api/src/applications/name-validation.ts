export function hasNoControlCharacters(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      return false;
    }
  }

  return true;
}
