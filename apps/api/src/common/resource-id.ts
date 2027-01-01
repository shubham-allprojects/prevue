import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const MAX_RESOURCE_ID_LENGTH = 64;
export const RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function IsResourceId(): PropertyDecorator {
  return applyDecorators(
    IsString(),
    MinLength(1),
    MaxLength(MAX_RESOURCE_ID_LENGTH),
    Matches(RESOURCE_ID_PATTERN, {
      message: 'id must be a short identifier.',
    }),
  );
}
