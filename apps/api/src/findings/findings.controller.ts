import { Body, Controller, Get, Param, Patch, Query, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { FindingFilterOptionsDto } from './dto/finding-filter-options.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import { UpdateFindingDto } from './dto/update-finding.dto.js';
import type { PaginatedResult } from '../common/pagination.js';
import {
  FindingsService,
  type FindingFilterOptions,
  type FindingResponse,
  type FindingSummaryResponse,
} from './findings.service.js';

@Controller('findings')
export class FindingsController {
  constructor(private readonly findingsService: FindingsService) {}

  @Get()
  findAll(
    @Query() query: ListFindingsDto,
  ): Promise<
    Array<FindingResponse | FindingSummaryResponse> | PaginatedResult<FindingResponse | FindingSummaryResponse>
  > {
    return this.findingsService.list(query);
  }

  @Get('filter-options')
  filterOptions(@Query() query: FindingFilterOptionsDto): Promise<FindingFilterOptions> {
    return this.findingsService.filterOptions(query.scanId);
  }

  @Get('compare')
  compare(@Query() query: CompareFindingsDto): Promise<{
    scanId: string;
    baselineScanId: string;
    introduced: FindingResponse[];
    persistent: FindingResponse[];
    resolved: FindingResponse[];
    reopened: FindingResponse[];
  }> {
    return this.findingsService.compare(query);
  }

  @Get(':id/evidence/:evidenceId/file')
  async getEvidenceFile(
    @Param('id') id: string,
    @Param('evidenceId') evidenceId: string,
    @Query('download') download?: string,
  ): Promise<StreamableFile> {
    const file = await this.findingsService.getEvidenceFile(id, evidenceId);
    const safeName = file.fileName.replaceAll(/["\r\n]/g, '_');
    const asAttachment = download === '1' || download === 'true';
    return new StreamableFile(createReadStream(file.absolutePath), {
      type: file.contentType,
      length: file.byteSize,
      disposition: `${asAttachment ? 'attachment' : 'inline'}; filename="${safeName}"`,
    });
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<FindingResponse> {
    return this.findingsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateFindingDto): Promise<FindingResponse> {
    return this.findingsService.update(id, dto);
  }
}
