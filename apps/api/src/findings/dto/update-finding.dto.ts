import { IsIn } from 'class-validator';

export class UpdateFindingDto {
  @IsIn(['open', 'resolved', 'reopened'])
  status!: 'open' | 'resolved' | 'reopened';
}
