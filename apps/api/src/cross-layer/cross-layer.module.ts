import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CrossLayerService } from './cross-layer.service.js';

@Module({
  imports: [PrismaModule],
  providers: [CrossLayerService],
  exports: [CrossLayerService],
})
export class CrossLayerModule {}
