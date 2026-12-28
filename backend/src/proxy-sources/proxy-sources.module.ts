import { Module } from '@nestjs/common';
import { SpysOneClient } from './spys-one';

@Module({
  providers: [SpysOneClient],
  exports: [SpysOneClient],
})
export class ProxySourcesModule {}
