import { IsOptional } from 'class-validator';
import { IsResourceId } from '../../common/resource-id.js';

export class CompareFindingsDto {
  @IsResourceId()
  scanId!: string;

  @IsOptional()
  @IsResourceId()
  baselineScanId?: string;
}
