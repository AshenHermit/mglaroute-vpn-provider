/**
 * Best-effort mapping of spys.one ORG names to existing ASN provider slugs.
 * Keys are lowercase substrings; longest keyword wins.
 */
export const SPYS_ONE_ORG_ALIASES: Record<string, string> = {
  'mobile telesystems': 'as8359',
  'mts': 'as8359',
  'мтс': 'as8359',
  'megafon': 'as31133',
  'мегафон': 'as31133',
  'beeline': 'as3216',
  'билайн': 'as3216',
  'vimpelcom': 'as3216',
  'вымпелком': 'as3216',
  'rostelecom': 'as12389',
  'ростелеком': 'as12389',
  'tele2': 'as47764',
  'теле2': 'as47764',
  't2': 'as47764',
  'tattelecom': 'as15976',
  'таттелеком': 'as15976',
};

const ALIAS_ENTRIES = Object.entries(SPYS_ONE_ORG_ALIASES).sort(
  (a, b) => b[0].length - a[0].length,
);

export function resolveOrgAliasSlug(org: string): string | null {
  const normalized = (org ?? '').toLowerCase().trim();
  if (!normalized) return null;
  for (const [keyword, slug] of ALIAS_ENTRIES) {
    if (normalized.includes(keyword)) return slug;
  }
  return null;
}

const CYRILLIC_TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function transliterate(value: string): string {
  return value
    .split('')
    .map((char) => CYRILLIC_TRANSLIT[char] ?? char)
    .join('');
}

export function normalizeOrgSlug(org: string): string {
  const latin = transliterate((org ?? '').toLowerCase().trim());
  const slug = latin
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'unknown';
}
