import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service.js';

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  getHealth(): { status: string; service: string } {
    return {
      status: 'ok',
      service: 'prevue-api',
    };
  }

  async getOwner(): Promise<{ name: string; label: string }> {
    const identity = await this.prisma.appIdentity.findUnique({ where: { id: 'prevue' } });
    const name = identity?.ownerName ?? 'Shubham Parab';
    return {
      name,
      label: `Owner: ${name}`,
    };
  }
}
