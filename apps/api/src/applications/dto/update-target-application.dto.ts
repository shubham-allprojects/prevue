import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { hasNoControlCharacters } from '../name-validation.js';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateTargetApplicationDto {
  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @ValidateBy({
    name: 'hasNoControlCharacters',
    validator: {
      validate: hasNoControlCharacters,
      defaultMessage: () => 'name must not contain control characters',
    },
  })
  name?: string;

  @Transform(({ value }) => trimString(value))
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  baseUrl?: string;

  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(2048)
  apiBaseUrl?: string | null;
}
