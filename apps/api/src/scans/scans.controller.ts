import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CreateScanDto } from './dto/create-scan.dto.js';
import { ScansService, ScanDetails, ScanSummary } from './scans.service.js';

@Controller('scans')
export class ScansController {
  constructor(private readonly scansService: ScansService) {}

  @Post()
  create(@Body() dto: CreateScanDto): Promise<ScanDetails> {
    return this.scansService.create(dto);
  }

  @Get()
  findAll(@Query('applicationId') applicationId?: string): Promise<ScanSummary[]> {
    return this.scansService.findAll(applicationId);
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.findOne(id);
  }

  @Post(':id/pause')
  pause(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.pause(id);
  }

  @Post(':id/resume')
  resume(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.resume(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.cancel(id);
  }
}
