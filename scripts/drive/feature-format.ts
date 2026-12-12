import { FEATURES, type Feature } from './feature-map';
import { closestName } from './steps';

function shownRoute(feature: Feature): string {
  const first = feature.reach[0]?.replace(/^open\s+/, '') ?? feature.route;
  return first.split('?')[0] === feature.route ? first : feature.route;
}

const lower = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

function rows(features: readonly Feature[]): string[] {
  const idWidth = Math.max(...features.map((f) => f.id.length));
  const nameWidth = Math.max(...features.map((f) => f.name.length));
  return features.map(
    (f) => `  ${f.id.padEnd(idWidth)}  ${f.name.padEnd(nameWidth)}  ${shownRoute(f)}${f.profile === 'empty' ? '  (empty profile)' : ''}`,
  );
}

export function featureList(features: readonly Feature[] = FEATURES): string {
  return [
    `${features.length} features. Open one with: npm run drive -- open <id or name>. Read one with: npm run drive -- describe <id or name>. Search with: npm run drive -- features <word>.`,
    '',
    ...rows(features),
  ].join('\n');
}

export function searchFeatures(query: string, features: readonly Feature[] = FEATURES): Feature[] {
  const words = lower(query).split(' ').filter((w) => w !== '');
  return features.filter((f) => {
    const haystack = lower([f.id, f.name, f.route, shownRoute(f), f.sidebar?.link ?? '', ...(f.aliases ?? []), ...(f.formerIds ?? [])].join(' '));
    return words.every((w) => haystack.includes(w));
  });
}

export function featureSearch(query: string, features: readonly Feature[] = FEATURES): string {
  const found = searchFeatures(query, features);
  if (found.length === 0) {
    return `No feature mentions "${query}" in its id, name, route or sidebar label. List them all with: npm run drive -- features`;
  }
  return [
    `${found.length} of ${features.length} features mention "${query}". Open one with: npm run drive -- open <id or name>.`,
    '',
    ...rows(found),
  ].join('\n');
}

export type FeatureLookup = { ok: true; feature: Feature; how: 'id' | 'former id' | 'name' | 'sidebar label' } | { ok: false; error: string };

export function findFeature(query: string, features: readonly Feature[] = FEATURES): FeatureLookup {
  const wanted = lower(query);
  const byId = features.find((f) => f.id === query.trim());
  if (byId) return { ok: true, feature: byId, how: 'id' };
  const byFormer = features.find((f) => f.formerIds?.includes(query.trim()));
  if (byFormer) return { ok: true, feature: byFormer, how: 'former id' };
  const byName = features.find((f) => lower(f.name) === wanted);
  if (byName) return { ok: true, feature: byName, how: 'name' };
  const bySidebar = features.find((f) => f.sidebar !== null && lower(f.sidebar.link) === wanted);
  if (bySidebar) return { ok: true, feature: bySidebar, how: 'sidebar label' };
  const near = closestName(query.trim(), features.map((f) => f.id)) ?? features.find((f) => lower(f.name).startsWith(wanted))?.id ?? null;
  const matches = searchFeatures(query, features);
  const hint =
    near !== null
      ? ` Did you mean ${near}?`
      : matches.length > 0
        ? ` Features that mention it: ${matches.slice(0, 5).map((f) => f.id).join(', ')}.`
        : '';
  return {
    ok: false,
    error: `No feature has the id, name or sidebar label "${query}".${hint} Search the map with: npm run drive -- features <word>`,
  };
}

export function describeFeature(feature: Feature): string {
  const table: Array<[string, string[]]> = [
    ['route', [feature.route]],
    ['profile', [feature.profile]],
    ['sidebar', [feature.sidebar ? `${feature.sidebar.group} > ${feature.sidebar.link}` : 'not in the sidebar']],
    ['reach', [...feature.reach]],
    ['working', [...feature.checks]],
    ['sources', [...feature.sources]],
  ];
  if (feature.files && feature.files.length > 0) {
    table.push(['makes', feature.files.map((f) => `${f.name} (built by the driver at run time and handed to the app)`)]);
  }
  if (feature.aliases && feature.aliases.length > 0) table.push(['also at', [...feature.aliases]]);
  if (feature.formerIds && feature.formerIds.length > 0) table.push(['was', [...feature.formerIds]]);
  const profileFlag = feature.profile === 'empty' ? '--profile empty ' : '';
  table.push(['try', [`npm run drive -- ${profileFlag}open ${feature.id} snapshot screenshot ${feature.id}.png`]]);
  const width = Math.max(...table.map(([label]) => label.length));
  const body = table.flatMap(([label, values]) => values.map((value, i) => `  ${(i === 0 ? label : '').padEnd(width)}  ${value}`));
  return [`${feature.id}: ${feature.name}`, ...body].join('\n');
}

export type Described = { ok: true; text: string } | { ok: false; error: string };

export function describeByQuery(query: string): Described {
  const found = findFeature(query);
  return found.ok ? { ok: true, text: describeFeature(found.feature) } : { ok: false, error: found.error };
}
