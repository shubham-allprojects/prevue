import { Module } from '@nestjs/common';
import { InstanceLock } from '../database/instance-lock.js';
import { PrismaService } from './prisma.service.js';

@Module({
  providers: [InstanceLock, PrismaService],
  exports: [InstanceLock, PrismaService],
})
export class PrismaModule {}
