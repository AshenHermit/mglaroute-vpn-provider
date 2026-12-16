import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryServersDto } from './query.dto';

describe('QueryServersDto boolean filters', () => {
  it('accepts a provider id or slug', async () => {
    const dto = plainToInstance(QueryServersDto, { provider: 'as8359' });
    expect(await validate(dto)).toEqual([]);
    expect(dto.provider).toBe('as8359');
  });

  it('rejects a non-string provider', async () => {
    const dto = plainToInstance(QueryServersDto, { provider: 123 } as any);
    const errors = await validate(dto);
    expect(errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ property: 'provider' }),
    ]));
  });

  it('keeps true and false intact with global implicit conversion enabled', () => {
    const dto = plainToInstance(
      QueryServersDto,
      { reachable: 'true', anycast: 'false' },
      { enableImplicitConversion: true },
    );
    expect(dto.reachable).toBe(true);
    expect(dto.anycast).toBe(false);
  });
});
