import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: PrismaService,
          useValue: {
            appIdentity: {
              findUnique: async () => ({ id: 'prevue', ownerName: 'Shubham Parab' }),
            },
          },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('health', () => {
    it('should return ok status', () => {
      expect(appController.getHealth()).toEqual({
        status: 'ok',
        service: 'prevue-api',
      });
    });
  });

  describe('owner', () => {
    it('should return the stored owner identity', async () => {
      await expect(appController.getOwner()).resolves.toEqual({
        name: 'Shubham Parab',
        label: 'Owner: Shubham Parab',
      });
    });
  });
});
