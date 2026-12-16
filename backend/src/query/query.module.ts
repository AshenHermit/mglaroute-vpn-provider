import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Profile } from '../profiles/profile.entity';
import { AnycastScore } from '../scanner/anycast-scores.entity';
import { ProfileServiceResult } from '../scanner/profile-service-result.entity';
import { ProfileProviderResult } from '../scanner/profile-provider-result.entity';
import { ProfileProviderServiceResult } from '../scanner/profile-provider-service-result.entity';
import { ScannerSettings } from '../settings/settings.entity';
import { ProviderProxiesModule } from '../provider-proxies/provider-proxies.module';
import { QueryService } from './query.service';
import { QueryController } from './query.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Profile,
      AnycastScore,
      ScannerSettings,
      ProfileServiceResult,
      ProfileProviderResult,
      ProfileProviderServiceResult,
    ]),
    ProviderProxiesModule,
  ],
  controllers: [QueryController],
  providers: [QueryService],
  exports: [QueryService],
})
export class QueryModule {}