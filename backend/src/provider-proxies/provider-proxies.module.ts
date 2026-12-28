import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ParserService } from '../scanner/parser.service';
import { SettingsModule } from '../settings/settings.module';
import { ProxySourcesModule } from '../proxy-sources/proxy-sources.module';
import { ProviderProxyEndpoint } from './provider-endpoint.entity';
import { ProviderProxy } from './provider.entity';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';
import { GeoNodeSyncService } from './geonode-sync.service';
import { SpysOneSyncService } from './spys-one-sync.service';
import { ProviderSyncCronService } from './provider-sync.cron';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProviderProxy, ProviderProxyEndpoint]),
    SettingsModule,
    ProxySourcesModule,
  ],
  providers: [
    ProvidersService,
    ParserService,
    GeoNodeSyncService,
    SpysOneSyncService,
    ProviderSyncCronService,
  ],
  controllers: [ProvidersController],
  exports: [ProvidersService],
})
export class ProviderProxiesModule {}
