import { Controller, Get, Param, Query, StreamableFile } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { FindingEvidenceParamsDto, IdParamDto } from '../common/id-params.dto.js';
import { FindingFilterOptionsDto } from './dto/finding-filter-options.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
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
  ): Promise<PaginatedResult<FindingResponse | FindingSummaryResponse>> {
    return this.findingsService.list(query);
  }

  @Get('filter-options')
  filterOptions(@Query() query: FindingFilterOptionsDto): Promise<FindingFilterOptions> {
    return this.findingsService.filterOptions(query.scanId);
  }

  @Get(':id/evidence/:evidenceId/file')
  async getEvidenceFile(
    @Param() params: FindingEvidenceParamsDto,
    @Query('download') download?: string,
  ): Promise<StreamableFile> {
    const file = await this.findingsService.getEvidenceFile(params.id, params.evidenceId);
    const safeName = file.fileName.replaceAll(/["\r\n]/g, '_');
    const asAttachment = download === '1' || download === 'true';
    return new StreamableFile(createReadStream(file.absolutePath), {
      type: file.contentType,
      length: file.byteSize,
      disposition: `${asAttachment ? 'attachment' : 'inline'}; filename="${safeName}"`,
    });
  }

  @Get(':id')
  findOne(@Param() params: IdParamDto): Promise<FindingResponse> {
    return this.findingsService.findOne(params.id);
  }
}
