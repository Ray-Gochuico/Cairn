export const REGION_ATTR = 'data-cairn-drive-region';
export const CLICKS_KEY = '__cairnDriveClicks';

export interface RegionArgs {
  mode: 'mark' | 'describe';
  name: string;
  attr: string;
  token: string;
}

export type RegionResult =
  | { status: 'one'; kind: string; label: string; how: 'exact' | 'any case' | 'start'; line: number; first: string }
  | { status: 'none'; near: string[] }
  | { status: 'many'; candidates: string[] }
  | { status: 'described'; text: string | null };

export function regionProbe(target: Element, args: RegionArgs): RegionResult {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 60): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const shown = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { checkVisibilityCSS: true, visibilityProperty: true }) : true;
  };
  const CONTROLS =
    'input,select,textarea,button,a,img,svg,canvas,video,label,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"],[role="tab"],[role="option"],[role="menuitem"],[role="slider"],[role="spinbutton"],[role="textbox"],[role="status"]';
  const kindOf = (el: Element): string | null => {
    const role = el.getAttribute('role');
    const tag = el.tagName.toLowerCase();
    if (role === 'dialog' || role === 'alertdialog' || tag === 'dialog') return 'dialog';
    if (role === 'row' || (tag === 'tr' && role === null)) return 'row';
    if (role === 'listitem' || (tag === 'li' && role === null)) return 'list item';
    if (role === 'region' || (tag === 'section' && role === null)) return 'section';
    if (role === 'article' || (tag === 'article' && role === null)) return 'article';
    if (role === 'navigation' || (tag === 'nav' && role === null)) return 'navigation';
    if (role === 'form' || (tag === 'form' && role === null)) return 'form';
    if (role === 'group' || (tag === 'fieldset' && role === null)) return 'group';
    if (tag === 'details') return 'details';
    if (role === 'tabpanel') return 'tab panel';
    if (role === 'table' || role === 'grid' || (tag === 'table' && role === null)) return 'table';
    if (role === 'list' || ((tag === 'ul' || tag === 'ol') && role === null)) return 'list';
    if (role === 'alert') return 'alert';
    if (el.matches(CONTROLS) || tag === 'body' || tag === 'html' || tag === 'main') return null;
    const style = getComputedStyle(el);
    const boxed = (['Top', 'Right', 'Bottom', 'Left'] as const).every((side) => {
      const width = parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`));
      const kind = style.getPropertyValue(`border-${side.toLowerCase()}-style`);
      return width > 0 && kind !== 'none' && kind !== 'hidden';
    });
    return boxed ? 'card' : null;
  };
  const ownName = (el: Element, kind: string): string => {
    const label = norm(el.getAttribute('aria-label'));
    if (label !== '') return label;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const text = norm(by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
      if (text !== '') return text;
    }
    const tag = el.tagName.toLowerCase();
    const own =
      tag === 'fieldset'
        ? el.querySelector(':scope > legend')
        : tag === 'details'
          ? el.querySelector(':scope > summary')
          : tag === 'table'
            ? el.querySelector(':scope > caption')
            : kind === 'dialog'
              ? el.querySelector('h1, h2, h3, [role="heading"]')
              : null;
    return own ? norm(own.textContent) : '';
  };
  const BLOCKISH = /^(block|flex|grid|list-item|table|table-row|table-cell|table-caption|flow-root)$/;
  const linesOf = (el: Element): string[] => {
    const lines: string[] = [];
    let current = '';
    const flush = () => {
      const text = norm(current);
      if (text !== '') lines.push(text);
      current = '';
    };
    const walk = (node: Node): void => {
      if (lines.length >= 3) return;
      if (node.nodeType === Node.TEXT_NODE) {
        current += node.textContent ?? '';
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as Element;
      const tag = element.tagName.toLowerCase();
      if (element.getAttribute('aria-hidden') === 'true' || tag === 'script' || tag === 'style' || tag === 'template') return;
      const check = (element as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
      if (check && !check.call(element, { checkVisibilityCSS: true, visibilityProperty: true })) return;
      const block = tag === 'br' || BLOCKISH.test(getComputedStyle(element).display);
      if (block) flush();
      if (tag === 'select') {
        current += ` ${(element as HTMLSelectElement).selectedOptions[0]?.textContent ?? ''} `;
      } else if (tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'file', 'hidden', 'button', 'submit', 'reset', 'image'].includes((element as HTMLInputElement).type))) {
        current += ` ${(element as HTMLInputElement).value} `;
      } else {
        for (const child of Array.from(element.childNodes)) walk(child);
      }
      if (block) flush();
    };
    for (const child of Array.from(el.childNodes)) walk(child);
    flush();
    return lines.slice(0, 3);
  };
  const nth = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

  if (args.mode === 'describe') {
    let holder = target.parentElement;
    while (holder && holder !== document.body) {
      const kind = shown(holder) ? kindOf(holder) : null;
      if (kind !== null) {
        const name = ownName(holder, kind) || linesOf(holder)[0] || '';
        if (name !== '') return { status: 'described', text: `${kind} "${clip(name, 50)}"` };
      }
      holder = holder.parentElement;
    }
    return { status: 'described', text: null };
  }

  for (const old of Array.from(document.querySelectorAll(`[${args.attr}]`))) old.removeAttribute(args.attr);
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')).filter(shown);
  const modal = dialogs.reverse().find((d) => d.getAttribute('aria-modal') === 'true' || d.getAttribute('role') === 'alertdialog');
  const root = modal ?? document.body;
  const wanted = norm(args.name);
  const low = wanted.toLowerCase();
  const tierOf = (label: string): number => {
    if (label === wanted) return 0;
    const l = label.toLowerCase();
    if (l === low) return 1;
    if (l.startsWith(low) && !/[a-z0-9]/i.test(l.charAt(low.length))) return 2;
    return -1;
  };

  interface Match {
    el: Element;
    kind: string;
    tier: number;
    line: number;
    label: string;
    first: string;
    shortName: string;
  }
  const all: Array<{ el: Element; kind: string; name: string; lines: string[] }> = [];
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (el === document.body) continue;
    const kind = kindOf(el);
    if (kind === null || !shown(el)) continue;
    all.push({ el, kind, name: ownName(el, kind), lines: linesOf(el) });
  }
  const matches: Match[] = [];
  for (const candidate of all) {
    const labels: Array<[string, number]> = [
      ...(candidate.name !== '' ? [[candidate.name, 0] as [string, number]] : []),
      ...candidate.lines.map((line, i) => [line, i + 1] as [string, number]),
      ...(candidate.lines.length > 1 ? [[candidate.lines.join(' '), 1] as [string, number]] : []),
    ];
    let best: Match | null = null;
    for (const [label, line] of labels) {
      const tier = tierOf(label);
      if (tier < 0) continue;
      if (best === null || tier < best.tier || (tier === best.tier && line < best.line)) {
        best = {
          el: candidate.el,
          kind: candidate.kind,
          tier,
          line,
          label,
          first: candidate.lines[0] ?? '',
          shortName: candidate.name || candidate.lines[0] || '',
        };
      }
    }
    if (best !== null) matches.push(best);
  }
  const holds = (outer: Match, inner: Match) => outer.el !== inner.el && outer.el.contains(inner.el);
  const HEADED = ['section', 'article', 'dialog', 'form', 'group', 'details', 'navigation', 'tab panel'];
  const isHeader = (outer: Match, inner: Match) =>
    holds(outer, inner) && HEADED.includes(outer.kind) && (inner.kind === 'card' || inner.kind === 'alert') && outer.first !== '' && outer.first === inner.first;
  let kept = matches.filter((inner) => !matches.some((outer) => isHeader(outer, inner)));
  kept = kept.filter((outer) => !kept.some((inner) => holds(outer, inner) && (outer.line > 1 || inner.tier <= outer.tier)));
  if (kept.length > 0) {
    const tier = Math.min(...kept.map((m) => m.tier));
    kept = kept.filter((m) => m.tier === tier);
    const line = Math.min(...kept.map((m) => m.line));
    kept = kept.filter((m) => m.line === line);
  }
  const describe = (m: Match): string =>
    `${m.kind} "${clip(m.label)}"${m.line > 1 ? ` (its ${nth(m.line)} line; it starts "${clip(m.first, 40)}")` : ''}`;
  if (kept.length === 1) {
    const [only] = kept;
    only.el.setAttribute(args.attr, args.token);
    return { status: 'one', kind: only.kind, label: only.label, how: (['exact', 'any case', 'start'] as const)[only.tier], line: only.line, first: only.first };
  }
  if (kept.length > 1) return { status: 'many', candidates: kept.slice(0, 8).map(describe) };
  const words = low.split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const near: string[] = [];
  for (const candidate of all) {
    const name = candidate.name || candidate.lines[0] || '';
    const text = [candidate.name, ...candidate.lines].join(' ').toLowerCase();
    if (name === '' || !words.some((w) => text.includes(w))) continue;
    const entry = `${candidate.kind} "${clip(name, 50)}"`;
    if (!near.includes(entry)) near.push(entry);
    if (near.length >= 8) break;
  }
  return { status: 'none', near };
}

export interface SidewaysFinding {
  what: string;
  px: number;
}

export interface SidewaysResult {
  width: number;
  scrollers: Array<{ where: string; px: number; worst: SidewaysFinding | null }>;
  cutOff: SidewaysFinding[];
  inner: SidewaysFinding[];
  checked: string[];
}

export function sidewaysProbe(): SidewaysResult {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 40): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const implicit: Record<string, string> = {
    a: 'link',
    button: 'button',
    table: 'table',
    img: 'img',
    input: 'textbox',
    select: 'combobox',
    textarea: 'textbox',
    nav: 'navigation',
    ul: 'list',
    ol: 'list',
    li: 'listitem',
    dialog: 'dialog',
    h1: 'heading',
    h2: 'heading',
    h3: 'heading',
    h4: 'heading',
    h5: 'heading',
    h6: 'heading',
  };
  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') ?? implicit[tag] ?? null;
    const name = norm(el.getAttribute('aria-label')) || clip(norm((el as HTMLElement).innerText ?? el.textContent));
    if (role !== null) return name !== '' ? `${role} "${name}"` : role;
    return name !== '' ? `<${tag}> "${name}"` : `<${tag}>`;
  };
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element): CSSStyleDeclaration => {
    let style = styles.get(el);
    if (style === undefined) {
      style = getComputedStyle(el);
      styles.set(el, style);
    }
    return style;
  };
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { checkVisibilityCSS: true, visibilityProperty: true, checkOpacity: true, opacityProperty: true }) : true;
  };
  const scrollsSideways = (el: Element): boolean => {
    const overflow = styleOf(el).overflowX;
    return (overflow === 'auto' || overflow === 'scroll') && el.scrollWidth - el.clientWidth > 1;
  };
  const clientRight = (el: Element): number => el.getBoundingClientRect().left + el.clientLeft + el.clientWidth;
  const width = document.documentElement.clientWidth;
  const scrolling = document.scrollingElement ?? document.documentElement;
  const strict: Array<{ el: Element; where: string }> = [];
  const viewportOverflow = (() => {
    const html = styleOf(document.documentElement).overflowX;
    return html === 'visible' ? styleOf(document.body).overflowX : html;
  })();
  const pageScrolls = scrolling.scrollWidth - scrolling.clientWidth > 1 && viewportOverflow !== 'hidden' && viewportOverflow !== 'clip';
  const checked = ['the page'];
  for (const main of Array.from(document.querySelectorAll('main, [role="main"]')).filter(visible)) {
    strict.push({ el: main, where: 'the main area' });
    checked.push('the main area');
  }
  for (const dialog of Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')).filter(visible)) {
    const name = norm(dialog.getAttribute('aria-label')) || norm(dialog.querySelector('h1, h2, h3, [role="heading"]')?.textContent);
    const where = name !== '' ? `dialog "${clip(name)}"` : 'the open dialog';
    strict.push({ el: dialog, where });
    checked.push(where);
  }
  const strictSet = new Set(strict.map((s) => s.el));
  const elements = Array.from(document.body.querySelectorAll('*')).filter(visible);
  const shownSet = new Set<Element>(elements);

  const worstIn = (container: Element | null, edge: number, scrollLeft: number): SidewaysFinding | null => {
    let worst: SidewaysFinding | null = null;
    for (const el of elements) {
      if (container !== null && !container.contains(el)) continue;
      if (el === container) continue;
      let right = el.getBoundingClientRect().right + scrollLeft;
      let skip = false;
      let holder = el.parentElement;
      while (holder && holder !== container && holder !== document.body) {
        if (scrollsSideways(holder)) {
          skip = true;
          break;
        }
        const overflow = styleOf(holder).overflowX;
        if (overflow === 'hidden' || overflow === 'clip') right = Math.min(right, clientRight(holder) + scrollLeft);
        holder = holder.parentElement;
      }
      if (skip) continue;
      const px = Math.round(right - edge);
      if (px > 1 && (worst === null || px > worst.px)) worst = { what: describe(el), px };
    }
    return worst;
  };

  const scrollers: SidewaysResult['scrollers'] = [];
  if (pageScrolls) {
    scrollers.push({ where: 'the page', px: Math.round(scrolling.scrollWidth - scrolling.clientWidth), worst: worstIn(null, width, scrolling.scrollLeft) });
  }
  for (const { el, where } of strict) {
    if (!scrollsSideways(el)) continue;
    scrollers.push({ where, px: Math.round(el.scrollWidth - el.clientWidth), worst: worstIn(el, clientRight(el), el.scrollLeft) });
  }

  const cutOff: SidewaysFinding[] = [];
  const inner = new Map<Element, SidewaysFinding>();
  for (const el of elements) {
    const own = el.getBoundingClientRect();
    let right = own.right;
    let skip = false;
    if (styleOf(el).position !== 'fixed') {
      let holder = el.parentElement;
      while (holder && holder !== document.body && holder !== document.documentElement) {
        if (scrollsSideways(holder)) {
          if (!strictSet.has(holder) && !inner.has(holder)) {
            inner.set(holder, { what: describe(holder), px: Math.round(holder.scrollWidth - holder.clientWidth) });
          }
          skip = true;
          break;
        }
        const overflow = styleOf(holder).overflowX;
        if (overflow === 'hidden' || overflow === 'clip') {
          const edge = clientRight(holder);
          if (edge < width - 1) right = Math.min(right, edge);
        }
        if (styleOf(holder).position === 'fixed') break;
        holder = holder.parentElement;
      }
    }
    if (skip) continue;
    const px = Math.round(right - width);
    if (px > 1) cutOff.push({ what: describe(el), px });
  }
  const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = textWalker.nextNode(); node !== null; node = textWalker.nextNode()) {
    if (norm(node.textContent) === '' || node.parentElement === null || !shownSet.has(node.parentElement)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.width <= 1 || rect.right - width <= 1) continue;
    let right = rect.right;
    let skip = false;
    let holder: Element | null = node.parentElement;
    while (holder && holder !== document.body && holder !== document.documentElement) {
      if (scrollsSideways(holder)) {
        skip = true;
        break;
      }
      const overflow = styleOf(holder).overflowX;
      if (overflow === 'hidden' || overflow === 'clip') {
        const edge = clientRight(holder);
        if (edge < width - 1) right = Math.min(right, edge);
      }
      if (styleOf(holder).position === 'fixed') break;
      holder = holder.parentElement;
    }
    if (skip) continue;
    const px = Math.round(right - width);
    if (px > 1) cutOff.push({ what: `text "${clip(norm(node.textContent))}" in ${describe(node.parentElement)}`, px });
  }
  cutOff.sort((a, b) => b.px - a.px);
  return { width, scrollers, cutOff, inner: [...inner.values()], checked };
}

export interface ContrastPiece {
  text: string;
  ratio: number;
  needed: number;
  large: boolean;
  fontPx: number;
  weight: number;
  fg: string;
  bg: string;
}

export type ContrastResult = { status: 'measured'; pieces: ContrastPiece[] } | { status: 'unmeasurable'; reason: string };

export function contrastProbe(target: Element, args: { needle: string; ratio: number | null; styleId: string }): ContrastResult {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 40): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role');
    const name = norm(el.getAttribute('aria-label')) || clip(norm((el as HTMLElement).innerText ?? el.textContent));
    return `${role ?? `<${tag}>`}${name !== '' ? ` "${name}"` : ''}`;
  };
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx === null) return { status: 'unmeasurable', reason: 'the browser gave no 2D canvas to read colours with' };
  const paint = (colors: string[]): [number, number, number, number] => {
    ctx.clearRect(0, 0, 1, 1);
    for (const color of colors) {
      ctx.fillStyle = '#000000';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return [data[0], data[1], data[2], data[3]];
  };
  const alphaOf = (color: string): number => paint([color])[3];
  const hex = ([r, g, b]: number[]) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  const luminance = ([r, g, b]: number[]) => {
    const channel = (value: number) => {
      const c = value / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (norm(node.textContent) !== '') nodes.push(node as Text);
  }
  const chars: Array<{ ch: string; node: Text }> = [];
  for (const node of nodes) {
    for (const ch of node.textContent ?? '') {
      const space = /\s/.test(ch);
      if (space && (chars.length === 0 || chars[chars.length - 1].ch === ' ')) continue;
      chars.push({ ch: space ? ' ' : ch, node });
    }
  }
  const haystack = chars.map((c) => c.ch.toLowerCase()).join('');
  const needle = norm(args.needle).toLowerCase();
  const at = haystack.indexOf(needle);
  if (at < 0) return { status: 'unmeasurable', reason: `"${args.needle}" is not drawn as text here (it may be only an accessible label)` };
  const chosen = [...new Set(chars.slice(at, at + needle.length).filter((c) => c.ch !== ' ').map((c) => c.node))];
  const pieces: ContrastPiece[] = [];
  for (const node of chosen) {
    const host = node.parentElement;
    if (host === null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rect = Array.from(range.getClientRects()).find((r) => r.width > 0 && r.height > 0);
    if (rect === undefined) continue;
    const x = rect.left + Math.min(rect.width / 2, 4);
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
      return { status: 'unmeasurable', reason: `"${clip(norm(node.textContent))}" is outside the window, so what is drawn behind it cannot be read` };
    }
    const force = document.createElement('style');
    force.id = args.styleId;
    force.textContent = '* { pointer-events: auto !important; }';
    document.head.appendChild(force);
    const stack = document.elementsFromPoint(x, y);
    force.remove();
    const top = stack[0];
    if (top === undefined || !(top === host || host.contains(top) || top.contains(host))) {
      return { status: 'unmeasurable', reason: `something else is drawn over "${clip(norm(node.textContent))}": ${top ? describe(top) : 'nothing at all'}` };
    }
    const start = stack.indexOf(host) >= 0 ? stack.indexOf(host) : 0;
    const layers: string[] = [];
    let opaque = false;
    for (const el of stack.slice(start)) {
      const style = getComputedStyle(el);
      const tag = el.tagName.toLowerCase();
      if (['img', 'video', 'canvas', 'iframe', 'picture'].includes(tag) || (tag === 'svg' && !el.contains(host))) {
        return { status: 'unmeasurable', reason: `an image (${describe(el)}) is drawn behind the text` };
      }
      if (style.backgroundImage !== 'none') {
        return { status: 'unmeasurable', reason: `the text sits on an image or gradient (background-image on ${describe(el)})` };
      }
      if (style.filter !== 'none' || style.mixBlendMode !== 'normal' || (style.backdropFilter ?? 'none') !== 'none') {
        return { status: 'unmeasurable', reason: `a filter or blend mode on ${describe(el)} changes the colours` };
      }
      for (const pseudo of ['::before', '::after']) {
        const decoration = getComputedStyle(el, pseudo);
        if (decoration.content !== 'none' && decoration.content !== 'normal' && (decoration.backgroundImage !== 'none' || alphaOf(decoration.backgroundColor) > 0)) {
          return { status: 'unmeasurable', reason: `a decorative layer (${pseudo} on ${describe(el)}) may be drawn behind the text` };
        }
      }
      if (alphaOf(style.backgroundColor) === 0) continue;
      layers.push(style.backgroundColor);
      if (alphaOf(style.backgroundColor) === 255) {
        opaque = true;
        break;
      }
    }
    if (!opaque) {
      return { status: 'unmeasurable', reason: 'nothing opaque is drawn behind the text, so its background depends on the browser' };
    }
    for (let el: Element | null = host; el !== null; el = el.parentElement) {
      const opacity = parseFloat(getComputedStyle(el).opacity);
      if (opacity < 1) return { status: 'unmeasurable', reason: `${describe(el)} is drawn at ${Math.round(opacity * 100)}% opacity` };
    }
    const hostStyle = getComputedStyle(host);
    const fill = hostStyle.getPropertyValue('-webkit-text-fill-color') || hostStyle.color;
    if (alphaOf(fill) === 0) return { status: 'unmeasurable', reason: `the text in ${describe(host)} is transparent (it may be painted with a background clip)` };
    const background = paint([...layers].reverse());
    const bgColor = `rgb(${background[0]}, ${background[1]}, ${background[2]})`;
    const foreground = paint([bgColor, fill]);
    const lighter = Math.max(luminance(foreground), luminance(background));
    const darker = Math.min(luminance(foreground), luminance(background));
    const ratio = (lighter + 0.05) / (darker + 0.05);
    const fontPx = parseFloat(hostStyle.fontSize);
    const weight = parseInt(hostStyle.fontWeight, 10) || 400;
    const large = fontPx >= 24 || (fontPx >= 18.66 && weight >= 700);
    pieces.push({
      text: clip(norm(node.textContent), 50),
      ratio,
      needed: args.ratio ?? (large ? 3 : 4.5),
      large,
      fontPx,
      weight,
      fg: hex(foreground),
      bg: hex(background),
    });
  }
  if (pieces.length === 0) return { status: 'unmeasurable', reason: `"${args.needle}" takes up no space on screen` };
  return { status: 'measured', pieces };
}

export interface Extent {
  viewport: { width: number; height: number };
  documentHeight: number;
  sideways: number;
  scrollers: Array<{ what: string; hidden: number; clientHeight: number; scrollHeight: number }>;
}

export function extentProbe(): Extent {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 40): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'main' || el.getAttribute('role') === 'main') return 'the main area';
    const role = el.getAttribute('role');
    const name = norm(el.getAttribute('aria-label')) || clip(norm((el as HTMLElement).innerText ?? '').split(' ').slice(0, 6).join(' '));
    return `${role ?? `<${tag}>`}${name !== '' ? ` "${name}"` : ''}`;
  };
  const scrollers: Extent['scrollers'] = [];
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    const style = getComputedStyle(el);
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') continue;
    const hidden = el.scrollHeight - el.clientHeight;
    if (hidden <= 2 || el.clientHeight <= 0) continue;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    if (check && !check.call(el, { checkVisibilityCSS: true, visibilityProperty: true })) continue;
    scrollers.push({ what: describe(el), hidden, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight });
  }
  const scrolling = document.scrollingElement ?? document.documentElement;
  const sideways = Math.max(
    scrolling.scrollWidth - scrolling.clientWidth,
    ...Array.from(document.querySelectorAll('main, [role="main"]')).map((main) => main.scrollWidth - main.clientWidth),
  );
  return { viewport: { width: window.innerWidth, height: window.innerHeight }, documentHeight: scrolling.scrollHeight, sideways, scrollers };
}

export interface ClickRecord {
  landed: number;
  refused: number;
  elsewhere: string[];
  gone: boolean;
  disabledNow: boolean;
  covered: string | null;
}

export function armClicks(target: Element, key: string): void {
  const describe = (el: Element): string => {
    const name = (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${el.getAttribute('role') ?? `<${el.tagName.toLowerCase()}>`}${name !== '' ? ` "${name}"` : ''}`;
  };
  const record: { target: Element; landed: number; refused: number; elsewhere: string[]; stop: () => void } = {
    target,
    landed: 0,
    refused: 0,
    elsewhere: [],
    stop: () => {},
  };
  const onClick = (event: Event) => {
    const hit = event.target as Element | null;
    if (hit === null || !event.isTrusted) return;
    if (hit === target || target.contains(hit)) {
      const disabled = target.matches(':disabled') || target.getAttribute('aria-disabled') === 'true';
      if (disabled) record.refused += 1;
      else record.landed += 1;
      return;
    }
    record.elsewhere.push(describe(hit.nodeType === Node.ELEMENT_NODE ? hit : (hit.parentElement ?? document.body)));
  };
  window.addEventListener('click', onClick, { capture: true });
  record.stop = () => window.removeEventListener('click', onClick, { capture: true });
  (window as unknown as Record<string, unknown>)[key] = record;
}

export function readClicks(key: string): ClickRecord | null {
  const record = (window as unknown as Record<string, { target: Element; landed: number; refused: number; elsewhere: string[]; stop: () => void } | undefined>)[key];
  if (record === undefined) return null;
  record.stop();
  const target = record.target;
  const gone = !target.isConnected;
  let covered: string | null = null;
  if (!gone) {
    const rect = target.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    covered = top !== null && !(top === target || target.contains(top)) ? `<${top.tagName.toLowerCase()}>` : null;
  }
  return {
    landed: record.landed,
    refused: record.refused,
    elsewhere: record.elsewhere,
    gone,
    disabledNow: !gone && (target.matches(':disabled') || target.getAttribute('aria-disabled') === 'true'),
    covered,
  };
}

export function coverProbe(target: Element): string | null {
  const rect = target.getBoundingClientRect();
  const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (top === null) return 'nothing (the point is outside the window)';
  if (top === target || target.contains(top)) return null;
  const name = (top.getAttribute('aria-label') ?? (top as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `${top.getAttribute('role') ?? `<${top.tagName.toLowerCase()}>`}${name !== '' ? ` "${name}"` : ''}`;
}

export interface DroppedFile {
  name: string;
  type: string;
  base64: string;
}

export function dragDrop(target: Element, files: DroppedFile[]): { entered: boolean; accepted: boolean; handled: boolean } {
  const transfer = new DataTransfer();
  for (const file of files) {
    const binary = atob(file.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    transfer.items.add(new File([bytes], file.name, { type: file.type }));
  }
  const rect = target.getBoundingClientRect();
  const init: DragEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    dataTransfer: transfer,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  const fire = (type: string) => !target.dispatchEvent(new DragEvent(type, init));
  const entered = fire('dragenter');
  const accepted = fire('dragover');
  if (!accepted) {
    fire('dragleave');
    return { entered, accepted, handled: false };
  }
  const handled = fire('drop');
  return { entered, accepted, handled };
}

export function detailsState(target: Element): { isSummary: boolean; open: boolean } {
  const summary = target.closest('summary');
  const details = summary?.parentElement;
  if (!summary || !details || details.tagName.toLowerCase() !== 'details') return { isSummary: false, open: false };
  return { isSummary: true, open: (details as HTMLDetailsElement).open };
}

export function fieldValue(target: Element): { kind: 'select' | 'field' | 'other'; value: string; label: string; unreadable: boolean } {
  const tag = target.tagName.toLowerCase();
  if (tag === 'select') {
    const select = target as HTMLSelectElement;
    const option = select.selectedOptions[0];
    return { kind: 'select', value: select.value, label: (option?.textContent ?? '').replace(/\s+/g, ' ').trim(), unreadable: false };
  }
  if (tag === 'input' || tag === 'textarea') {
    const field = target as HTMLInputElement;
    return { kind: 'field', value: field.value, label: field.value, unreadable: field.validity?.badInput === true };
  }
  if ((target as HTMLElement).isContentEditable) {
    const value = (target as HTMLElement).innerText;
    return { kind: 'field', value, label: value, unreadable: false };
  }
  const text = ((target as HTMLElement).innerText ?? '').replace(/\s+/g, ' ').trim();
  return { kind: 'other', value: text, label: text, unreadable: false };
}

export function caretToEnd(target: Element): boolean {
  const field = target as HTMLInputElement;
  try {
    if (typeof field.setSelectionRange === 'function' && field.value !== undefined) {
      field.setSelectionRange(field.value.length, field.value.length);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function selectAllIn(target: Element): void {
  const field = target as HTMLInputElement;
  if (typeof field.select === 'function') field.select();
}
