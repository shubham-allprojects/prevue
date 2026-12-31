import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SecurityTestingService } from './security.service.js';

@Module({
  imports: [PrismaModule],
  providers: [SecurityTestingService],
  exports: [SecurityTestingService],
})
export class SecurityTestingModule {}
