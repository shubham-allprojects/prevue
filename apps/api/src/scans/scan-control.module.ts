import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ScanControl } from './scan-control.js';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [ScanControl],
  exports: [ScanControl],
})
export class ScanControlModule {}
