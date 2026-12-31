import { IsString } from 'class-validator';

export class FindingFilterOptionsDto {
  @IsString()
  scanId!: string;
}
