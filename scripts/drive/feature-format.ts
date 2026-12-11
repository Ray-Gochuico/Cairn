import { FEATURES, FEATURE_BY_ID, type Feature } from './feature-map';
import { closestName } from './steps';

function shownRoute(feature: Feature): string {
  const first = feature.reach[0]?.replace(/^open\s+/, '') ?? feature.route;
  return first.split('?')[0] === feature.route ? first : feature.route;
}

export function featureList(features: readonly Feature[] = FEATURES): string {
  const idWidth = Math.max(...features.map((f) => f.id.length));
  const nameWidth = Math.max(...features.map((f) => f.name.length));
  const lines = features.map(
    (f) => `  ${f.id.padEnd(idWidth)}  ${f.name.padEnd(nameWidth)}  ${shownRoute(f)}${f.profile === 'empty' ? '  (empty profile)' : ''}`,
  );
  return [
    `${features.length} features. Open one with: npm run drive -- open <id>. Read one with: npm run drive -- describe <id>.`,
    '',
    ...lines,
  ].join('\n');
}

export function describeFeature(feature: Feature): string {
  const rows: Array<[string, string[]]> = [
    ['route', [feature.route]],
    ['profile', [feature.profile]],
    ['sidebar', [feature.sidebar ? `${feature.sidebar.group} > ${feature.sidebar.link}` : 'not in the sidebar']],
    ['reach', [...feature.reach]],
    ['working', [...feature.checks]],
    ['sources', [...feature.sources]],
  ];
  if (feature.aliases && feature.aliases.length > 0) rows.push(['also at', [...feature.aliases]]);
  const profileFlag = feature.profile === 'empty' ? '--profile empty ' : '';
  rows.push(['try', [`npm run drive -- ${profileFlag}open ${feature.id} snapshot screenshot ${feature.id}.png`]]);
  const width = Math.max(...rows.map(([label]) => label.length));
  const body = rows.flatMap(([label, values]) =>
    values.map((value, i) => `  ${(i === 0 ? label : '').padEnd(width)}  ${value}`),
  );
  return [`${feature.id}: ${feature.name}`, ...body].join('\n');
}

export type Described = { ok: true; text: string } | { ok: false; error: string };

export function describeById(id: string): Described {
  const feature = FEATURE_BY_ID.get(id);
  if (feature !== undefined) return { ok: true, text: describeFeature(feature) };
  const near = closestName(id, [...FEATURE_BY_ID.keys()]);
  return {
    ok: false,
    error: `No feature has the id "${id}".${near ? ` Did you mean ${near}?` : ''} List the ids with: npm run drive -- features`,
  };
}
