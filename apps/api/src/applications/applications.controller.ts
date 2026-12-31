import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApplicationsService, TargetApplicationResponse } from './applications.service.js';
import { CreateTargetApplicationDto } from './dto/create-target-application.dto.js';
import { UpdateTargetApplicationDto } from './dto/update-target-application.dto.js';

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

  @Get(':id')
  findOne(@Param('id') id: string): Promise<TargetApplicationResponse> {
    return this.applicationsService.findOne(id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTargetApplicationDto,
  ): Promise<TargetApplicationResponse> {
    return this.applicationsService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.applicationsService.remove(id);
  }
}
