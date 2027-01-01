import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CreateScanDto } from './dto/create-scan.dto.js';
import { GetScanDto, ListScansDto } from './dto/list-scans.dto.js';
import {
  ScanRetentionService,
  type RecycleBinCount,
  type RecycleBinPage,
} from './scan-retention.service.js';
import type { PaginatedScanDetails } from './scan-reads.service.js';
import { ScansService, type PaginatedScans, ScanSummary } from './scans.service.js';

@Controller('scans')
export class ScansController {
  constructor(
    private readonly scansService: ScansService,
    private readonly scanRetentionService: ScanRetentionService,
  ) {}

  @Post()
  create(@Body() dto: CreateScanDto): Promise<ScanSummary> {
    return this.scansService.create(dto);
  }

  @Get()
  findAll(@Query() query: ListScansDto): Promise<PaginatedScans> {
    return this.scansService.findAll(query);
  }

  @Get('recycle-bin')
  listRecycled(@Query() query: ListScansDto): Promise<RecycleBinPage> {
    return this.scanRetentionService.listRecycled(query);
  }

  @Get('recycle-bin/count')
  countRecycled(): Promise<RecycleBinCount> {
    return this.scanRetentionService.countRecycled();
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @Query() query: GetScanDto,
  ): Promise<PaginatedScanDetails | ScanSummary> {
    if (query.view === 'status') {
      return this.scansService.findOne(id, 'status');
    }
    return this.scansService.findDetailsPage(id, query);
  }

  @Post(':id/restore')
  restore(@Param('id') id: string): Promise<ScanSummary> {
    return this.scanRetentionService.restore(id);
  }

  @Post(':id/pause')
  pause(@Param('id') id: string): Promise<ScanSummary> {
    return this.scansService.pause(id);
  }

  @Post(':id/resume')
  resume(@Param('id') id: string): Promise<ScanSummary> {
    return this.scansService.resume(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string): Promise<ScanSummary> {
    return this.scansService.cancel(id);
  }

  @Post(':id/retry')
  retry(@Param('id') id: string): Promise<ScanSummary> {
    return this.scansService.retry(id);
  }
}
