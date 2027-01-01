import { IsResourceId } from './resource-id.js';

export class IdParamDto {
  @IsResourceId()
  id!: string;
}

export class ScanIdParamDto {
  @IsResourceId()
  scanId!: string;
}

export class FindingEvidenceParamsDto {
  @IsResourceId()
  id!: string;

  @IsResourceId()
  evidenceId!: string;
}
