export function findMatchingFinding(
  candidate: { title: string; affectedUrl: string; actualBehavior: string },
  existing: Array<{
    id?: string;
    title: string;
    fingerprint: string;
    affectedUrl: string | null;
    actualBehavior?: string;
  }>,
): (typeof existing)[number] | null {
  const candidateTokens = tokens(`${candidate.title} ${candidate.actualBehavior}`);
  for (const finding of existing) {
    const sameUrl =
      finding.affectedUrl !== null &&
      candidate.affectedUrl.length > 0 &&
      stripHash(finding.affectedUrl) === stripHash(candidate.affectedUrl);
    const overlap = jaccard(
      candidateTokens,
      tokens(`${finding.title} ${finding.actualBehavior ?? ''} ${finding.fingerprint}`),
    );
    if (sameUrl && overlap >= 0.35) {
      return finding;
    }
    if (finding.fingerprint.includes(stripHash(candidate.affectedUrl)) && overlap >= 0.25) {
      return finding;
    }
    const formRelated =
      /invalid|accepts|email/i.test(`${candidate.title} ${candidate.actualBehavior}`) &&
      /required_validation|invalid email|accepts invalid|form/i.test(
        `${finding.fingerprint} ${finding.title} ${finding.actualBehavior ?? ''}`,
      );
    if (sameUrl && formRelated) {
      return finding;
    }
  }
  return null;
}

export function isDuplicateFinding(
  candidate: { title: string; affectedUrl: string; actualBehavior: string },
  existing: Array<{ title: string; fingerprint: string; affectedUrl: string | null }>,
): boolean {
  return findMatchingFinding(candidate, existing) !== null;
}

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 2),
  );
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) {
      intersection += 1;
    }
  }
  return intersection / (left.size + right.size - intersection);
}

function stripHash(url: string): string {
  return url.split('#')[0] ?? url;
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return slug.length > 0 ? slug : 'finding';
}
