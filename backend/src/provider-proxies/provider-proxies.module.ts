import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ParserService } from '../scanner/parser.service';
import { SettingsModule } from '../settings/settings.module';
import { ProviderProxyEndpoint } from './provider-endpoint.entity';
import { ProviderProxy } from './provider.entity';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';
import { GeoNodeSyncService } from './geonode-sync.service';
import { ProviderSyncCronService } from './provider-sync.cron';

@Module({
  imports: [TypeOrmModule.forFeature([ProviderProxy, ProviderProxyEndpoint]), SettingsModule],
  providers: [ProvidersService, ParserService, GeoNodeSyncService, ProviderSyncCronService],
  controllers: [ProvidersController],
  exports: [ProvidersService],
})
export class ProviderProxiesModule {}
