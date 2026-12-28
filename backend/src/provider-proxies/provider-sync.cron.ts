import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SettingsService } from '../settings/settings.service';
import { GeoNodeSyncService } from './geonode-sync.service';
import { SpysOneSyncService } from './spys-one-sync.service';

@Injectable()
export class ProviderSyncCronService {
  private readonly logger = new Logger(ProviderSyncCronService.name);
  private lastSyncAt: number | undefined;
  private inFlight = false;

  constructor(
    private readonly geoNodeSync: GeoNodeSyncService,
    private readonly spysOneSync: SpysOneSyncService,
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
      if (settings?.geonodeEnabled !== false) {
        try {
          await this.geoNodeSync.syncAll();
        } catch (err) {
          this.logger.error(
            `GeoNode sync failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      if (settings?.spysOneEnabled) {
        try {
          await this.spysOneSync.syncAll();
        } catch (err) {
          this.logger.error(
            `spys.one sync failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      this.lastSyncAt = Date.now();
    } finally {
      this.inFlight = false;
    }
  }
}
