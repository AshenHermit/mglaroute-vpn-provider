import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { ProfileServiceResult } from '../scanner/profile-service-result.entity';

/** profileId -> { serviceId: latencyMs|null } for all result rows of those profiles. */
export async function serviceDelaysByProfile(
  repo: Repository<ProfileServiceResult>,
  profileIds: string[],
): Promise<Map<string, Record<string, number | null>>> {
  const result = new Map<string, Record<string, number | null>>();
  if (!profileIds.length) return result;
  const rows = await repo.find({ where: { profileId: In(profileIds) } });
  for (const row of rows) {
    const delays = result.get(row.profileId) ?? {};
    delays[row.serviceProfileId] = row.latencyMs ?? null;
    result.set(row.profileId, delays);
  }
  return result;
}

export interface ServerFilters {
  search?: string;
  protocol?: string;
  reachable?: boolean;
  services?: string[];
  anycast?: boolean;
}

export function applyServerFilters(
  qb: SelectQueryBuilder<Profile>,
  filters: ServerFilters,
  threshold: number,
): void {
  qb.andWhere('profile.present = :present', { present: true });

  if (filters.search) {
    qb.andWhere(
      '(profile.remarks ILIKE :search OR profile.name ILIKE :search OR profile.address ILIKE :search)',
      { search: `%${filters.search}%` },
    );
  }

  if (filters.protocol) {
    qb.andWhere('profile.protocol = :protocol', { protocol: filters.protocol });
  }

  if (filters.reachable !== undefined) {
    qb.andWhere('profile.lastReachable = :reachable', { reachable: filters.reachable });
  }

  if (filters.services?.length) {
    qb.andWhere('profile.serviceIds @> :serviceIds::jsonb', {
      serviceIds: JSON.stringify(filters.services),
    });
  }

  if (filters.anycast !== undefined) {
    if (filters.anycast === true) {
      qb.andWhere('profile.anycastScore >= :threshold', { threshold });
    } else {
      qb.andWhere('(profile.anycastScore < :threshold OR profile.anycastScore IS NULL)', { threshold });
    }
  }
}

const KNOWN_SORTS = new Set([
  'latency_asc', 'latency_desc', 'confidence_asc', 'confidence_desc',
  'name_asc', 'name_desc', 'address_asc', 'address_desc',
  'port_asc', 'port_desc', 'protocol_asc', 'protocol_desc',
]);

export function applyServerSort(
  qb: SelectQueryBuilder<Profile>,
  sort?: string,
  services?: string[],
): void {
  const isLatencySort = !sort || sort === 'latency_asc' || sort === 'latency_desc' || !KNOWN_SORTS.has(sort);
  if (isLatencySort && services?.length) {
    const dir = sort === 'latency_desc' ? 'DESC' : 'ASC';
    const medianExpr = `(SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r."latencyMs") `
      + `FROM profile_service_results r WHERE r."profileId" = profile.id AND r.reachable `
      + `AND r."serviceProfileId" IN (:...svcMedianIds))`;
    qb.setParameter('svcMedianIds', services);
    // Raw subqueries in orderBy() are parsed as property paths by TypeORM;
    // expose the expression under an alias and order by that alias.
    // Lowercase alias: Postgres folds unquoted identifiers, so a camelCase
    // alias would not match the ORDER BY reference.
    qb.addSelect(medianExpr, 'svcmedian');
    qb.orderBy('svcmedian', dir, 'NULLS LAST');
    qb.addOrderBy('profile.lastLatencyMs', dir, 'NULLS LAST');
    qb.addOrderBy('profile.id', 'ASC');
    return;
  }
  switch (sort) {
    case 'latency_desc':
      qb.orderBy('profile.lastLatencyMs', 'DESC', 'NULLS LAST');
      break;
    case 'confidence_desc':
      qb.orderBy('profile.anycastScore', 'DESC', 'NULLS LAST');
      break;
    case 'confidence_asc':
      qb.orderBy('profile.anycastScore', 'ASC', 'NULLS LAST');
      break;
    case 'name_asc':
      qb.orderBy('profile.name', 'ASC', 'NULLS LAST');
      break;
    case 'name_desc':
      qb.orderBy('profile.name', 'DESC', 'NULLS LAST');
      break;
    case 'address_asc':
      qb.orderBy('profile.address', 'ASC', 'NULLS LAST');
      break;
    case 'address_desc':
      qb.orderBy('profile.address', 'DESC', 'NULLS LAST');
      break;
    case 'port_asc':
      qb.orderBy('profile.port', 'ASC', 'NULLS LAST');
      break;
    case 'port_desc':
      qb.orderBy('profile.port', 'DESC', 'NULLS LAST');
      break;
    case 'protocol_asc':
      qb.orderBy('profile.protocol', 'ASC', 'NULLS LAST');
      break;
    case 'protocol_desc':
      qb.orderBy('profile.protocol', 'DESC', 'NULLS LAST');
      break;
    case 'latency_asc':
    default:
      qb.orderBy('profile.lastLatencyMs', 'ASC', 'NULLS LAST');
  }
}
