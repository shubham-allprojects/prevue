import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import type { PaginatedResult } from '../common/pagination.js';
import { ApplicationsService, TargetApplicationResponse } from './applications.service.js';
import { CreateTargetApplicationDto } from './dto/create-target-application.dto.js';
import { ListApplicationsDto } from './dto/list-applications.dto.js';

@Controller('applications')
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post()
  create(@Body() dto: CreateTargetApplicationDto): Promise<TargetApplicationResponse> {
    return this.applicationsService.create(dto);
  }

  @Get()
  findAll(
    @Query() query: ListApplicationsDto,
  ): Promise<PaginatedResult<TargetApplicationResponse>> {
    return this.applicationsService.findAll(query);
  }
}
