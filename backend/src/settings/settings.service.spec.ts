import { Repository } from 'typeorm';
import { SettingsService } from './settings.service';
import { ScannerSettings } from './settings.entity';

describe('SettingsService', () => {
  it('creates the singleton with provider sync and freshness defaults', async () => {
    const repository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((value) => value),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const service = new SettingsService(repository as unknown as Repository<ScannerSettings>);

    await service.onModuleInit();

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        geonodeSyncIntervalSeconds: 3600,
        providerResultExpirationSeconds: 900,
        scanTimeoutSeconds: 1800,
        maxProfilesPerScan: 500,
      }),
    );
  });
});
