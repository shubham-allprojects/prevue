import { IsOptional } from 'class-validator';
import { IsResourceId } from '../../common/resource-id.js';

export class RegressionQueryDto {
  @IsResourceId()
  scanId!: string;

  @IsOptional()
  @IsResourceId()
  baselineScanId?: string;
}
