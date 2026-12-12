import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SECTIONS } from '../../src/components/layout/Sidebar';
import { FEATURES, FEATURE_BY_ID } from '../../scripts/drive/feature-map';
import { describeByQuery, featureList, featureSearch, findFeature, searchFeatures } from '../../scripts/drive/feature-format';
import { parseStep, type Step } from '../../scripts/drive/steps';

const ROOT = path.resolve(__dirname, '..', '..');

interface AppRoute {
  path: string;
  redirectTo: string | null;
}

function joinPath(parent: string, child: string): string {
  if (child.startsWith('/') || child === '*') return child;
  return parent === '/' ? `/${child}` : `${parent}/${child}`;
}

function stringProp(node: ts.ObjectLiteralExpression, name: string): string | null {
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop) && prop.name.getText() === name && ts.isStringLiteral(prop.initializer)) {
      return prop.initializer.text;
    }
  }
  return null;
}

function propNode(node: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop) && prop.name.getText() === name) return prop.initializer;
  }
  return null;
}

function navigateTarget(element: ts.Expression | null, base: string): string | null {
  if (element === null || !ts.isJsxSelfClosingElement(element) || element.tagName.getText() !== 'Navigate') return null;
  for (const attr of element.attributes.properties) {
    if (ts.isJsxAttribute(attr) && attr.name.getText() === 'to' && attr.initializer && ts.isStringLiteral(attr.initializer)) {
      return joinPath(base, attr.initializer.text);
    }
  }
  return null;
}

function collect(list: ts.ArrayLiteralExpression, parent: string, out: AppRoute[]): void {
  for (const item of list.elements) {
    if (!ts.isObjectLiteralExpression(item)) continue;
    const isIndex = propNode(item, 'index')?.kind === ts.SyntaxKind.TrueKeyword;
    const own = stringProp(item, 'path');
    const full = isIndex ? parent : joinPath(parent, own ?? '');
    const children = propNode(item, 'children');
    if (children && ts.isArrayLiteralExpression(children)) {
      collect(children, full, out);
      continue;
    }
    out.push({ path: full, redirectTo: navigateTarget(propNode(item, 'element'), full) });
  }
}

