/** Cidades atendidas no fluxo de boas-vindas (reprova se fora da lista). */
export const WELCOME_ALLOWED_CITIES = [
  'Franca',
  'Cristais Paulista',
  'Restinga',
  'Patrocínio Paulista',
  'Pedregulho',
  'Itirapuã',
  'Praia Grande',
  'Santos',
  'São Vicente',
  'Cubatão',
  'Mongaguá',
  'Itanhaém',
  'Peruíbe',
  'Unaí',
  'Imperatriz',
] as const;

/** Apelidos / grafias comuns → cidade canônica. */
const CITY_ALIASES: Record<string, string> = {
  franca: 'Franca',
  'cristais paulista': 'Cristais Paulista',
  cristais: 'Cristais Paulista',
  restinga: 'Restinga',
  'patrocinio paulista': 'Patrocínio Paulista',
  patrocinio: 'Patrocínio Paulista',
  pedregulho: 'Pedregulho',
  itirapua: 'Itirapuã',
  'praia grande': 'Praia Grande',
  pg: 'Praia Grande',
  santos: 'Santos',
  'sao vicente': 'São Vicente',
  sv: 'São Vicente',
  cubatao: 'Cubatão',
  mongagua: 'Mongaguá',
  itanhaem: 'Itanhaém',
  peruibe: 'Peruíbe',
  unai: 'Unaí',
  imperatriz: 'Imperatriz',
  emperatriz: 'Imperatriz',
  impertatriz: 'Imperatriz',
  'imperatriz ma': 'Imperatriz',
  'imperatriz maranhao': 'Imperatriz',
  'imperatriz do maranhao': 'Imperatriz',
};

/** Cidades do fluxo PJ (Nexus Atendimento / Atendimento Nexus Oficial). */
export const NEXUS_PJ_ALLOWED_CITIES = [
  'Franca',
  'Ribeirão Corrente',
  'Restinga',
  'Cristais Paulista',
  'Claraval',
  'Patrocínio Paulista',
  'Ibiraci',
  'Batatais',
  'São José da Bela Vista',
] as const;

export const NEXUS_PJ_CITIES_LABEL =
  'Franca, Batatais, Cristais Paulista, Patrocínio Paulista, Restinga, Ribeirão Corrente, São José da Bela Vista, Claraval e Ibiraci';

const PJ_CITY_ALIASES: Record<string, string> = {
  franca: 'Franca',
  'ribeirao corrente': 'Ribeirão Corrente',
  ribeiraocorrente: 'Ribeirão Corrente',
  restinga: 'Restinga',
  'cristais paulista': 'Cristais Paulista',
  cristais: 'Cristais Paulista',
  claraval: 'Claraval',
  'patrocinio paulista': 'Patrocínio Paulista',
  patrocinio: 'Patrocínio Paulista',
  ibiraci: 'Ibiraci',
  batatais: 'Batatais',
  'sao jose da bela vista': 'São José da Bela Vista',
  'sao jose bela vista': 'São José da Bela Vista',
  'sj bela vista': 'São José da Bela Vista',
  'sao jose da belavista': 'São José da Bela Vista',
};

export function normalizeWelcomeCityKey(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(
      /\b(sp|mg|ma|maranhao|brasil|cidade de|cidade|moro em|moro|sou de|mora em)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function maxTypoDistance(len: number): number {
  if (len <= 4) return 1;
  if (len <= 8) return 2;
  return 3;
}

/**
 * Resolve cidade informada pelo cliente para uma da lista oficial.
 * Aceita falta de acento, espaços extras e pequenos erros de ortografia.
 */
export function matchWelcomeCity(raw: string | null | undefined): string | null {
  return matchCityInList(raw, WELCOME_ALLOWED_CITIES, CITY_ALIASES);
}

/** Fluxo PJ: Franca e cidades limítrofes. */
export function matchNexusPjCity(raw: string | null | undefined): string | null {
  return matchCityInList(raw, NEXUS_PJ_ALLOWED_CITIES, PJ_CITY_ALIASES);
}

/** @deprecated use matchNexusPjCity */
export function matchFrancaCity(raw: string | null | undefined): string | null {
  return matchNexusPjCity(raw);
}

function matchCityInList(
  raw: string | null | undefined,
  cities: readonly string[],
  aliases: Record<string, string>
): string | null {
  const key = normalizeWelcomeCityKey(raw);
  if (!key || key.length < 3) return null;

  if (aliases[key]) return aliases[key];

  const ordered = [...cities].sort(
    (a, b) => normalizeWelcomeCityKey(b).length - normalizeWelcomeCityKey(a).length
  );

  for (const city of ordered) {
    const ck = normalizeWelcomeCityKey(city);
    if (key === ck) return city;
  }

  const tokens = key.split(' ').filter((t) => t.length >= 3);
  for (const city of ordered) {
    const ck = normalizeWelcomeCityKey(city);
    const cityParts = ck.split(' ').filter(Boolean);
    if (cityParts.length === 1) {
      for (const token of tokens) {
        if (token === ck) return city;
        if (levenshtein(token, ck) <= maxTypoDistance(ck.length)) return city;
      }
    } else if (key.includes(ck)) {
      return city;
    }
  }

  for (const city of ordered) {
    const ck = normalizeWelcomeCityKey(city);
    if (key.includes(ck)) return city;
  }

  let best: { city: string; dist: number } | null = null;
  for (const city of ordered) {
    const ck = normalizeWelcomeCityKey(city);
    const dist = levenshtein(key, ck);
    const maxDist = maxTypoDistance(Math.max(key.length, ck.length));
    if (dist <= maxDist && (!best || dist < best.dist)) {
      best = { city, dist };
    }
  }

  return best?.city || null;
}
