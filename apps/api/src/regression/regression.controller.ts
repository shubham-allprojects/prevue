import { Controller, Get, Query } from '@nestjs/common';
import { RegressionQueryDto } from './dto/regression-query.dto.js';
import { RegressionTestingService, type RegressionSummary } from './regression.service.js';

@Controller()
export class RegressionController {
  constructor(private readonly regressionService: RegressionTestingService) {}

  @Get('regressions/summary')
  getSummary(@Query() query: RegressionQueryDto): Promise<RegressionSummary> {
    return this.regressionService.getSummary(query);
  }
}
