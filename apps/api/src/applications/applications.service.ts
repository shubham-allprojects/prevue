import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateTargetApplicationDto } from './dto/create-target-application.dto.js';
import { UpdateTargetApplicationDto } from './dto/update-target-application.dto.js';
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

  async findAll(): Promise<TargetApplicationResponse[]> {
    return this.prisma.targetApplication.findMany({
      orderBy: { createdAt: 'desc' },
    });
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

  async update(id: string, dto: UpdateTargetApplicationDto): Promise<TargetApplicationResponse> {
    if (dto.name === undefined && dto.baseUrl === undefined && dto.apiBaseUrl === undefined) {
      throw new BadRequestException('At least one field must be provided.');
    }

    const current = await this.findOne(id);
    const data: Prisma.TargetApplicationUpdateInput = {};
    if (dto.name !== undefined) {
      data.name = dto.name;
    }
    if (dto.baseUrl !== undefined) {
      data.baseUrl = await this.validateUrl(dto.baseUrl, 'baseUrl');
      await this.assertBaseUrlAvailable(data.baseUrl, id);
    }
    if (dto.apiBaseUrl !== undefined) {
      data.apiBaseUrl =
        dto.apiBaseUrl === null ? null : await this.validateUrl(dto.apiBaseUrl, 'apiBaseUrl');
    }
    this.assertCompatibleApiBaseUrl(
      typeof data.baseUrl === 'string' ? data.baseUrl : current.baseUrl,
      data.apiBaseUrl === undefined ? current.apiBaseUrl : (data.apiBaseUrl as string | null),
    );

    try {
      return await this.prisma.targetApplication.update({
        where: { id },
        data,
      });
    } catch (error) {
      this.rethrowKnownWriteError(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);

    const scanCount = await this.prisma.scan.count({
      where: { targetApplicationId: id },
    });
    if (scanCount > 0) {
      throw new ConflictException(
        'Target application cannot be deleted while scans exist.',
      );
    }

    try {
      await this.prisma.targetApplication.delete({
        where: { id },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new ConflictException('Target application cannot be deleted while scans exist.');
      }
      throw error;
    }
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

  private async assertBaseUrlAvailable(baseUrl: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.targetApplication.findUnique({
      where: { baseUrl },
    });
    if (existing !== null && existing.id !== excludeId) {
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
