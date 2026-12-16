import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ParserService } from '../scanner/parser.service';
import { ProviderProxyEndpoint } from './provider-endpoint.entity';
import { ProviderProxy } from './provider.entity';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [TypeOrmModule.forFeature([ProviderProxy, ProviderProxyEndpoint])],
  providers: [ProvidersService, ParserService],
  controllers: [ProvidersController],
  exports: [ProvidersService],
})
export class ProviderProxiesModule {}
