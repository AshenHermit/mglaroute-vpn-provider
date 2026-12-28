import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSettingsDto } from './dto/update-settings.dto';

describe('UpdateSettingsDto', () => {
  it('accepts canonical settings keys', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { intervalSeconds: 600, enabled: true });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects frontend-only keys under whitelist validation', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { scanIntervalMinutes: 5 } as any);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.some((error) => error.property === 'scanIntervalMinutes')).toBe(true);
  });

  it('accepts serviceCheckExpirationSeconds', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { serviceCheckExpirationSeconds: 7200 });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors).toHaveLength(0);
  });

  it('accepts provider sync and freshness settings', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      geonodeSyncIntervalSeconds: 7200,
      providerResultExpirationSeconds: 1800,
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors).toHaveLength(0);
  });

  it('rejects geonodeSyncIntervalSeconds below 60', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { geonodeSyncIntervalSeconds: 59 });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.some((error) => error.property === 'geonodeSyncIntervalSeconds')).toBe(true);
  });

  it('rejects providerResultExpirationSeconds of 0', async () => {
    const dto = plainToInstance(UpdateSettingsDto, { providerResultExpirationSeconds: 0 });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.some((error) => error.property === 'providerResultExpirationSeconds')).toBe(true);
  });

  it('accepts scanner control limits', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      scanTimeoutSeconds: 1800,
      maxProfilesPerScan: 500,
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors).toHaveLength(0);
  });

  it('rejects scanner control limits outside their bounds', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      scanTimeoutSeconds: 59,
      maxProfilesPerScan: 0,
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['scanTimeoutSeconds', 'maxProfilesPerScan']),
    );
  });

  it('accepts spysOneEnabled, spysOneCountries and spysOneXpp', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      spysOneEnabled: true,
      spysOneCountries: 'RU,US,DE',
      spysOneXpp: 2,
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors).toHaveLength(0);
  });

  it('rejects spysOneXpp outside 0..5 or non-integer', async () => {
    for (const value of [-1, 6, 1.5]) {
      const dto = plainToInstance(UpdateSettingsDto, { spysOneXpp: value });
      const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
      expect(errors.some((error) => error.property === 'spysOneXpp')).toBe(true);
    }
  });

  it('accepts empty spysOneCountries and rejects invalid country codes', async () => {
    const empty = plainToInstance(UpdateSettingsDto, { spysOneCountries: '' });
    expect(await validate(empty, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);

    const invalid = plainToInstance(UpdateSettingsDto, { spysOneCountries: 'RU,usa,123' });
    const errors = await validate(invalid, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.some((error) => error.property === 'spysOneCountries')).toBe(true);
  });

  it('accepts GeoNode source selection settings', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      geonodeEnabled: false,
      geonodeCountries: 'RU,DE',
      geonodeLimit: 200,
    });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);

    const empty = plainToInstance(UpdateSettingsDto, { geonodeCountries: '', geonodeLimit: 1 });
    expect(await validate(empty, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
  });

  it('rejects invalid geonodeCountries and out-of-range geonodeLimit', async () => {
    const invalid = plainToInstance(UpdateSettingsDto, {
      geonodeCountries: 'ru,123',
      geonodeLimit: 501,
    });
    const errors = await validate(invalid, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['geonodeCountries', 'geonodeLimit']),
    );

    const zero = plainToInstance(UpdateSettingsDto, { geonodeLimit: 0 });
    expect(
      (await validate(zero, { whitelist: true, forbidNonWhitelisted: true })).some(
        (error) => error.property === 'geonodeLimit',
      ),
    ).toBe(true);
  });
});
