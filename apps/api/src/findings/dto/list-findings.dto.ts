import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MAX_PAGE_SIZE } from '../../common/pagination.js';
import { IsResourceId } from '../../common/resource-id.js';

export class ListFindingsDto {
  @IsOptional()
  @IsResourceId()
  scanId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsResourceId()
  applicationId?: string;

  @IsOptional()
  @IsIn(['confirmed_defect', 'potential_issue', 'untested_area'])
  classification?: string;

  @IsOptional()
  @IsIn(['critical', 'high', 'medium', 'low', 'informational'])
  severity?: string;

  @IsOptional()
  @IsIn(['open', 'resolved', 'reopened'])
  status?: string;

  @IsOptional()
  @IsIn(['browser', 'api', 'cross_layer', 'accessibility', 'performance', 'security', 'ai'])
  module?: string;

  @IsOptional()
  @IsIn(['introduced', 'persistent', 'resolved'])
  comparison?: string;

  @IsOptional()
  @IsIn(['severity', 'createdAt', 'title', 'status', 'classification'])
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';

  @IsOptional()
  @IsIn(['full', 'summary'])
  view?: 'full' | 'summary';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;
}
