import { normalizeOrgSlug, resolveOrgAliasSlug } from './org-aliases';

describe('org-aliases', () => {
  it('resolves known ORG names to existing ASN provider slugs', () => {
    expect(resolveOrgAliasSlug('MTS')).toBe('as8359');
    expect(resolveOrgAliasSlug('ПАО "МТС"')).toBe('as8359');
    expect(resolveOrgAliasSlug('PJSC MegaFon')).toBe('as31133');
    expect(resolveOrgAliasSlug('Beeline')).toBe('as3216');
    expect(resolveOrgAliasSlug('Rostelecom')).toBe('as12389');
    expect(resolveOrgAliasSlug('T2 Mobile')).toBe('as47764');
  });

  it('returns null for unknown ORG names', () => {
    expect(resolveOrgAliasSlug('Infotelecom SP Ltd.')).toBeNull();
    expect(resolveOrgAliasSlug('')).toBeNull();
    expect(resolveOrgAliasSlug('Unknown')).toBeNull();
  });

  it('normalizes ORG names into stable lowercase slugs', () => {
    expect(normalizeOrgSlug('Infotelecom SP Ltd.')).toBe('infotelecom-sp-ltd');
    expect(normalizeOrgSlug('ПАО Ростелеком')).toBe('pao-rostelekom');
    expect(normalizeOrgSlug('   ')).toBe('unknown');
    expect(normalizeOrgSlug('A'.repeat(80)).length).toBeLessThanOrEqual(40);
  });
});
