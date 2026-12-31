import { BadRequestException } from '@nestjs/common';

export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 100;

export type PageQuery = {
  page?: number;
  limit?: number;
};

export type PaginatedResult<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};

export function wantsPagination(query: PageQuery): boolean {
  return query.page !== undefined || query.limit !== undefined;
}

export function resolvePagination(query: PageQuery): { page: number; limit: number; skip: number } {
  const page = query.page ?? 1;
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(page) || page < 1) {
    throw new BadRequestException('page must be an integer greater than or equal to 1.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new BadRequestException(`limit must be an integer between 1 and ${MAX_PAGE_SIZE}.`);
  }
  return { page, limit, skip: (page - 1) * limit };
}

export function paginateItems<T>(items: T[], query: PageQuery): T[] | PaginatedResult<T> {
  if (!wantsPagination(query)) {
    return items;
  }
  const { page, limit, skip } = resolvePagination(query);
  return {
    items: items.slice(skip, skip + limit),
    page,
    limit,
    total: items.length,
  };
}
