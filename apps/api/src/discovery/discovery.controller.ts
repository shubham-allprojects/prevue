import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { StartDiscoveryDto } from './dto/start-discovery.dto.js';
import { ScansService, ScanDetails } from '../scans/scans.service.js';

@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly scansService: ScansService) {}

  @Post()
  start(@Body() dto: StartDiscoveryDto): Promise<ScanDetails> {
    return this.scansService.create(dto);
  }

  @Get(':id')
  findOne(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.findOne(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string): Promise<ScanDetails> {
    return this.scansService.cancel(id);
  }
}
