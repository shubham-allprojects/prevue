import { Module } from '@nestjs/common';
import { FindingsModule } from '../findings/findings.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RegressionController } from './regression.controller.js';
import { RegressionTestingService } from './regression.service.js';

@Module({
  imports: [PrismaModule, FindingsModule],
  controllers: [RegressionController],
  providers: [RegressionTestingService],
  exports: [RegressionTestingService],
})
export class RegressionModule {}
