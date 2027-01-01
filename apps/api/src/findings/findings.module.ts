import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FindingsController } from './findings.controller.js';
import { FindingsQueryService } from './findings-query.service.js';
import { FindingsResponseService } from './findings-response.service.js';
import { FindingsService } from './findings.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [FindingsController],
  providers: [FindingsResponseService, FindingsQueryService, FindingsService],
  exports: [FindingsService],
})
export class FindingsModule {}
