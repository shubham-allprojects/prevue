import {
  findingFtsMatch,
  findingSearchNeedles,
  findingSearchWhere,
  normalizeFindingSearch,
  sortKnownValues,
} from './findings-list-query.js';

describe('findings list query helpers', () => {
  it('normalizes search text and adds a hyphenated needle', () => {
    expect(normalizeFindingSearch('  Html has lang  ')).toBe('Html has lang');
    expect(findingSearchNeedles('Html has lang')).toEqual(['html has lang', 'html-has-lang']);
    expect(findingSearchNeedles('MISSING')).toEqual(['missing']);
    expect(findingSearchNeedles('   ')).toEqual([]);
  });

  it('builds a search clause for titles, fingerprints and matching elements', () => {
    expect(findingSearchWhere(['missing'], ['element-1'])).toEqual({
      OR: [
        { title: { contains: 'missing' } },
        { fingerprint: { contains: 'missing' } },
        { fingerprint: { contains: 'element-1' } },
      ],
    });
    expect(findingSearchWhere([], ['element-1'])).toBeUndefined();
    expect(findingSearchWhere(['missing'], [], ['finding-1'])).toEqual({
      OR: [{ id: { in: ['finding-1'] } }],
    });
    expect(findingSearchWhere(['ab', 'missing'], [], ['finding-1'])).toEqual({
      OR: [
        { id: { in: ['finding-1'] } },
        { title: { contains: 'ab' } },
        { fingerprint: { contains: 'ab' } },
      ],
    });
    expect(findingFtsMatch(['missing', 'html-has-lang'])).toBe('"missing" OR "html-has-lang"');
    expect(findingFtsMatch(['ab'])).toBeNull();
  });

  it('returns known filter values in a stable order', () => {
    expect(
      sortKnownValues(['low', 'critical', 'low'], ['critical', 'high', 'medium', 'low']),
    ).toEqual(['critical', 'low']);
  });
});
