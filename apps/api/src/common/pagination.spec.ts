import { BadRequestException } from '@nestjs/common';
import { paginateItems, resolvePagination } from './pagination.js';

describe('pagination', () => {
  it('defaults to the first page when page and limit are omitted', () => {
    expect(resolvePagination({})).toEqual({ page: 1, limit: 10, skip: 0 });
    expect(paginateItems(['a', 'b'], {})).toEqual({
      items: ['a', 'b'],
      page: 1,
      limit: 10,
      total: 2,
    });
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
