import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ApiTestingService } from './api-testing.service.js';

@Module({
  imports: [PrismaModule],
  providers: [ApiTestingService],
  exports: [ApiTestingService],
})
export class ApiTestingModule {}
