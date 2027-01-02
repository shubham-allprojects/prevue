export function compactFailureReason(reason: string): string {
  const sentences = reason
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return [...new Set(sentences)].join(' ');
}
