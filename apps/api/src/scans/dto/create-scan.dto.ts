import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { IsResourceId } from '../../common/resource-id.js';

export class CreateScanDto {
  @IsResourceId()
  applicationId!: string;

  @IsOptional()
  @IsIn(['standard', 'ai_advanced'])
  mode?: 'standard' | 'ai_advanced';

  @IsOptional()
  @IsIn(['chromium', 'firefox', 'webkit'])
  browser?: 'chromium' | 'firefox' | 'webkit';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxPages?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  maxDepth?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(60000)
  navigationTimeoutMs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5000)
  @Max(300000)
  executionTimeoutMs?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  openApiUrl?: string;

  @IsOptional()
  @IsResourceId()
  parentScanId?: string;
}
