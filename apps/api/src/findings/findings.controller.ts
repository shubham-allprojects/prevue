import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { CompareFindingsDto } from './dto/compare-findings.dto.js';
import { ListFindingsDto } from './dto/list-findings.dto.js';
import { UpdateFindingDto } from './dto/update-finding.dto.js';
import { FindingsService, type FindingResponse } from './findings.service.js';

@Controller('findings')
export class FindingsController {
  constructor(private readonly findingsService: FindingsService) {}

  @Get()
  findAll(@Query() query: ListFindingsDto): Promise<FindingResponse[]> {
    return this.findingsService.findAll(query);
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

  @Get(':id')
  findOne(@Param('id') id: string): Promise<FindingResponse> {
    return this.findingsService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateFindingDto): Promise<FindingResponse> {
    return this.findingsService.update(id, dto);
  }
}
