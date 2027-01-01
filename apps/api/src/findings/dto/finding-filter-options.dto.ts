import { IsResourceId } from '../../common/resource-id.js';

export class FindingFilterOptionsDto {
  @IsResourceId()
  scanId!: string;
}
