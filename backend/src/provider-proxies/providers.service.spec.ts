import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { ParserService } from '../scanner/parser.service';
import { CreateProviderDto } from './dto/create-provider.dto';
import { ProvidersService } from './providers.service';

function harness() {
  const providers = [
    {
      id: 'provider-1',
      slug: 'as8359',
      name: 'MTS',
      asn: 'AS8359',
      isp: 'MTS',
      enabled: true,
    },
    {
      id: 'provider-disabled',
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
      const match = providers.find(
        (p) => p.id === where.id || p.slug === where.slug,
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
  const service = new ProvidersService(
    providerRepo as any,
    endpointRepo as any,
    new ParserService(),
    geoNodeSyncService as any,
  );
  return { service, providerRepo, endpointRepo, geoNodeSyncService };
}

describe('ProvidersService', () => {
  it('resolves enabled providers by id or slug and ignores disabled providers', async () => {
    const { service } = harness();

    await expect(service.resolve('provider-1')).resolves.toMatchObject({ id: 'provider-1' });
    await expect(service.resolve('as8359')).resolves.toMatchObject({ id: 'provider-1' });
    await expect(service.resolve('missing')).resolves.toBeNull();
    await expect(service.resolve('provider-disabled')).resolves.toBeNull();
    await expect(service.resolve('as1234')).resolves.toBeNull();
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
      service.update('provider-disabled', { asn: '8359' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects socks4 endpoints', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint('provider-1', {
        protocol: 'socks4',
        host: '1.2.3.4',
        port: 1080,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoint with invalid host', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint('provider-1', {
        protocol: 'socks5',
        host: 'not a host',
        port: 1080,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoint with out-of-range port at service level', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint('provider-1', {
        protocol: 'http',
        host: 'example.com',
        port: 70000,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates v2ray endpoint configUri and derives host/port', async () => {
    const { service, endpointRepo } = harness();

    const created = await service.createEndpoint('provider-1', {
      protocol: 'vless',
      configUri: 'vless://uuid@example.com:443?encryption=none&security=tls#RU',
    } as any);

    expect(created).toMatchObject({
      providerId: 'provider-1',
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
      service.createEndpoint('provider-1', {
        protocol: 'vmess',
        configUri: 'not-a-uri',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects plain endpoints with configUri', async () => {
    const { service } = harness();

    await expect(
      service.createEndpoint('provider-1', {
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
});
