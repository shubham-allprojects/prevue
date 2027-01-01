import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AppService, type HealthResponse } from './app.service.js';
import { MetricsService, type MetricsSnapshot } from './common/metrics.service.js';
import { readOpenApiDocument } from './openapi.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly metricsService: MetricsService,
  ) {}

  @Get('health')
  async getHealth(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const health = await this.appService.getHealth();
    if (health.status !== 'ok') {
      response.status(503);
    }
    return health;
  }

  @Get('metrics')
  getMetrics(): Promise<MetricsSnapshot> {
    return this.metricsService.snapshot();
  }

  @Get('openapi.json')
  getOpenApi(): unknown {
    return readOpenApiDocument();
  }

  @Get('owner')
  getOwner(): Promise<{ name: string; label: string }> {
    return this.appService.getOwner();
  }
}
