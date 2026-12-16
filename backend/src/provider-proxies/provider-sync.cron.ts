import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SettingsService } from '../settings/settings.service';
import { GeoNodeSyncService } from './geonode-sync.service';

@Injectable()
export class ProviderSyncCronService {
  private readonly logger = new Logger(ProviderSyncCronService.name);
  private lastSyncAt: number | undefined;
  private inFlight = false;

  constructor(
    private readonly geoNodeSync: GeoNodeSyncService,
    private readonly settingsService: SettingsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleCron(): Promise<void> {
    if (this.inFlight) return;
    const settings = await this.settingsService.getSettings();
    const intervalSeconds = settings?.geonodeSyncIntervalSeconds ?? 3600;
    const intervalMs = intervalSeconds > 0 ? intervalSeconds * 1000 : 3600000;
    const now = Date.now();
    if (this.lastSyncAt !== undefined && now - this.lastSyncAt < intervalMs) return;
    this.inFlight = true;
    try {
      await this.geoNodeSync.syncAll();
      this.lastSyncAt = Date.now();
    } finally {
      this.inFlight = false;
    }
  }
}
