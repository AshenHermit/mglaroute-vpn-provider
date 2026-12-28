import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { ParserService } from '../scanner/parser.service';
import { CreateProviderDto } from './dto/create-provider.dto';
import { ProvidersService } from './providers.service';

const PROVIDER_ID = '11111111-1111-4111-8111-111111111111';
const DISABLED_PROVIDER_ID = '22222222-2222-4222-8222-222222222222';
const ENDPOINT_ID = '33333333-3333-4333-8333-333333333333';

function harness() {
  const providers = [
    {
      id: PROVIDER_ID,
      slug: 'as8359',
      name: 'MTS',
      asn: 'AS8359',
      isp: 'MTS',
      enabled: true,
    },
    {
      id: DISABLED_PROVIDER_ID,
      slug: 'as1234',
      name: 'Disabled',
      asn: 'AS1234',
      isp: 'Disabled ISP',
      enabled: false,
    },
  ];
  const providerRepo = {
    find: jest.fn().mockImplementation(async (options?: any) =>
      options?.where?.enabled === true
        ? providers.filter((p) => p.enabled)
        : [...providers],
    ),
    findOne: jest.fn().mockImplementation(async ({ where }: any) => {
      const clauses = Array.isArray(where) ? where : [where];
      const match = providers.find((p) =>
        clauses.some(
          (clause: any) =>
            (clause.id !== undefined && p.id === clause.id) ||
            (clause.slug !== undefined && p.slug === clause.slug),
        ),
      );
      return match || null;
    }),
    create: jest.fn((value: any) => ({ ...value })),
    save: jest.fn(async (value: any) => value),
    remove: jest.fn(async (value: any) => value),
  };
  const endpointRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((value: any) => ({ ...value })),
    save: jest.fn(async (value: any) => value),
    remove: jest.fn(async (value: any) => value),
  };
  const geoNodeSyncService = {
    syncAll: jest.fn().mockResolvedValue({ providers: 0, endpoints: 0, skippedSocks4: 0 }),
    syncProvider: jest.fn().mockResolvedValue({ endpoints: 0, skippedSocks4: 0 }),
  };
  const spysOneSyncService = {
    syncAll: jest
      .fn()
      .mockResolvedValue({ providers: 0, endpoints: 0, skippedUnsupported: 0, skippedInvalid: 0 }),
    syncProvider: jest
      .fn()
      .mockResolvedValue({ endpoints: 0, skippedUnsupported: 0, skippedInvalid: 0 }),
  };
  const settingsService = {
    getSettings: jest.fn().mockResolvedValue({
      geonodeEnabled: true,
      spysOneEnabled: true,
      geonodeCountries: 'RU',
      geonodeLimit: 500,
    }),
  };
  const service = new ProvidersService(
    providerRepo as any,
    endpointRepo as any,
    new ParserService(),
    geoNodeSyncService as any,
    spysOneSyncService as any,
    settingsService as any,
  );
  return {
    service,
    providerRepo,
    endpointRepo,
    geoNodeSyncService,
    spysOneSyncService,
    settingsService,
  };
}

function uniqueViolation() {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
  });
}

