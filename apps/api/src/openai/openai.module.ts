import { Module } from '@nestjs/common';
import { FindingsModule } from '../findings/findings.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OpenAiAnalysisController } from './openai.controller.js';
import { OpenAiAnalysisService } from './openai.service.js';

@Module({
  imports: [PrismaModule, FindingsModule],
  controllers: [OpenAiAnalysisController],
  providers: [OpenAiAnalysisService],
  exports: [OpenAiAnalysisService],
})
export class OpenAiAnalysisModule {}
