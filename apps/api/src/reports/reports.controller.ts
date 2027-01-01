import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { ScanIdParamDto } from '../common/id-params.dto.js';
import { ReportsService } from './reports.service.js';
import type { ScanReportResponse } from './report.types.js';

@Controller()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('scans/:scanId/report')
  getReport(@Param() params: ScanIdParamDto): Promise<ScanReportResponse> {
    return this.reportsService.getReport(params.scanId);
  }

  @Get('scans/:scanId/report.json')
  @Header('Content-Type', 'application/json; charset=utf-8')
  async downloadJson(@Param() params: ScanIdParamDto): Promise<StreamableFile> {
    const report = await this.reportsService.getReport(params.scanId);
    return new StreamableFile(Buffer.from(JSON.stringify(report, null, 2), 'utf8'), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="prevue-report-${params.scanId}.json"`,
    });
  }

  @Get('scans/:scanId/report.html')
  async downloadHtml(@Param() params: ScanIdParamDto): Promise<StreamableFile> {
    const html = await this.reportsService.getHtml(params.scanId);
    return new StreamableFile(Buffer.from(html, 'utf8'), {
      type: 'text/html; charset=utf-8',
      disposition: `attachment; filename="prevue-report-${params.scanId}.html"`,
    });
  }

  @Get('scans/:scanId/report.pdf')
  async downloadPdf(@Param() params: ScanIdParamDto): Promise<StreamableFile> {
    return new StreamableFile(await this.reportsService.getPdf(params.scanId), {
      type: 'application/pdf',
      disposition: `attachment; filename="prevue-report-${params.scanId}.pdf"`,
    });
  }
}