describe('ProvidersService', () => {
  it('resolves enabled providers by id or slug and ignores disabled providers', async () => {
    const { service } = harness();

    await expect(service.resolve(PROVIDER_ID)).resolves.toMatchObject({ id: PROVIDER_ID });
    await expect(service.resolve('as8359')).resolves.toMatchObject({ id: PROVIDER_ID });
    await expect(service.resolve('missing')).resolves.toBeNull();
    await expect(service.resolve(DISABLED_PROVIDER_ID)).resolves.toBeNull();
    await expect(service.resolve('as1234')).resolves.toBeNull();
  });

  it('never queries the uuid id column for non-uuid input', async () => {
    const { service, providerRepo } = harness();

    await service.resolve('as8359');
    await service.resolve('not-a-uuid-slug');

    expect(providerRepo.findOne).toHaveBeenCalledTimes(2);
    for (const [options] of providerRepo.findOne.mock.calls) {
      expect(options.where).toEqual({ slug: expect.any(String) });
      expect(JSON.stringify(options.where)).not.toContain('"id"');
    }
  });

  it('queries id (with slug fallback) for uuid input', async () => {
    const { service, providerRepo } = harness();

    await expect(service.resolve(PROVIDER_ID)).resolves.toMatchObject({ id: PROVIDER_ID });

    const where = providerRepo.findOne.mock.calls[0][0].where;
    expect(Array.isArray(where)).toBe(true);
    expect(where).toEqual([{ id: PROVIDER_ID }, { slug: PROVIDER_ID }]);
  });

  it('finds providers by slug and by uuid without hitting the id column for slugs', async () => {
    const { service, providerRepo } = harness();

    await expect(service.findOne('as8359')).resolves.toMatchObject({ id: PROVIDER_ID });
    expect(providerRepo.findOne.mock.calls[0][0].where).toEqual({ slug: 'as8359' });

    await expect(service.findOne(DISABLED_PROVIDER_ID)).resolves.toMatchObject({
      id: DISABLED_PROVIDER_ID,
    });
  });

  it('lists endpoints for a provider addressed by slug', async () => {
    const { service, endpointRepo } = harness();

    await service.listEndpoints('as8359');

    expect(endpointRepo.find).toHaveBeenCalledWith({ where: { providerId: PROVIDER_ID } });
  });

  it('does not query endpoints for a non-uuid endpoint id', async () => {
    const { service, endpointRepo } = harness();

    await expect(service.findEndpoint('as8359', 'not-a-uuid')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(endpointRepo.findOne).not.toHaveBeenCalled();
  });

  it('maps duplicate endpoint inserts to a conflict', async () => {
    const { service, endpointRepo } = harness();
    endpointRepo.save.mockRejectedValueOnce(uniqueViolation());

    await expect(
      service.createEndpoint('as8359', {
        protocol: 'socks5',
        host: '1.2.3.4',
        port: 1080,
      } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps duplicate endpoint updates to a conflict', async () => {
    const { service, endpointRepo } = harness();
    endpointRepo.findOne.mockResolvedValueOnce({
      id: ENDPOINT_ID,
      providerId: PROVIDER_ID,
      protocol: 'socks5',
      host: '1.2.3.4',
      port: 1080,
      configUri: null,
      priority: 0,
      enabled: true,
    });
    endpointRepo.save.mockRejectedValueOnce(uniqueViolation());

    await expect(
      service.updateEndpoint('as8359', ENDPOINT_ID, { host: '5.6.7.8' } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('normalizes ASN and derives slug when slug omitted', async () => {
    const { service, providerRepo } = harness();
    providerRepo.findOne.mockResolvedValue(null);

    const created = await service.create({
      name: 'MTS',
      asn: '8359',
      isp: 'MTS',
    } as any);

    expect(created).toMatchObject({ asn: 'AS8359', slug: 'as8359' });
  });

  it('accepts create DTO without slug', async () => {
    const dto = Object.assign(new CreateProviderDto(), {
      name: 'MTS',
      asn: '8359',
      isp: 'MTS',
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects invalid ASN', async () => {
    const { service } = harness();

    await expect(
      service.create({ name: 'Bad', asn: 'AS-xyz', isp: 'Bad' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects duplicate generated slug', async () => {
    const { service } = harness();

    await expect(
      service.create({ name: 'Duplicate', asn: '8359', isp: 'MTS' } as any),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects ASN-derived slug collision on update', async () => {
    const { service } = harness();

    await expect(
      service.update('as1234', { asn: '8359' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects socks4 endpoints', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint(PROVIDER_ID, {
        protocol: 'socks4',
        host: '1.2.3.4',
        port: 1080,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoint with invalid host', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint(PROVIDER_ID, {
        protocol: 'socks5',
        host: 'not a host',
        port: 1080,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoint with out-of-range port at service level', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint(PROVIDER_ID, {
        protocol: 'http',
        host: 'example.com',
        port: 70000,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates v2ray endpoint configUri and derives host/port', async () => {
    const { service, endpointRepo } = harness();

    const created = await service.createEndpoint('as8359', {
      protocol: 'vless',
      configUri: 'vless://uuid@example.com:443?encryption=none&security=tls#RU',
    } as any);

    expect(created).toMatchObject({
      providerId: PROVIDER_ID,
      protocol: 'vless',
      host: 'example.com',
      port: 443,
      configUri: 'vless://uuid@example.com:443?encryption=none&security=tls#RU',
    });
    expect(endpointRepo.save).toHaveBeenCalled();
  });

  it('rejects v2ray endpoints with invalid configUri', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint(PROVIDER_ID, {
        protocol: 'vmess',
        configUri: 'not-a-uri',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoints with configUri', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint(PROVIDER_ID, {
        protocol: 'socks5',
        host: '1.2.3.4',
        port: 1080,
        configUri: 'socks5://ignored',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists enabled providers only when requested', async () => {
    const { service, providerRepo } = harness();

    await expect(service.list(true)).resolves.toHaveLength(1);
    expect(providerRepo.find).toHaveBeenCalledWith({ where: { enabled: true } });
  });

  it('throws when finding a missing provider', async () => {
    const { service } = harness();

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('syncAll combines GeoNode and spys.one results', async () => {
    const { service, geoNodeSyncService, spysOneSyncService } = harness();
    geoNodeSyncService.syncAll.mockResolvedValue({ providers: 2, endpoints: 5, skippedSocks4: 1 });
    spysOneSyncService.syncAll.mockResolvedValue({
      providers: 3,
      endpoints: 7,
      skippedUnsupported: 4,
      skippedInvalid: 2,
    });

    await expect(service.syncAll()).resolves.toEqual({
      providers: 5,
      endpoints: 12,
      skippedSocks4: 1,
      skippedUnsupported: 4,
      skippedInvalid: 2,
    });
  });

  it('syncAll still returns spys.one results when GeoNode sync fails', async () => {
    const { service, geoNodeSyncService, spysOneSyncService } = harness();
    geoNodeSyncService.syncAll.mockRejectedValue(new Error('geonode down'));
    spysOneSyncService.syncAll.mockResolvedValue({
      providers: 1,
      endpoints: 2,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });

    await expect(service.syncAll()).resolves.toEqual({
      providers: 1,
      endpoints: 2,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
  });

  it('syncAll still returns GeoNode results when spys.one sync fails', async () => {
    const { service, geoNodeSyncService, spysOneSyncService } = harness();
    geoNodeSyncService.syncAll.mockResolvedValue({ providers: 1, endpoints: 2, skippedSocks4: 0 });
    spysOneSyncService.syncAll.mockRejectedValue(new Error('spys down'));

    await expect(service.syncAll()).resolves.toEqual({
      providers: 1,
      endpoints: 2,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
  });

  it('syncProvider combines GeoNode and spys.one provider sync results', async () => {
    const { service, geoNodeSyncService, spysOneSyncService } = harness();
    geoNodeSyncService.syncProvider.mockResolvedValue({ endpoints: 2, skippedSocks4: 1 });
    spysOneSyncService.syncProvider.mockResolvedValue({
      endpoints: 3,
      skippedUnsupported: 1,
      skippedInvalid: 2,
    });

    await expect(service.syncProvider(PROVIDER_ID)).resolves.toEqual({
      endpoints: 5,
      skippedSocks4: 1,
      skippedUnsupported: 1,
      skippedInvalid: 2,
    });
  });

  it('syncAll skips GeoNode when geonodeEnabled is false', async () => {
    const { service, geoNodeSyncService, spysOneSyncService, settingsService } = harness();
    settingsService.getSettings.mockResolvedValue({ geonodeEnabled: false, spysOneEnabled: true });
    spysOneSyncService.syncAll.mockResolvedValue({
      providers: 1,
      endpoints: 2,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });

    await expect(service.syncAll()).resolves.toEqual({
      providers: 1,
      endpoints: 2,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
    expect(geoNodeSyncService.syncAll).not.toHaveBeenCalled();
    expect(spysOneSyncService.syncAll).toHaveBeenCalledTimes(1);
  });

  it('syncAll and syncProvider skip all sources when both are disabled', async () => {
    const { service, geoNodeSyncService, spysOneSyncService, settingsService } = harness();
    settingsService.getSettings.mockResolvedValue({ geonodeEnabled: false, spysOneEnabled: false });

    await expect(service.syncAll()).resolves.toEqual({
      providers: 0,
      endpoints: 0,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
    await expect(service.syncProvider(PROVIDER_ID)).resolves.toEqual({
      endpoints: 0,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
    expect(geoNodeSyncService.syncAll).not.toHaveBeenCalled();
    expect(geoNodeSyncService.syncProvider).not.toHaveBeenCalled();
    expect(spysOneSyncService.syncAll).not.toHaveBeenCalled();
    expect(spysOneSyncService.syncProvider).not.toHaveBeenCalled();
  });

  it('syncProvider skips spys.one when spysOneEnabled is false', async () => {
    const { service, geoNodeSyncService, spysOneSyncService, settingsService } = harness();
    settingsService.getSettings.mockResolvedValue({ geonodeEnabled: true, spysOneEnabled: false });
    geoNodeSyncService.syncProvider.mockResolvedValue({ endpoints: 3, skippedSocks4: 0 });

    await expect(service.syncProvider(PROVIDER_ID)).resolves.toEqual({
      endpoints: 3,
      skippedSocks4: 0,
      skippedUnsupported: 0,
      skippedInvalid: 0,
    });
    expect(geoNodeSyncService.syncProvider).toHaveBeenCalledTimes(1);
    expect(spysOneSyncService.syncProvider).not.toHaveBeenCalled();
  });
});
