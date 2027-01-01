import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApplicationsService, TargetApplicationResponse } from './applications.service.js';
import { CreateTargetApplicationDto } from './dto/create-target-application.dto.js';

@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post()
  create(@Body() dto: CreateTargetApplicationDto): Promise<TargetApplicationResponse> {
    return this.applicationsService.create(dto);
  }

  @Get()
  findAll(): Promise<TargetApplicationResponse[]> {
    return this.applicationsService.findAll();
  }
}
