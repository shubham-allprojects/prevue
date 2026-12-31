import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { OpenAiAnalysisService } from './openai.service.js';
import type { FindingAnalysisResponse, ScanAnalysisResponse } from './openai.types.js';

@Controller()
export class OpenAiAnalysisController {
  constructor(private readonly analysisService: OpenAiAnalysisService) {}

  @Get('findings/:id/analysis')
  getFindingAnalysis(@Param('id') id: string): Promise<FindingAnalysisResponse> {
    return this.analysisService.getFindingAnalysis(id);
  }

  @Post('findings/:id/analysis')
  analyzeFinding(
    @Param('id') id: string,
    @Query('force') force?: string,
  ): Promise<FindingAnalysisResponse> {
    return this.analysisService.analyzeFinding(id, force === '1' || force === 'true');
  }

  @Post('scans/:scanId/analysis')
  analyzeScan(
    @Param('scanId') scanId: string,
    @Query('force') force?: string,
  ): Promise<ScanAnalysisResponse> {
    return this.analysisService.analyzeScan(scanId, force === '1' || force === 'true');
  }
}
