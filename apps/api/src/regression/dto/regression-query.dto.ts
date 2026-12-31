import { IsOptional, IsString, MinLength } from 'class-validator';

export class RegressionQueryDto {
  @IsString()
  @MinLength(1)
  scanId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  baselineScanId?: string;
}
