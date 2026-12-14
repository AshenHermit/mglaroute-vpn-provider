import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScanHistory } from './scan-history.entity';
import { ProfileServiceResult } from './profile-service-result.entity';
import { AnycastScore } from './anycast-scores.entity';
import { Subscription } from '../subscriptions/subscription.entity';
import { Profile } from '../profiles/profile.entity';
import { OnlineService } from '../online-services/online-service.entity';
import { ParserService } from './parser.service';
import { LatencyService } from './latency.service';
import { ReachabilityService } from './reachability.service';
import { AnycastService } from './anycast.service';
import { ScannerService } from './scanner.service';
import { CronService } from './cron.service';
import { XrayDelayService } from './xray-delay.service';
import { ServiceCheckService } from './service-check.service';
import { ScannerController } from './scanner.controller';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { SettingsModule } from '../settings/settings.module';
import { OnlineServicesModule } from '../online-services/online-services.module';
import { HttpModule } from '../common/http/http.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([ScanHistory, ProfileServiceResult, AnycastScore, Subscription, Profile, OnlineService]),
    SubscriptionsModule,
    ProfilesModule,
    SettingsModule,
    OnlineServicesModule,
    HttpModule,
  ],
  controllers: [ScannerController],
  providers: [
    ParserService,
    LatencyService,
    ReachabilityService,
    AnycastService,
    ScannerService,
    CronService,
    XrayDelayService,
    ServiceCheckService,
  ],
  exports: [ScannerService, ParserService],
})
export class ScannerModule {}