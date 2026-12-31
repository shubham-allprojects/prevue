import { Module } from '@nestjs/common';
import { PlaywrightSession } from './playwright-session.js';

@Module({
  providers: [PlaywrightSession],
  exports: [PlaywrightSession],
})
export class BrowserModule {}