function appRoutes(): AppRoute[] {
  const file = path.join(ROOT, 'src', 'App.tsx');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: AppRoute[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === 'createBrowserRouter') {
      const [routes] = node.arguments;
      if (routes && ts.isArrayLiteralExpression(routes)) collect(routes, '/', out);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const ROUTES = appRoutes();
const PAGES = ROUTES.filter((r) => r.redirectTo === null).map((r) => r.path);
const REDIRECTS = ROUTES.filter((r) => r.redirectTo !== null);

const parsed = (line: string): Step => {
  const result = parseStep(line);
  if (!result.ok) throw new Error(`"${line}" does not parse: ${result.error}`);
  return result.step;
};

const firstOpen = (reach: readonly string[]): string => {
  const step = parsed(reach[0]);
  if (step.kind !== 'open') throw new Error(`reach starts with "${reach[0]}", not an open step`);
  return step.target;
};

describe('the App.tsx route table as the test reads it', () => {
  it('finds the pages, the catch-all and every redirect stub', () => {
    expect(PAGES).toEqual(
      expect.arrayContaining(['/setup', '/welcome', '*', '/', '/spending/transactions', '/calculators/backtest', '/inputs/categories']),
    );
    expect(PAGES.length).toBeGreaterThanOrEqual(26);
    expect(REDIRECTS).toEqual(
      expect.arrayContaining([
        { path: '/inputs', redirectTo: '/inputs/household' },
        { path: '/inputs/accounts', redirectTo: '/investments?manage=accounts' },
        { path: '/inputs/housing-payments', redirectTo: '/property' },
      ]),
    );
  });
});

describe('feature map coverage', () => {
  it('has a feature for every page route registered in src/App.tsx', () => {
    const mapped = new Set(FEATURES.map((f) => f.route));
    expect(PAGES.filter((route) => !mapped.has(route))).toEqual([]);
  });

  it('maps every feature to a route that exists in src/App.tsx', () => {
    expect(FEATURES.filter((f) => !PAGES.includes(f.route)).map((f) => `${f.id}: ${f.route}`)).toEqual([]);
  });

  it('lists every redirect stub as an alias of the feature it lands on', () => {
    for (const redirect of REDIRECTS) {
      const owners = FEATURES.filter((f) => f.aliases?.includes(redirect.path));
      expect(owners.map((f) => f.id), `owner of ${redirect.path}`).toHaveLength(1);
      expect(firstOpen(owners[0].reach), `${redirect.path} lands where ${owners[0].id} starts`).toBe(redirect.redirectTo);
    }
    const aliases = FEATURES.flatMap((f) => f.aliases ?? []);
    expect(aliases.filter((alias) => !REDIRECTS.some((r) => r.path === alias))).toEqual([]);
  });

  it('starts every feature at its route, at the first launch, or on another page it clicks its way from', () => {
    for (const feature of FEATURES) {
      const landing = firstOpen(feature.reach).split('?')[0];
      if (feature.route === '*') {
        expect(PAGES, feature.id).not.toContain(landing);
        continue;
      }
      if (feature.profile === 'empty') {
        expect(landing, `${feature.id} starts at the first launch`).toBe('/');
        continue;
      }
      expect(PAGES, feature.id).toContain(landing);
      if (landing !== feature.route) {
        expect(feature.reach.some((line) => parsed(line).kind === 'click'), feature.id).toBe(true);
      }
    }
  });

  it('names every sidebar link once, with the route the sidebar points at', () => {
    const links = DEFAULT_SECTIONS.flatMap((section) => section.items.map((item) => ({ group: section.label, ...item })));
    for (const link of links) {
      const owners = FEATURES.filter((f) => f.sidebar?.group === link.group && f.sidebar.link === link.label);
      expect(owners.map((f) => f.id), `${link.group} > ${link.label}`).toHaveLength(1);
      const owner = owners[0];
      expect([owner.route, ...(owner.aliases ?? [])], owner.id).toContain(link.to);
    }
    const sidebarFeatures = FEATURES.filter((f) => f.sidebar !== null);
    expect(sidebarFeatures).toHaveLength(links.length);
  });
});

describe('feature map entries', () => {
  it('uses unique kebab-case ids and unique names', () => {
    expect(new Set(FEATURES.map((f) => f.id)).size).toBe(FEATURES.length);
    expect(new Set(FEATURES.map((f) => f.name)).size).toBe(FEATURES.length);
    for (const feature of FEATURES) expect(feature.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(FEATURE_BY_ID.size).toBe(FEATURES.length);
  });

  it('reaches every feature with steps that parse, starting at a route', () => {
    for (const feature of FEATURES) {
      expect(feature.reach.length, feature.id).toBeGreaterThan(0);
      expect(firstOpen(feature.reach).startsWith('/'), feature.id).toBe(true);
      for (const line of feature.reach) {
        const step = parsed(line);
        expect(step.kind === 'open' && !step.target.startsWith('/'), `${feature.id} reaches through another feature`).toBe(false);
        if (step.kind !== 'drop') continue;
        for (const file of step.files) {
          const made = feature.files?.some((f) => f.name === file) ?? false;
          expect(made || existsSync(path.join(ROOT, file)), `${feature.id}: ${file}`).toBe(true);
        }
      }
    }
  });

  it('says what working looks like in one or two checks', () => {
    for (const feature of FEATURES) {
      expect(feature.checks.length, feature.id).toBeGreaterThanOrEqual(1);
      expect(feature.checks.length, feature.id).toBeLessThanOrEqual(2);
      for (const line of feature.checks) {
        expect(parsed(line).kind.startsWith('expect-') || parsed(line).kind === 'wait-text', `${feature.id}: ${line}`).toBe(true);
      }
    }
  });

  it('points at source folders and files that exist', () => {
    for (const feature of FEATURES) {
      expect(feature.sources.length, feature.id).toBeGreaterThan(0);
      for (const source of feature.sources) expect(existsSync(path.join(ROOT, source)), `${feature.id}: ${source}`).toBe(true);
    }
  });

  it('lists and describes every feature', () => {
    const list = featureList();
    for (const feature of FEATURES) {
      expect(list).toContain(feature.id);
      const described = describeByQuery(feature.id);
      expect(described.ok && described.text).toContain(feature.name);
    }
    const missing = describeByQuery('monthly-checkin');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/monthly-check-in[\s\S]*features <word>/);
  });
});

describe('feature lookups by id, name and sidebar label', () => {
  it('finds a feature by the name the list prints and by the sidebar label, in any case', () => {
    const byName = findFeature('Monthly check-in');
    expect(byName.ok && byName.feature.id).toBe('monthly-check-in');
    const anyCase = findFeature('review transactions (from a pdf statement)');
    expect(anyCase.ok && anyCase.feature.id).toBe('statement-review');
    const hub = findFeature('Setup');
    expect(hub.ok && hub.feature.id).toBe('setup');
    const sidebar = findFeature('learn');
    expect(sidebar.ok && sidebar.feature.id).toBe('learn');
    expect(sidebar.ok && sidebar.how).toBe('id');
    const label = findFeature('LEARN');
    expect(label.ok && label.feature.id).toBe('learn');
    expect(label.ok && label.how).toBe('sidebar label');
  });

  it('still opens a renamed entry by its former id', () => {
    const former = findFeature('lever-loans');
    expect(former.ok && former.feature.id).toBe('what-if-loans');
    const csv = findFeature('import-review');
    expect(csv.ok && csv.feature.id).toBe('csv-import');
  });

  it('refuses what it cannot find, with a suggestion and the search command', () => {
    const missing = findFeature('statement');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/statement-review[\s\S]*features <word>/);
  });

  it('searches ids, names, routes and sidebar labels for every word given', () => {
    expect(searchFeatures('statement').map((f) => f.id)).toEqual(expect.arrayContaining(['statement-review', 'settings-statements']));
    expect(searchFeatures('csv').map((f) => f.id)).toEqual(expect.arrayContaining(['csv-import', 'export-csv']));
    expect(searchFeatures('check-in').map((f) => f.id)).toContain('monthly-check-in');
    expect(searchFeatures('balance history').map((f) => f.id)).toEqual(['balance-history']);
    expect(featureSearch('no-such-thing')).toMatch(/No feature mentions "no-such-thing"/);
  });
});

describe('the entries added in round 2', () => {
  it('maps the surfaces the round-1 verifier found missing, the protected concentration views each on its own', () => {
    for (const id of [
      'statement-review',
      'person-view',
      'update-balance',
      'balance-history',
      'export-csv',
      'reimbursements',
      'per-company-exposure',
      'sector-exposure',
      'concentration-health',
      'setup',
    ]) {
      expect(FEATURE_BY_ID.has(id), id).toBe(true);
    }
  });

  it('builds the PDF statement at run time instead of keeping a binary file in the repo', () => {
    const review = FEATURE_BY_ID.get('statement-review');
    expect(review?.files?.map((f) => f.name)).toEqual(['sample-statement.pdf']);
    const bytes = review?.files?.[0].bytes() ?? new Uint8Array();
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe('%PDF-1.4');
    expect(new TextDecoder().decode(bytes)).toContain('(LAKESIDE BOOKS) Tj');
    expect(existsSync(path.join(ROOT, 'sample-statement.pdf'))).toBe(false);
  });

  it('names features with the words on screen, not builder words', () => {
    for (const feature of FEATURES) {
      expect(feature.name, feature.id).not.toMatch(/\blever\b|metric pills|Import review/i);
      expect(feature.id, feature.id).not.toMatch(/^lever-/);
    }
  });
});

