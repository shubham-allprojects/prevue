import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolvePagination, type PaginatedResult } from '../common/pagination.js';
import { CreateTargetApplicationDto } from './dto/create-target-application.dto.js';
import type { ListApplicationsDto } from './dto/list-applications.dto.js';
import {
  isLoopbackHostname,
  normalizeAndValidateTargetUrl,
  TargetUrlValidationError,
} from './target-url.js';

export type TargetApplicationResponse = {
  id: string;
  name: string;
  baseUrl: string;
  apiBaseUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class ApplicationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateTargetApplicationDto): Promise<TargetApplicationResponse> {
    const baseUrl = await this.validateUrl(dto.baseUrl, 'baseUrl');
    const apiBaseUrl =
      dto.apiBaseUrl === undefined ? null : await this.validateUrl(dto.apiBaseUrl, 'apiBaseUrl');
    this.assertCompatibleApiBaseUrl(baseUrl, apiBaseUrl);

    await this.assertBaseUrlAvailable(baseUrl);

    try {
      return await this.prisma.targetApplication.create({
        data: {
          name: dto.name,
          baseUrl,
          apiBaseUrl,
        },
      });
    } catch (error) {
      this.rethrowKnownWriteError(error);
    }
  }

  async findAll(
    query: ListApplicationsDto = {},
  ): Promise<PaginatedResult<TargetApplicationResponse>> {
    const { page, limit, skip } = resolvePagination(query);
    const [total, items] = await Promise.all([
      this.prisma.targetApplication.count(),
      this.prisma.targetApplication.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);
    return { items, page, limit, total };
  }

  async findOne(id: string): Promise<TargetApplicationResponse> {
    const application = await this.prisma.targetApplication.findUnique({
      where: { id },
    });
    if (application === null) {
      throw new NotFoundException(`Target application ${id} was not found.`);
    }
    return application;
  }

  private assertCompatibleApiBaseUrl(baseUrl: string, apiBaseUrl: string | null): void {
    if (apiBaseUrl === null) {
      return;
    }

    const baseIsLoopback = isLoopbackHostname(new URL(baseUrl).hostname);
    const apiIsLoopback = isLoopbackHostname(new URL(apiBaseUrl).hostname);
    if (baseIsLoopback !== apiIsLoopback) {
      throw new BadRequestException(
        'apiBaseUrl must use the same local or public network scope as baseUrl.',
      );
    }
  }

  private async validateUrl(value: string, field: string): Promise<string> {
    try {
      return await normalizeAndValidateTargetUrl(value);
    } catch (error) {
      if (error instanceof TargetUrlValidationError) {
        throw new BadRequestException(`${field}: ${error.message}`);
      }
      throw error;
    }
  }

  private async assertBaseUrlAvailable(baseUrl: string): Promise<void> {
    const existing = await this.prisma.targetApplication.findUnique({
      where: { baseUrl },
    });
    if (existing !== null) {
      throw new ConflictException('A target application with this base URL already exists.');
    }
  }

  private rethrowKnownWriteError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('A target application with this base URL already exists.');
    }
    throw error;
  }
}
