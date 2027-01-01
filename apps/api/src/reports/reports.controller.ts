import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { ReportsService } from './reports.service.js';
import type { ScanReportResponse } from './report.types.js';

@Controller()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('scans/:scanId/report')
  getReport(@Param('scanId') scanId: string): Promise<ScanReportResponse> {
    return this.reportsService.getReport(scanId);
  }

  @Get('scans/:scanId/report.json')
  @Header('Content-Type', 'application/json; charset=utf-8')
  async downloadJson(@Param('scanId') scanId: string): Promise<StreamableFile> {
    const report = await this.reportsService.getReport(scanId);
    return new StreamableFile(Buffer.from(JSON.stringify(report, null, 2), 'utf8'), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="prevue-report-${scanId}.json"`,
    });
  }

  @Get('scans/:scanId/report.html')
  async downloadHtml(@Param('scanId') scanId: string): Promise<StreamableFile> {
    const html = await this.reportsService.getHtml(scanId);
    return new StreamableFile(Buffer.from(html, 'utf8'), {
      type: 'text/html; charset=utf-8',
      disposition: `attachment; filename="prevue-report-${scanId}.html"`,
    });
  }

  @Get('scans/:scanId/report.pdf')
  async downloadPdf(@Param('scanId') scanId: string): Promise<StreamableFile> {
    return new StreamableFile(await this.reportsService.getPdf(scanId), {
      type: 'application/pdf',
      disposition: `attachment; filename="prevue-report-${scanId}.pdf"`,
    });
  }
}
