import { BadRequestException } from '@nestjs/common';
import { paginateItems, resolvePagination, wantsPagination } from './pagination.js';

describe('pagination', () => {
  it('keeps unpaginated requests unchanged', () => {
    expect(wantsPagination({})).toBe(false);
    expect(paginateItems(['a', 'b'], {})).toEqual(['a', 'b']);
  });

  it('returns a page of items with totals', () => {
    expect(paginateItems(['a', 'b', 'c'], { page: 2, limit: 2 })).toEqual({
      items: ['c'],
      page: 2,
      limit: 2,
      total: 3,
    });
  });

  it('rejects invalid page and limit values', () => {
    expect(() => resolvePagination({ page: 0, limit: 10 })).toThrow(BadRequestException);
    expect(() => resolvePagination({ page: 1, limit: 101 })).toThrow(BadRequestException);
  });
});
