import { IsIn, IsOptional, IsString } from 'class-validator';

export class ListFindingsDto {
  @IsOptional()
  @IsString()
  scanId?: string;

  @IsOptional()
  @IsString()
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
  @IsIn(['browser', 'api', 'cross_layer', 'accessibility', 'performance', 'security'])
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
}
