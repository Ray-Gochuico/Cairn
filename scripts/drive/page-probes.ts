export const REGION_ATTR = 'data-cairn-drive-region';
export const CLICKS_KEY = '__cairnDriveClicks';
export const LAYER_ATTR = 'data-cairn-drive-layer';

export interface LayerResult {
  dialog: boolean;
  modal: boolean;
  name: string;
  popups: number;
}

export function layerProbe(_scope: Element, attr: string): LayerResult {
  for (const old of Array.from(document.querySelectorAll(`[${attr}]`))) old.removeAttribute(attr);
  const shown = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { checkVisibilityCSS: true, visibilityProperty: true }) : true;
  };
  const hiddenFromReaders = (el: Element): boolean => el.closest('[aria-hidden="true"], [inert]') !== null;
  const nameOf = (el: Element): string => {
    const labelledBy = el.getAttribute('aria-labelledby');
    const byId = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
      : '';
    const heading = el.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '';
    return (el.getAttribute('aria-label') || byId || heading).replace(/\s+/g, ' ').trim();
  };
  const topOf = (el: Element): Element => {
    let a = el;
    while (a.parentElement !== null && a.parentElement !== document.body) a = a.parentElement;
    return a;
  };
  const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], dialog[open]';
  const popupsOf = (dialog: Element): Element[] => {
    const ids = Array.from(dialog.querySelectorAll('[aria-controls], [aria-owns]')).flatMap((el) =>
      `${el.getAttribute('aria-controls') ?? ''} ${el.getAttribute('aria-owns') ?? ''}`.split(/\s+/).filter((id) => id !== ''),
    );
    const linked = ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    const home = topOf(dialog);
    const LATER = `${LAYERS}, [aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]`;
    const seenMessage = (el: Element) => {
      const rect = el.getBoundingClientRect();
      return el.matches(LAYERS) || (rect.width > 2 && rect.height > 2);
    };
    const later = Array.from(document.querySelectorAll(LATER)).filter(
      (el) => topOf(el) !== home && (home.compareDocumentPosition(topOf(el)) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && (el.parentElement?.closest(LATER) ?? null) === null && seenMessage(el),
    );
    return [...new Set([...linked, ...later])].filter((el) => !dialog.contains(el) && shown(el) && !hiddenFromReaders(el));
  };
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'LINK', 'META']);
  const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"]';
  const outsideHidden = (dialog: Element, popups: readonly Element[]): boolean => {
    let sawHidden = false;
    const closed = (el: Element): boolean => {
      if (SKIPPED.has(el.tagName) || el.matches(LIVE) || popups.includes(el) || !shown(el)) return true;
      if (hiddenFromReaders(el)) {
        sawHidden = true;
        return true;
      }
      if (Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')) return false;
      const children = Array.from(el.children);
      return children.length > 0 && children.every(closed);
    };
    for (let a: Element = dialog; a.parentElement !== null && a !== document.body; a = a.parentElement) {
      for (const sibling of Array.from(a.parentElement.children)) if (sibling !== a && !closed(sibling)) return false;
    }
    return sawHidden;
  };
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')).filter((el) => shown(el) && el.getAttribute('data-state') !== 'closed');
  if (dialogs.length === 0) return { dialog: false, modal: false, name: '', popups: 0 };
  const verdicts = dialogs.map((dialog) => {
    const popups = popupsOf(dialog);
    const why =
      dialog.getAttribute('aria-modal') === 'true'
        ? 'it is marked aria-modal'
        : dialog.getAttribute('role') === 'alertdialog'
          ? 'it is an alert dialog'
          : dialog.matches(':modal')
            ? 'it was opened as a modal dialog'
            : outsideHidden(dialog, popups)
              ? 'the page outside it is hidden from assistive technology while it is open'
              : '';
    return { dialog, popups, why };
  });
  const modal = verdicts.filter((v) => v.why !== '').at(-1);
  if (modal === undefined) {
    const top = verdicts[verdicts.length - 1];
    top.dialog.setAttribute(attr, 'dialog');
    return { dialog: true, modal: false, name: nameOf(top.dialog), popups: 0 };
  }
  modal.dialog.setAttribute(attr, 'modal');
  for (const popup of modal.popups) popup.setAttribute(attr, 'popup');
  return { dialog: true, modal: true, name: nameOf(modal.dialog), popups: modal.popups.length };
}

export interface RegionArgs {
  mode: 'mark' | 'describe';
  name: string;
  attr: string;
  token: string;
  layerAttr: string;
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
    return boxed || ringed(style.boxShadow) ? 'card' : null;
  };
  function ringed(shadow: string): boolean {
    if (shadow === '' || shadow === 'none') return false;
    const layers: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of shadow) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) {
        layers.push(current);
        current = '';
      } else current += ch;
    }
    layers.push(current);
    return layers.some((layer) => {
      const color = layer.match(/(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b|\b[a-z]+\b(?<!inset|px)/i)?.[0] ?? '';
      const alpha = color.match(/^rgba\([^)]*,\s*([\d.]+)\)$/i)?.[1] ?? color.match(/\/\s*([\d.]+%?)\s*\)$/)?.[1];
      if (color.toLowerCase() === 'transparent' || (alpha !== undefined && parseFloat(alpha) === 0)) return false;
      const lengths = (layer.replace(color, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat);
      if (lengths.length < 4) return false;
      const [x, y, blur, spread] = lengths;
      return x === 0 && y === 0 && blur === 0 && spread >= 1;
    });
  }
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
  const root = document.querySelector(`[${args.layerAttr}="modal"]`) ?? document.body;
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
    matchedLine?: string;
  }
  const all: Array<{ el: Element; kind: string; name: string; lines: string[] }> = [];
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    if (el === document.body) continue;
    const kind = kindOf(el);
    if (kind === null || !shown(el)) continue;
    all.push({ el, kind, name: ownName(el, kind), lines: linesOf(el) });
  }
  const matches: Match[] = [];
  const LATER_LINES = ['card', 'row', 'list item'];
  for (const candidate of all) {
    const lines = LATER_LINES.includes(candidate.kind) ? candidate.lines : candidate.lines.slice(0, 1);
    const labels: Array<[string, number]> = [
      ...(candidate.name !== '' ? [[candidate.name, 0] as [string, number]] : []),
      ...lines.map((line, i) => [line, i + 1] as [string, number]),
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
        if (line > 1) best.label = candidate.lines[0] ?? label;
        if (line > 1) best.matchedLine = label;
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
    `${m.kind} "${clip(m.label)}"${m.line > 1 ? ` (matched on its ${nth(m.line)} line "${clip(m.matchedLine ?? '', 50)}")` : ''}`;
  if (kept.length === 1) {
    const [only] = kept;
    only.el.setAttribute(args.attr, args.token);
    return { status: 'one', kind: only.kind, label: only.label, how: (['exact', 'any case', 'start'] as const)[only.tier], line: only.line, first: only.matchedLine ?? only.first };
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

export interface SidewaysBox {
  where: string;
  px: number;
  worst: SidewaysFinding | null;
}

export interface PartialField {
  what: string;
  px: number;
  value: string;
  axis: 'right' | 'bottom';
}

export interface SidewaysResult {
  width: number;
  scrollers: SidewaysBox[];
  clipped: SidewaysBox[];
  cutOff: SidewaysFinding[];
  inner: SidewaysFinding[];
  checked: string[];
}

export const ARIA_ROLES: readonly string[] = [
  'alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox comment complementary contentinfo definition deletion dialog',
  'directory document emphasis feed figure form generic grid gridcell group heading image img insertion link list listbox listitem log main mark marquee math menu menubar menuitem',
  'menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox',
  'sectionfooter sectionheader separator slider spinbutton status strong subscript suggestion superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip',
  'tree treegrid treeitem',
  'doc-abstract doc-acknowledgments doc-afterword doc-appendix doc-backlink doc-biblioentry doc-bibliography doc-biblioref doc-chapter doc-colophon doc-conclusion doc-cover doc-credit',
  'doc-credits doc-dedication doc-endnote doc-endnotes doc-epigraph doc-epilogue doc-errata doc-example doc-footnote doc-foreword doc-glossary doc-glossref doc-index doc-introduction',
  'doc-noteref doc-notice doc-pagebreak doc-pagefooter doc-pageheader doc-pagelist doc-part doc-preface doc-prologue doc-pullquote doc-qna doc-subtitle doc-tip doc-toc',
  'graphics-document graphics-object graphics-symbol',
].flatMap((line) => line.split(' '));

export interface MainArea {
  path: string;
  selector: string;
  hidden: string | null;
  empty: boolean;
}

export interface MainAreas {
  mains: MainArea[];
  skipped: string[];
  loading: Array<{ path: string; selector: string; inside: number[] }>;
  open: { kind: 'menu' | 'list'; name: string; hidesRest: boolean } | null;
  dialogOver: boolean;
  modal: { path: string; drawn: boolean } | null;
}

export function mainAreasProbe(args: { roles: readonly string[]; layerAttr: string }): MainAreas {
  const RESTORES =
    'atomic braillelabel brailleroledescription busy controls current describedby description details flowto keyshortcuts label labeledby labelledby live owns relevant roledescription'.split(' ');
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    for (let node: Element | null = el; node !== null && node !== document.documentElement; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      const role = node.getAttribute('role');
      const here = node;
      const kin = here.parentElement === null ? [] : Array.from(here.parentElement.children).filter((other) => other.tagName === here.tagName);
      const nth = kin.length > 1 ? `:nth-of-type(${kin.indexOf(here) + 1})` : '';
      parts.unshift(node.id !== '' ? `${tag}#${node.id}` : role !== null && role.trim() !== '' ? `${tag}[role=${role.trim()}]${nth}` : `${tag}${nth}`);
      if (node.id !== '' || tag === 'body') break;
    }
    return parts.length === 0 ? 'html' : parts.join(' > ');
  };
  const selectorOf = (el: Element): string => {
    const parts: string[] = [];
    for (let node: Element = el; node.parentElement !== null; node = node.parentElement) {
      parts.unshift(`${node.tagName.toLowerCase()}:nth-child(${Array.prototype.indexOf.call(node.parentElement.children, node) + 1})`);
    }
    return ['html', ...parts].join(' > ');
  };
  const keepsItsWords = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return style.contentVisibility === 'hidden' && style.display !== 'inline' && style.display !== 'contents';
  };
  const keptBack = (el: Element): boolean => {
    let box = el;
    while (box.parentElement !== null && getComputedStyle(box).display === 'contents') box = box.parentElement;
    if (!box.checkVisibility()) return true;
    if (box === el) return false;
    if (box instanceof HTMLDetailsElement && !box.open) return !(box.querySelector(':scope > summary')?.contains(el) ?? false);
    return keepsItsWords(box);
  };
  const notDrawn = (el: Element): string | null => {
    const marked = el.closest('[hidden]');
    if (marked !== null) return marked === el ? 'it has the hidden attribute' : `${pathOf(marked)} around it has the hidden attribute`;
    for (let node: Element | null = el; node !== null; node = node.parentElement) {
      if (getComputedStyle(node).display === 'none') return node === el ? 'it is display none' : `${pathOf(node)} around it is display none`;
    }
    const visibility = getComputedStyle(el).visibility;
    if (visibility === 'hidden' || visibility === 'collapse') return `it is visibility ${visibility}`;
    if (keptBack(el)) return 'a box around it keeps the browser from drawing it';
    return keepsItsWords(el) ? 'it is content-visibility hidden' : null;
  };
  const modal = document.querySelector('dialog:modal');
  const quiet = (el: Element): boolean => !['', 'false', 'undefined'].includes((el.getAttribute('aria-hidden') ?? '').toLowerCase());
  const hiddenBy = (el: Element): string | null => {
    if (modal !== null && !modal.contains(el)) return `the modal ${pathOf(modal)}`;
    for (let node: Element | null = el; node !== null; node = node.parentElement) if (quiet(node)) return `aria-hidden on ${pathOf(node)}`;
    const inert = el.closest('[inert]');
    return inert === null ? null : `inert on ${pathOf(inert)}`;
  };
  const shown = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const keepsItsRole = (el: Element): boolean =>
    RESTORES.some((name) => el.hasAttribute(`aria-${name}`)) ||
    !Number.isNaN(parseInt(el.getAttribute('tabindex') ?? '', 10)) ||
    ['true', 'plaintext-only'].includes((el as HTMLElement).contentEditable);
  const named = (el: Element): boolean =>
    el.hasAttribute('title') ||
    (el.getAttribute('aria-label') ?? '').trim() !== '' ||
    `${el.getAttribute('aria-labelledby') ?? ''} ${el.getAttribute('aria-labeledby') ?? ''}`.split(/\s+/).some((id) => id !== '' && document.getElementById(id) !== null);
  const roleOf = (el: Element): { main: boolean; by: string | null } => {
    const own = el instanceof HTMLElement && el.localName === 'main';
    for (const token of (el.getAttribute('role') ?? '').toLowerCase().split(/[ \t\n\f\r]+/)) {
      if (!args.roles.includes(token)) continue;
      if ((token === 'region' || token === 'form') && !named(el)) continue;
      if (token === 'none' || token === 'presentation') return { main: own && keepsItsRole(el), by: token };
      return { main: token === 'main', by: token };
    }
    return { main: own, by: null };
  };
  const mains: Element[] = [];
  const skipped: string[] = [];
  for (const el of Array.from(document.querySelectorAll('main, [role]'))) {
    const { main, by } = roleOf(el);
    if (main) {
      const why = notDrawn(el);
      if (why === null) mains.push(el);
      else skipped.push(`${pathOf(el)} is not counted: ${why}`);
    } else if (el.localName === 'main') skipped.push(`${pathOf(el)} is not counted: its role attribute makes it ${by}`);
    else if (/(^|[ \t\n\f\r])main([ \t\n\f\r]|$)/i.test(el.getAttribute('role') ?? '')) skipped.push(`${pathOf(el)} is not counted: its role is ${by}`);
  }
  const loading = Array.from(document.querySelectorAll('[role="status"][aria-label="Loading page"]')).map((el) => ({
    path: pathOf(el),
    selector: selectorOf(el),
    inside: mains.flatMap((main, i) => (main.contains(el) ? [i] : [])),
  }));
  const LAYERS = ['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip'];
  const reachable = (el: Element): boolean => {
    if (quiet(el) || el.matches('[inert], [aria-live], [role="status"], [role="alert"], [role="log"], script, style, template, noscript') || LAYERS.includes(roleOf(el).by ?? '')) return false;
    const words = Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '');
    if ((words || el.matches('a[href], button, input, select, textarea, img:not([alt=""]), iframe')) && el.checkVisibility({ visibilityProperty: true })) return true;
    return Array.from(el.children).some(reachable);
  };
  const nameOf = (el: Element): string => {
    const label = (el.getAttribute('aria-label') ?? '').trim();
    const ids = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/);
    return (label !== '' ? label : ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ')).replace(/\s+/g, ' ').trim();
  };
  const layers = Array.from(document.querySelectorAll('[role]')).filter(
    (el) => ['menu', 'listbox'].includes(roleOf(el).by ?? '') && shown(el) && el.getAttribute('data-state') !== 'closed' && hiddenBy(el) === null && !mains.some((main) => main.contains(el)),
  );
  const open = layers.at(-1);
  const dialog = document.querySelector(`[${args.layerAttr}="modal"]`);
  return {
    mains: mains.map((el) => ({ path: pathOf(el), selector: selectorOf(el), hidden: hiddenBy(el), empty: el.childElementCount === 0 && (el.textContent ?? '').trim() === '' })),
    skipped,
    loading,
    open: open === undefined ? null : { kind: roleOf(open).by === 'menu' ? 'menu' : 'list', name: nameOf(open), hidesRest: !reachable(document.body) },
    dialogOver: dialog !== null && (dialog === modal || (!mains.some((main) => main.contains(dialog)) && (hiddenBy(dialog) === null || open !== undefined))),
    modal: modal === null ? null : { path: pathOf(modal), drawn: shown(modal) },
  };
}

export function partialFieldsIn(scope: Element): { checked: number; partial: PartialField[] } {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 40): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const TEXT_TYPES = ['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number'];
  const fields = Array.from(scope.querySelectorAll('input, textarea')).filter((el) => {
    if (el instanceof HTMLInputElement && !TEXT_TYPES.includes(el.type.toLowerCase())) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { checkVisibilityCSS: true, visibilityProperty: true }) : true;
  }) as Array<HTMLInputElement | HTMLTextAreaElement>;
  const nameOf = (el: HTMLInputElement | HTMLTextAreaElement): string => {
    const byId = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => (id === '' ? '' : (document.getElementById(id)?.textContent ?? '')))
      .join(' ');
    const label = norm(el.getAttribute('aria-label')) || norm(byId) || norm(Array.from(el.labels ?? []).map((l) => Array.from(l.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(' ')).join(' ')) || norm(el.getAttribute('placeholder')) || norm(el.getAttribute('name'));
    return label !== '' ? `textbox "${clip(label)}"` : 'a textbox with no name';
  };
  const partial: PartialField[] = [];
  for (const el of fields) {
    const across = Math.round(el.scrollWidth - el.clientWidth);
    const down = el instanceof HTMLTextAreaElement ? Math.round(el.scrollHeight - el.clientHeight) : 0;
    if (across > 1) partial.push({ what: nameOf(el), px: across, value: clip(el.value), axis: 'right' });
    else if (down > 1) partial.push({ what: nameOf(el), px: down, value: clip(el.value), axis: 'bottom' });
  }
  return { checked: fields.length, partial };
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

  const widest = (): SidewaysFinding | null => {
    let best: SidewaysFinding | null = null;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const px = Math.round(el.getBoundingClientRect().right + scrolling.scrollLeft - width);
      if (px > 1 && (best === null || px > best.px)) best = { what: `${describe(el)}${shownSet.has(el) ? '' : ' (not visible)'} sets the page width`, px };
    }
    return best;
  };
  const scrollers: SidewaysBox[] = [];
  const clipped: SidewaysBox[] = [];
  if (pageScrolls) {
    scrollers.push({ where: 'the page', px: Math.round(scrolling.scrollWidth - scrolling.clientWidth), worst: worstIn(null, width, scrolling.scrollLeft) ?? widest() });
  }
  for (const { el, where } of strict) {
    const hidden = Math.round(el.scrollWidth - el.clientWidth);
    if (hidden <= 1) continue;
    const overflow = styleOf(el).overflowX;
    if (overflow === 'auto' || overflow === 'scroll') scrollers.push({ where, px: hidden, worst: worstIn(el, clientRight(el), el.scrollLeft) });
    else if (overflow === 'hidden' || overflow === 'clip') clipped.push({ where, px: hidden, worst: worstIn(el, clientRight(el), el.scrollLeft) });
  }
  const fieldSet = new Set<Element>(Array.from(document.querySelectorAll('input, textarea')));
  for (const el of elements) {
    if (strictSet.has(el) || fieldSet.has(el)) continue;
    const style = styleOf(el);
    if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue;
    if (style.textOverflow === 'ellipsis' || el.clientWidth <= 2 || el.clientHeight <= 2) continue;
    const hidden = Math.round(el.scrollWidth - el.clientWidth);
    if (hidden <= 1) continue;
    if (clipped.length < 12) clipped.push({ where: describe(el), px: hidden, worst: worstIn(el, clientRight(el), el.scrollLeft) });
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
  return { width, scrollers, clipped, cutOff, inner: [...inner.values()], checked };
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
  line: number;
  at: 'left end' | 'middle' | 'right end';
  opacity: number;
  node: number;
}

export type ContrastResult = { status: 'measured'; pieces: ContrastPiece[]; points: number; lines: number } | { status: 'unmeasurable'; reason: string };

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
  type Rgba = [number, number, number, number];
  const paint = (color: string): Rgba => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return [data[0] / 255, data[1] / 255, data[2] / 255, data[3] / 255];
  };
  const over = (top: Rgba, bottom: Rgba): Rgba => {
    const alpha = top[3] + bottom[3] * (1 - top[3]);
    if (alpha === 0) return [0, 0, 0, 0];
    const mix = (i: number) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / alpha;
    return [mix(0), mix(1), mix(2), alpha];
  };
  const bytes = (color: Rgba): number[] => color.slice(0, 3).map((c) => Math.round(c * 255));
  const hex = (rgb: number[]) => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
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
  const chars: Array<{ ch: string; node: Text; offset: number; size: number }> = [];
  for (const node of nodes) {
    let offset = 0;
    for (const ch of node.textContent ?? '') {
      const space = /\s/.test(ch);
      const size = ch.length;
      if (!(space && (chars.length === 0 || chars[chars.length - 1].ch === ' '))) chars.push({ ch: space ? ' ' : ch, node, offset, size });
      offset += size;
    }
  }
  const haystack = chars.map((c) => c.ch.toLowerCase()).join('');
  const needle = norm(args.needle).toLowerCase();
  const at = haystack.indexOf(needle);
  if (at < 0) return { status: 'unmeasurable', reason: `"${args.needle}" is not drawn as text here (it may be only an accessible label)` };
  const spans = new Map<Text, { start: number; end: number }>();
  for (const c of chars.slice(at, at + needle.length)) {
    if (c.ch === ' ') continue;
    const span = spans.get(c.node);
    spans.set(c.node, span === undefined ? { start: c.offset, end: c.offset + c.size } : { start: Math.min(span.start, c.offset), end: Math.max(span.end, c.offset + c.size) });
  }
  const lineTops: number[] = [];
  const lineOf = (top: number): number => {
    let index = lineTops.findIndex((t) => Math.abs(t - top) < 2);
    if (index < 0) {
      lineTops.push(top);
      lineTops.sort((a, b) => a - b);
      index = lineTops.findIndex((t) => Math.abs(t - top) < 2);
    }
    return index;
  };
  const samples: Array<{ node: Text; order: number; host: Element; x: number; y: number; top: number; at: ContrastPiece['at'] }> = [];
  let order = -1;
  for (const [node, span] of spans) {
    order += 1;
    const host = node.parentElement;
    if (host === null) continue;
    const range = document.createRange();
    range.setStart(node, span.start);
    range.setEnd(node, span.end);
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const y = rect.top + rect.height / 2;
      const inset = Math.min(2, rect.width / 4);
      const spots: Array<[number, ContrastPiece['at']]> =
        rect.width < 8 ? [[rect.left + rect.width / 2, 'middle']] : [[rect.left + inset, 'left end'], [rect.left + rect.width / 2, 'middle'], [rect.right - inset, 'right end']];
      for (const [x, spot] of spots) samples.push({ node, order, host, x, y, top: rect.top, at: spot });
      lineOf(rect.top);
    }
  }
  const where = (sample: { top: number; at: string }) => `at the ${sample.at} of line ${lineOf(sample.top) + 1}`;
  const pieces: ContrastPiece[] = [];
  for (const sample of samples) {
    const { node, host, x, y } = sample;
    const label = `"${clip(norm(node.textContent))}" ${where(sample)}`;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
      return { status: 'unmeasurable', reason: `${label} is outside the window, so what is drawn behind it cannot be read` };
    }
    const force = document.createElement('style');
    force.id = args.styleId;
    force.textContent = '* { pointer-events: auto !important; }';
    document.head.appendChild(force);
    const stack = document.elementsFromPoint(x, y);
    force.remove();
    const top = stack[0];
    if (top !== host) {
      return { status: 'unmeasurable', reason: `something is drawn over ${label}: ${top ? describe(top) : 'nothing at all'}` };
    }
    const faded: Array<{ el: Element; opacity: number }> = [];
    for (let el: Element | null = host; el !== null; el = el.parentElement) {
      const opacity = parseFloat(getComputedStyle(el).opacity);
      if (opacity < 1) faded.unshift({ el, opacity });
    }
    const depthOf = (el: Element) => faded.filter((f) => f.el === el || f.el.contains(el)).length;
    const layers: Array<{ color: Rgba; depth: number }> = [];
    let opaque = false;
    for (const el of stack) {
      const style = getComputedStyle(el);
      if (el !== host && !el.contains(host)) {
        for (let a: Element | null = el; a !== null && !a.contains(host); a = a.parentElement) {
          const layerOpacity = parseFloat(getComputedStyle(a).opacity);
          if (layerOpacity < 1) return { status: 'unmeasurable', reason: `a layer behind the text (${describe(a)}) is drawn at ${Math.round(layerOpacity * 100)}% opacity` };
        }
      }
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
        if (decoration.content !== 'none' && decoration.content !== 'normal' && (decoration.backgroundImage !== 'none' || paint(decoration.backgroundColor)[3] > 0)) {
          return { status: 'unmeasurable', reason: `a decorative layer (${pseudo} on ${describe(el)}) may be drawn behind the text` };
        }
      }
      const color = paint(style.backgroundColor);
      if (color[3] === 0) continue;
      const depth = depthOf(el);
      layers.push({ color, depth });
      if (color[3] === 1 && depth === 0) {
        opaque = true;
        break;
      }
    }
    if (!opaque) {
      return { status: 'unmeasurable', reason: 'nothing opaque is drawn behind the text outside a faded box, so its background depends on the browser' };
    }
    const hostStyle = getComputedStyle(host);
    const fill = paint(hostStyle.getPropertyValue('-webkit-text-fill-color') || hostStyle.color);
    if (fill[3] === 0) return { status: 'unmeasurable', reason: `the text in ${describe(host)} is transparent (it may be painted with a background clip)` };
    const render = (depth: number, items: Array<{ color: Rgba; depth: number }>): Rgba => {
      let result: Rgba = [0, 0, 0, 0];
      let i = 0;
      while (i < items.length) {
        if (items[i].depth === depth) {
          result = over(items[i].color, result);
          i += 1;
          continue;
        }
        let j = i;
        while (j < items.length && items[j].depth > depth) j += 1;
        const inner = render(depth + 1, items.slice(i, j));
        result = over([inner[0], inner[1], inner[2], inner[3] * faded[depth].opacity], result);
        i = j;
      }
      return result;
    };
    const bottomUp = [...layers].reverse();
    const background = bytes(render(0, bottomUp));
    const foreground = bytes(render(0, [...bottomUp, { color: fill, depth: faded.length }]));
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
      line: lineOf(sample.top) + 1,
      at: sample.at,
      opacity: faded.reduce((product, f) => product * f.opacity, 1),
      node: sample.order,
    });
  }
  if (pieces.length === 0) return { status: 'unmeasurable', reason: `"${args.needle}" takes up no space on screen` };
  return { status: 'measured', pieces, points: pieces.length, lines: lineTops.length };
}

export interface Extent {
  viewport: { width: number; height: number };
  documentHeight: number;
  sideways: number;
  scrollers: Array<{ what: string; hidden: number; clientHeight: number; scrollHeight: number }>;
  sidewaysInside: Array<{ what: string; hidden: number }>;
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
  const sidewaysInside: Extent['sidewaysInside'] = [];
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    const style = getComputedStyle(el);
    const across = el.scrollWidth - el.clientWidth;
    if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && across > 1 && el.clientWidth > 0 && !el.matches('main, [role="main"]')) {
      const visibleAcross = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
      if (!visibleAcross || visibleAcross.call(el, { checkVisibilityCSS: true, visibilityProperty: true })) sidewaysInside.push({ what: describe(el), hidden: across });
    }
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
  return { viewport: { width: window.innerWidth, height: window.innerHeight }, documentHeight: scrolling.scrollHeight, sideways, scrollers, sidewaysInside };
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
  const holder = window as unknown as Record<string, { target: Element; landed: number; refused: number; elsewhere: string[]; stop: () => void } | undefined>;
  const record = holder[key];
  if (record === undefined) return null;
  record.stop();
  delete holder[key];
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

export type TextState = 'drawn' | 'reader' | 'label' | 'unsure' | 'hidden';

export interface TextFound {
  state: TextState;
  exact: boolean;
  crosses: boolean;
  where: string;
  what: string;
  matched: string;
  shows: string;
  reason: string;
  ariaHidden: boolean;
  broughtToMiddle: boolean;
  byName: boolean;
  partly?: string;
}

export interface TextArgs {
  needle: string;
  mode: 'default' | 'full' | 'region';
  styleId: string;
  markAttr: string;
  placeCap: number;
  nameCap: number;
  also?: { selector: string; place: string };
}

export interface DatedField {
  name: string;
  value: string;
}

export interface TextProbeResult {
  root: 'ready' | 'loading' | 'empty' | 'missing';
  away: boolean;
  blank: boolean;
  found: TextFound[];
  dated: DatedField[];
  judged: number;
  left: number;
  leftExact: number;
}

export const PLACE_CAP = 40;
export const NAME_CAP = 40;

export function wholeWordsAt(text: string, at: number, needle: string): boolean {
  if (needle === '' || text.slice(at, at + needle.length) !== needle) return false;
  const word = /[\p{L}\p{N}_]/u;
  const digit = /\p{Nd}/u;
  const point = /^[.,]$/;
  const signAt = (i: number) => /^[−+]$/.test(text.charAt(i)) || (text.charAt(i) === '-' && !/[\p{L}\p{N})\]}]/u.test(text.charAt(i - 1)));
  const currency = /\p{Sc}/u;
  const before = text.charAt(at - 1);
  const after = text.charAt(at + needle.length);
  if ((word.test(needle.charAt(0)) && word.test(before)) || (word.test(needle.charAt(needle.length - 1)) && word.test(after))) return false;
  if (!digit.test(needle)) return true;
  if (digit.test(after) || (point.test(after) && digit.test(text.charAt(at + needle.length + 1)))) return false;
  if (digit.test(before) || (point.test(before) && digit.test(text.charAt(at - 2)))) return false;
  const first = needle.charAt(0);
  const amountStart = digit.test(first) || currency.test(first);
  return !(amountStart && (signAt(at - 1) || (currency.test(before) && signAt(at - 2))));
}

export function touchingAt(text: string, at: number, length: number): string {
  const word = /[\p{L}\p{N}_]/u;
  const digit = /\p{Nd}/u;
  const point = /^[.,]$/;
  const signAt = (i: number) => /^[−+]$/.test(text.charAt(i)) || (text.charAt(i) === '-' && !/[\p{L}\p{N})\]}]/u.test(text.charAt(i - 1)));
  const currency = /\p{Sc}/u;
  const place = text.slice(at, at + length);
  const amount = digit.test(place);
  let start = at;
  let end = at + length;
  const first = place.charAt(0);
  const last = place.charAt(place.length - 1);
  const runsOn = (from: number) => word.test(text.charAt(from)) || (point.test(text.charAt(from)) && digit.test(text.charAt(from + 1)) && (amount || digit.test(text.charAt(from - 1))));
  const runsBack = (from: number) => word.test(text.charAt(from)) || (point.test(text.charAt(from)) && digit.test(text.charAt(from - 1)) && (amount || digit.test(text.charAt(from + 1))));
  const touchesAfter = (word.test(last) && word.test(text.charAt(end))) || (amount && runsOn(end));
  const signed = (digit.test(first) || currency.test(first)) && (signAt(at - 1) || (currency.test(text.charAt(at - 1)) && signAt(at - 2)));
  const touchesBefore = (word.test(first) && word.test(text.charAt(at - 1))) || (amount && (runsBack(at - 1) || signed));
  if (touchesAfter) while (end < text.length && runsOn(end)) end += 1;
  if (touchesBefore) {
    while (start > 0 && runsBack(start - 1)) start -= 1;
    if (start > 0 && currency.test(text.charAt(start - 1)) && digit.test(text.charAt(start))) start -= 1;
    if (start > 0 && signAt(start - 1) && (digit.test(text.charAt(start)) || currency.test(text.charAt(start)))) start -= 1;
  }
  return text.slice(start, end);
}

export function inPage<A, R>(probe: (scope: Element, args: A) => R, helpers: ReadonlyArray<(...args: never[]) => unknown>): (scope: Element, args: A) => R {
  const defined = helpers.map((helper) => `const ${helper.name} = ${helper.toString()};`).join('\n');
  return new Function('scope', 'args', `${defined}\nreturn (${probe.toString()})(scope, args);`) as (scope: Element, args: A) => R;
}

export async function textProbe(scope: Element, args: TextArgs): Promise<TextProbeResult> {
  const norm = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
  const clip = (text: string, max = 60): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);
  const implicit: Record<string, string> = {
    a: 'link', button: 'button', p: 'paragraph', li: 'listitem', td: 'cell', th: 'columnheader', label: 'label', table: 'table', nav: 'navigation',
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', select: 'combobox', textarea: 'textbox', input: 'textbox', img: 'img',
  };
  const INPUT_ROLES: Record<string, string> = { image: 'button', button: 'button', submit: 'button', reset: 'button', checkbox: 'checkbox', radio: 'radio' };
  const describe = (el: Element, text?: string): string => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') ?? (el instanceof HTMLInputElement ? INPUT_ROLES[el.type] : undefined) ?? implicit[tag] ?? `<${tag}>`;
    const name = text ?? (norm(el.getAttribute('aria-label')) || norm((el as HTMLElement).innerText ?? el.textContent));
    return name !== '' ? `${role} "${clip(name)}"` : role;
  };
  const appRoot = document.getElementById('root');
  const rootState: TextProbeResult['root'] =
    appRoot === null ? 'missing' : appRoot.childElementCount === 0 ? 'empty' : document.querySelector('[role="status"][aria-label="Loading page"]') ? 'loading' : 'ready';
  const styleCache = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element): CSSStyleDeclaration => {
    let style = styleCache.get(el);
    if (style === undefined) {
      style = getComputedStyle(el);
      styleCache.set(el, style);
    }
    return style;
  };
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const alphaOf = (color: string): number => {
    if (ctx === null) return color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(color) ? 0 : 255;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3];
  };
  const visibleNow = (el: Element, opacity: boolean): boolean => {
    const check = (el as Element & { checkVisibility?: (o: object) => boolean }).checkVisibility;
    return check ? check.call(el, { visibilityProperty: true, checkOpacity: opacity, opacityProperty: opacity }) : true;
  };
  const CUT_WIDTH_PX = 1;
  const LAYOUT_UNIT_PX = 1 / 64;
  const REDRAW_LIMIT_MS = 1000;
  const ellipsisWidth = (style: CSSStyleDeclaration): number => {
    if (ctx === null) return parseFloat(style.fontSize);
    ctx.font = style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return ctx.measureText('…').width;
  };
  const inMain = (el: Element) => el.closest('main, [role="main"]') !== null;
  const inDialog = (el: Element) => el.closest('[role="dialog"], [role="alertdialog"], dialog') !== null;
  const LANDMARK = 'aside, nav, [role="navigation"], [role="complementary"]';
  const isSidebar = (el: Element): boolean => el.matches(LANDMARK) && !inMain(el) && !inDialog(el) && (el.parentElement?.querySelector('main, [role="main"]') ?? null) !== null;
  const BLOCKISH = /^(block|flex|grid|list-item|table|table-row|table-cell|table-caption|table-row-group|table-header-group|table-footer-group|flow-root|inline-block|inline-flex|inline-grid|inline-table)$/;
  const SKIP = new Set(['script', 'style', 'template', 'noscript', 'option', 'optgroup', 'datalist']);
  const DATED_TYPES = ['date', 'time', 'datetime-local', 'month', 'week'];
  const DATED_INPUT = (el: Element): boolean => el.tagName.toLowerCase() === 'input' && DATED_TYPES.includes((el as HTMLInputElement).type);
  const TEXT_INPUT = (el: Element): boolean =>
    el.tagName.toLowerCase() === 'textarea' ||
    (el.tagName.toLowerCase() === 'input' && !['checkbox', 'radio', 'file', 'hidden', 'button', 'submit', 'reset', 'image', 'range', 'color', ...DATED_TYPES].includes((el as HTMLInputElement).type));
  const fieldName = (el: Element): string => {
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .filter((id) => id !== '')
      .map((id) => norm(document.getElementById(id)?.textContent))
      .join(' ');
    const labels = Array.from((el as HTMLInputElement).labels ?? [])
      .map((label) => norm(label.textContent))
      .join(' ');
    return norm(el.getAttribute('aria-label')) || norm(labelledBy) || norm(labels) || norm(el.getAttribute('title'));
  };

  interface Slot {
    node: Text | null;
    offset: number;
    field: Element | null;
  }
  let flat = '';
  let slots: Slot[] = [];
  let blockAt: boolean[] = [];
  let named: Element[] = [];
  let dated: Array<{ el: Element; value: string }> = [];
  const space = (boundary: boolean) => {
    if (flat === '') return;
    if (flat.endsWith(' ')) {
      if (boundary) blockAt[flat.length - 1] = true;
      return;
    }
    flat += ' ';
    slots.push({ node: null, offset: 0, field: null });
    blockAt.push(boundary);
  };
  const addField = (el: Element, value: string) => {
    const text = norm(value);
    if (text === '') return;
    space(false);
    for (const ch of text) {
      flat += ch;
      slots.push({ node: null, offset: 0, field: el });
      blockAt.push(false);
    }
    space(false);
  };
  const fieldText = (el: Element): string => {
    if (el.tagName.toLowerCase() === 'select') return (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? '';
    const value = (el as HTMLInputElement).value;
    return value !== '' ? value : (el.getAttribute('placeholder') ?? '');
  };
  const walk = (el: Element): void => {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return;
    if (args.mode === 'default' && isSidebar(el)) return;
    if (!visibleNow(el, false)) return;
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('alt') || el.hasAttribute('title')) named.push(el);
    const block = tag === 'br' || BLOCKISH.test(styleOf(el).display);
    if (block) space(true);
    if (tag === 'select') {
      addField(el, fieldText(el));
    } else if (DATED_INPUT(el)) {
      const value = (el as HTMLInputElement).value;
      if (value !== '') dated.push({ el, value });
    } else if (TEXT_INPUT(el)) {
      addField(el, fieldText(el));
    } else {
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (styleOf(el).visibility !== 'visible') continue;
          const data = child.textContent ?? '';
          for (let i = 0; i < data.length; i++) {
            if (/\s/.test(data[i])) {
              if (flat === '' || flat.endsWith(' ')) continue;
              flat += ' ';
            } else {
              flat += data[i];
            }
            slots.push({ node: child as Text, offset: i, field: null });
            blockAt.push(false);
          }
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          walk(child as Element);
        }
      }
    }
    if (block) space(true);
  };
  const also = args.also;
  const collect = () => {
    flat = '';
    slots = [];
    blockAt = [];
    named = [];
    dated = [];
    walk(scope);
    if (also === undefined) return;
    for (const el of Array.from(document.querySelectorAll(also.selector))) {
      if (el === scope || scope.contains(el) || (el.parentElement?.closest(also.selector) ?? null) !== null) continue;
      space(true);
      walk(el);
    }
  };
  if (!scope.isConnected) return { root: rootState, away: true, blank: false, found: [], dated: [], judged: 0, left: 0, leftExact: 0 };
  collect();
  const blank = norm(flat) === '' && named.length === 0;

  const needle = norm(args.needle);
  const isStrict = (text: string, at: number): boolean => wholeWordsAt(text, at, needle);

  const viewportRect = () => ({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
  type Box = { left: number; top: number; right: number; bottom: number };
  const intersect = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  const empty = (b: Box) => b.right - b.left < 1 || b.bottom - b.top < 1;
  const outOfFlow = (el: Element) => ['absolute', 'fixed'].includes(styleOf(el).position);
  const paddingBoxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { left: r.left + el.clientLeft, top: r.top + el.clientTop, right: r.left + el.clientLeft + el.clientWidth, bottom: r.top + el.clientTop + el.clientHeight };
  };
  const contentBoxOf = (el: Element): Box => {
    const style = styleOf(el);
    const p = paddingBoxOf(el);
    return { left: p.left + parseFloat(style.paddingLeft), top: p.top + parseFloat(style.paddingTop), right: p.right - parseFloat(style.paddingRight), bottom: p.bottom - parseFloat(style.paddingBottom) };
  };
  const CLIP_MARGIN = /^(?:(content-box|padding-box|border-box)\s*)?(?:(\d*\.?\d+(?:e[+-]?\d+)?)px)?$/;
  const atLayoutSize = (el: Element): boolean => {
    for (let a: Element | null = el; a !== null; a = a.parentElement) {
      if (a instanceof SVGElement) return false;
      const style = styleOf(a);
      if (style.transform !== '' && style.transform !== 'none' && !/^matrix\(1, 0, 0, 1, [^,]+, [^,]+\)$/.test(style.transform)) return false;
      if (style.translate !== '' && style.translate !== 'none' && parseFloat(style.translate.split(/\s+/)[2] ?? '0') !== 0) return false;
      if (style.scale !== '' && style.scale !== 'none' && !style.scale.split(/\s+/).every((n) => Number(n) === 1)) return false;
      if (style.rotate !== '' && style.rotate !== 'none' && parseFloat(style.rotate.split(/\s+/).pop() ?? '') !== 0) return false;
      const path = style.getPropertyValue('offset-path');
      if (path !== '' && path !== 'none') return false;
      const zoom = style.getPropertyValue('zoom');
      if (zoom !== '' && Number(zoom) !== 1) return false;
    }
    return true;
  };
  const clipEdge = (el: Element): Box | 'unread' | 'scaled' | null => {
    const style = styleOf(el);
    if (style.overflowX !== 'clip' || style.overflowY !== 'clip') return null;
    const value = style.getPropertyValue('overflow-clip-margin').trim();
    const match = CLIP_MARGIN.exec(value);
    if (value === '' || match === null) return 'unread';
    const named = match[1] ?? 'padding-box';
    const by = parseFloat(match[2] ?? '0');
    if (named === 'padding-box' && by === 0) return null;
    if (!atLayoutSize(el)) return 'scaled';
    const r = el.getBoundingClientRect();
    const from = named === 'border-box' ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : named === 'content-box' ? contentBoxOf(el) : paddingBoxOf(el);
    return { left: from.left - by, top: from.top - by, right: from.right + by, bottom: from.bottom + by };
  };
  const measureOf = (el: Element): { width: number; height: number } => {
    const edge = clipEdge(el);
    return edge === null || typeof edge === 'string' ? el.getBoundingClientRect() : { width: edge.right - edge.left, height: edge.bottom - edge.top };
  };
  const readerBox = (el: Element) => {
    const r = measureOf(el);
    return outOfFlow(el) && r.width <= 2 && r.height <= 2;
  };
  const squeezeOf = (el: Element): string | null => {
    const r = measureOf(el);
    const style = styleOf(el);
    const px = (n: number) => `${Math.round(n * 10) / 10} px`;
    const narrow = style.overflowX !== 'visible' && r.width <= 2;
    const flat = style.overflowY !== 'visible' && r.height <= 2;
    if (narrow && flat) return `squeezed to ${px(r.width)} wide and ${px(r.height)} high`;
    if (narrow) return `squeezed to ${px(r.width)} wide`;
    if (flat) return `squeezed to ${px(r.height)} high`;
    return null;
  };
  type Clipped = { box: Box | null; by: Element | 'page' | null; byEllipsis: boolean; reader: boolean; part: Box; cutBy: Element | 'page' | null; cutByEllipsis: boolean; unread: Element | null };
  type Clip = { box: Box | null; by: Element | null; reader: boolean; area: Box | null; scroller: boolean; ellipsis: boolean; unread: boolean };
  const OWN_BOX = /^(block|flex|grid|list-item|flow-root|table|table-.*)$/;
  const ownLineText = (el: Element): Node[] => {
    const nodes: Node[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        return node !== el && OWN_BOX.test(styleOf(node as Element).display) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) nodes.push(node);
    return nodes;
  };
  const lineStarts = new Map<Element, Array<{ top: number; bottom: number; left: number; right: number }>>();
  const glyphsOfLines = (el: Element) => {
    let lines = lineStarts.get(el);
    if (lines !== undefined) return lines;
    lines = [];
    const range = document.createRange();
    for (const node of ownLineText(el)) {
      const data = node.textContent ?? '';
      for (let i = 0; i < data.length; i++) {
        if (/\s/.test(data[i])) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const middle = (r.top + r.bottom) / 2;
        const line = lines.find((l) => middle >= l.top && middle <= l.bottom);
        if (line === undefined) lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
        else {
          line.left = Math.min(line.left, r.left);
          line.right = Math.max(line.right, r.right);
        }
      }
    }
    lineStarts.set(el, lines);
    return lines;
  };
  const leadsItsLine = (glyph: Box, el: Element, rtl: boolean): boolean => {
    const middle = (glyph.top + glyph.bottom) / 2;
    const line = glyphsOfLines(el).find((l) => middle >= l.top && middle <= l.bottom);
    if (line === undefined) return false;
    return rtl ? Math.abs(line.right - glyph.right) < LAYOUT_UNIT_PX : Math.abs(line.left - glyph.left) < LAYOUT_UNIT_PX;
  };
  const textRunsPast = (el: Element, style: CSSStyleDeclaration, rtl: boolean): boolean => {
    const range = document.createRange();
    let left = Infinity;
    let right = -Infinity;
    for (const node of ownLineText(el)) {
      if ((node.textContent ?? '').trim() === '') continue;
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      if (text.width === 0) continue;
      left = Math.min(left, text.left);
      right = Math.max(right, text.right);
    }
    if (right < left) return false;
    const r = el.getBoundingClientRect();
    if (rtl) return r.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) - left > LAYOUT_UNIT_PX / 2;
    return right - (r.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)) > LAYOUT_UNIT_PX / 2;
  };
  const clampsAt = (el: Element, style: CSSStyleDeclaration, glyph: Box): boolean => {
    const clamp = style.getPropertyValue('-webkit-line-clamp');
    if (clamp === '' || clamp === 'none' || !/^(-webkit-(inline-)?box|(inline-)?flow-root)$/.test(style.display) || style.getPropertyValue('-webkit-box-orient') !== 'vertical') return false;
    const r = el.getBoundingClientRect();
    const bottom = r.top + el.clientTop + el.clientHeight - parseFloat(style.paddingBottom);
    const middle = (line: Box) => (line.top + line.bottom) / 2;
    const lines = glyphsOfLines(el);
    const kept = lines.filter((line) => middle(line) < bottom);
    if (kept.length === 0 || kept.length === lines.length) return false;
    const last = kept.reduce((a, b) => (middle(b) > middle(a) ? b : a));
    const at = middle(glyph);
    return at >= last.top && at <= last.bottom;
  };
  const clipperOf = (el: Element): Element | null | 'viewport' => {
    const position = styleOf(el).position;
    if (position === 'fixed') return 'viewport';
    if (position !== 'absolute') return el.parentElement;
    for (let a: Element | null = el.parentElement; a !== null; a = a.parentElement) {
      const style = styleOf(a);
      if (style.position !== 'static' || style.transform !== 'none' || style.filter !== 'none' || /paint|layout|strict|content/.test(style.contain)) return a;
    }
    return null;
  };
  const clipBy = (box: Box, el: Element, mode: 'reach' | 'now', glyph: Box): Clip => {
    const style = styleOf(el);
    if (outOfFlow(el) && style.clip !== 'auto' && style.clip !== '' && /rect\(\s*0(px)?[,\s]+0(px)?[,\s]+0(px)?[,\s]+0(px)?\s*\)/.test(style.clip)) return { box: null, by: el, reader: true, area: null, scroller: false, ellipsis: false, unread: false };
    if (/inset\(\s*50%/.test(style.clipPath)) return { box: null, by: el, reader: true, area: null, scroller: false, ellipsis: false, unread: false };
    if (style.display === 'inline' || style.display === 'contents') return { box, by: null, reader: false, area: null, scroller: false, ellipsis: false, unread: false };
    const clipsX = style.overflowX !== 'visible';
    const clipsY = style.overflowY !== 'visible';
    if (!clipsX && !clipsY) return { box, by: null, reader: false, area: null, scroller: false, ellipsis: false, unread: false };
    const r = el.getBoundingClientRect();
    const edge = clipEdge(el);
    const inner: Box = typeof edge === 'string' ? contentBoxOf(el) : (edge ?? paddingBoxOf(el));
    const unread = typeof edge === 'string' && narrowed(box, intersect(box, inner));
    const scrollsX = (style.overflowX === 'auto' || style.overflowX === 'scroll') && r.width > 2;
    const scrollsY = (style.overflowY === 'auto' || style.overflowY === 'scroll') && r.height > 2;
    const reach = mode === 'reach';
    const rtl = style.direction === 'rtl';
    const ellipsis = clipsX && !scrollsX && ((style.textOverflow === 'ellipsis' && textRunsPast(el, style, rtl)) || clampsAt(el, style, glyph)) && !leadsItsLine(glyph, el, rtl);
    const ellipsisSpan = ellipsis ? ellipsisWidth(style) + CUT_WIDTH_PX - LAYOUT_UNIT_PX : 0;
    if (ellipsis && rtl) inner.left = r.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) + ellipsisSpan;
    if (ellipsis && !rtl) inner.right = r.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) - ellipsisSpan;
    const area: Box = {
      left: clipsX ? (scrollsX && reach ? inner.left - el.scrollLeft : inner.left) : -Infinity,
      right: clipsX ? (scrollsX && reach ? inner.left - el.scrollLeft + el.scrollWidth : inner.right) : Infinity,
      top: clipsY ? (scrollsY && reach ? inner.top - el.scrollTop : inner.top) : -Infinity,
      bottom: clipsY ? (scrollsY && reach ? inner.top - el.scrollTop + el.scrollHeight : inner.bottom) : Infinity,
    };
    const next = intersect(box, area);
    const scroller = reach && (scrollsX || scrollsY);
    if (empty(next)) return { box: null, by: el, reader: readerBox(el), area, scroller, ellipsis, unread };
    if (scroller) {
      return { box: { left: scrollsX ? inner.left : next.left, right: scrollsX ? inner.right : next.right, top: scrollsY ? inner.top : next.top, bottom: scrollsY ? inner.bottom : next.bottom }, by: null, reader: false, area, scroller, ellipsis, unread };
    }
    return { box: next, by: null, reader: false, area, scroller, ellipsis, unread };
  };
  const narrowed = (before: Box, after: Box) => after.left - before.left > 0.5 || before.right - after.right > 0.5 || after.top - before.top > 0.5 || before.bottom - after.bottom > 0.5;
  const clipThrough = (rect: Box, start: Element, ownContent: boolean, mode: 'reach' | 'now'): Clipped => {
    let box: Box = rect;
    let part: Box = rect;
    let open = true;
    let cutBy: Element | 'page' | null = null;
    let cutByEllipsis = false;
    let unread: Element | null = null;
    const narrow = (area: Box | null, by: Element | 'page', scroller: boolean, ellipsis: boolean) => {
      if (!open || area === null) return;
      const next = intersect(part, area);
      if (cutBy === null && narrowed(part, next)) {
        cutBy = by;
        cutByEllipsis = ellipsis;
      }
      part = next;
      if (scroller) open = false;
    };
    let el: Element = start;
    if (ownContent) {
      const own = clipBy(box, el, mode, rect);
      if (own.unread) unread = el;
      narrow(own.area, el, own.scroller, own.ellipsis);
      if (own.box === null) return { box: null, by: own.by, byEllipsis: own.ellipsis, reader: own.reader, part, cutBy, cutByEllipsis, unread };
      box = own.box;
    }
    let fixed = false;
    for (;;) {
      const next = clipperOf(el);
      if (next === 'viewport') {
        fixed = true;
        break;
      }
      if (next === null || next === document.documentElement || next === document.body.parentElement) break;
      const clipped = clipBy(box, next, mode, rect);
      if (clipped.unread && unread === null) unread = next;
      narrow(clipped.area, next, clipped.scroller, clipped.ellipsis);
      if (clipped.box === null) return { box: null, by: clipped.by, byEllipsis: clipped.ellipsis, reader: clipped.reader, part, cutBy, cutByEllipsis, unread };
      box = clipped.box;
      el = next;
    }
    const scroller = document.scrollingElement ?? document.documentElement;
    const page: Box =
      fixed || mode === 'now' ? viewportRect() : { left: -scroller.scrollLeft, top: -scroller.scrollTop, right: scroller.scrollWidth - scroller.scrollLeft, bottom: scroller.scrollHeight - scroller.scrollTop };
    narrow(page, 'page', false, false);
    box = intersect(box, page);
    if (empty(box)) return { box: null, by: 'page', byEllipsis: false, reader: false, part, cutBy, cutByEllipsis, unread };
    return { box, by: null, byEllipsis: false, reader: false, part, cutBy, cutByEllipsis, unread };
  };
  type Paint = 'opaque' | 'partial' | 'unread' | 'none';
  type Layer = '::before' | '::after';
  const SIDES = ['top', 'right', 'bottom', 'left'] as const;
  const borderShows = (style: CSSStyleDeclaration, side: (typeof SIDES)[number]): boolean =>
    parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 && !['none', 'hidden'].includes(style.getPropertyValue(`border-${side}-style`)) && alphaOf(style.getPropertyValue(`border-${side}-color`)) > 0;
  const borderSolid = (style: CSSStyleDeclaration, side: (typeof SIDES)[number]): boolean =>
    style.getPropertyValue(`border-${side}-style`) === 'solid' && alphaOf(style.getPropertyValue(`border-${side}-color`)) === 255;
  const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'textpath', 'use', 'image']);
  const SHAPE_TEXT = new Set(['text', 'tspan', 'textpath', 'use']);
  const fillOf = (paint: string, opacity: string): Paint => {
    if (paint === '' || paint === 'none') return 'none';
    if (paint.includes('url(')) return 'unread';
    const alpha = alphaOf(paint);
    const amount = parseFloat(opacity);
    if (alpha === 0 || amount === 0) return 'none';
    return alpha === 255 && !(amount < 1) ? 'opaque' : 'partial';
  };
  const shapePaint = (el: Element, style: CSSStyleDeclaration): Paint => {
    const tag = el.tagName.toLowerCase();
    if (!SHAPES.has(tag)) return 'none';
    if (tag === 'image') return 'unread';
    const parts = [fillOf(style.fill, style.fillOpacity), fillOf(style.stroke, style.strokeOpacity)].filter((part) => part !== 'none');
    if (parts.length === 0) return 'none';
    if (parts.includes('unread')) return 'unread';
    return SHAPE_TEXT.has(tag) || parts.includes('partial') ? 'partial' : 'opaque';
  };
  const MEDIA = new Set(['img', 'video', 'canvas']);
  const FRAMES = new Set(['iframe', 'frame', 'embed', 'object']);
  const PICTURE_CALLS = new Set([
    'url',
    'image',
    'image-set',
    '-webkit-image-set',
    'cross-fade',
    '-webkit-cross-fade',
    'element',
    'paint',
    'linear-gradient',
    'radial-gradient',
    'conic-gradient',
    'repeating-linear-gradient',
    'repeating-radial-gradient',
    'repeating-conic-gradient',
    '-webkit-linear-gradient',
    '-webkit-radial-gradient',
    '-webkit-repeating-linear-gradient',
    '-webkit-repeating-radial-gradient',
    '-webkit-gradient',
  ]);
  const topLevel = (value: string): string[] => {
    const parts: string[] = [];
    let depth = 0;
    let quote = '';
    let start = 0;
    for (let i = 0; i < value.length; i += 1) {
      const c = value[i];
      if (quote !== '') {
        if (c === '\\') i += 1;
        else if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      else if (c === ',' && depth === 0) {
        parts.push(value.slice(start, i).trim());
        start = i + 1;
      }
    }
    parts.push(value.slice(start).trim());
    return parts;
  };
  const pictured = (value: string | undefined): boolean => topLevel(value ?? 'none').some((part) => part !== '' && part !== 'none');
  const contentOf = (value: string): { text: boolean; picture: boolean } => {
    let text = false;
    let picture = false;
    let i = 0;
    while (i < value.length) {
      const c = value[i];
      if (c === '/') break;
      if (c === '"' || c === "'") {
        let j = i + 1;
        let said = '';
        while (j < value.length && value[j] !== c) {
          if (value[j] === '\\') j += 1;
          said += value[j] ?? '';
          j += 1;
        }
        if (said.trim() !== '') text = true;
        i = j + 1;
        continue;
      }
      const word = /^[\w-]+/.exec(value.slice(i))?.[0] ?? '';
      if (word === '') {
        i += 1;
        continue;
      }
      let j = i + word.length;
      if (value[j] === '(') {
        let depth = 0;
        let quote = '';
        for (; j < value.length; j += 1) {
          const d = value[j];
          if (quote !== '') {
            if (d === '\\') j += 1;
            else if (d === quote) quote = '';
          } else if (d === '"' || d === "'") quote = d;
          else if (d === '(') depth += 1;
          else if (d === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        j += 1;
        if (PICTURE_CALLS.has(word.toLowerCase())) picture = true;
        else text = true;
      } else if (/^(open|close)-quote$/i.test(word)) text = true;
      i = j;
    }
    return { text, picture };
  };
  const paintAt = (el: Element, x: number, y: number): Paint => {
    const tag = el.tagName.toLowerCase();
    const style = styleOf(el);
    if (el instanceof SVGElement && tag !== 'svg' && tag !== 'foreignobject') return shapePaint(el, style);
    const box = boxPaint(el, style, x, y);
    if (box === 'opaque') return box;
    if (FRAMES.has(tag) || MEDIA.has(tag) || (el instanceof HTMLInputElement && el.type === 'image') || contentOf(style.content).picture) return 'unread';
    return box;
  };
  const clipOf = (style: CSSStyleDeclaration): string => {
    const s = style as CSSStyleDeclaration & { webkitBackgroundClip?: string };
    const last = (list: string | undefined) => (list ?? '').split(',').pop()?.trim() ?? '';
    return last(s.webkitBackgroundClip) === 'text' ? 'text' : last(s.backgroundClip) || 'border-box';
  };
  const unpadded = (style: CSSStyleDeclaration): boolean => SIDES.every((side) => parseFloat(style.getPropertyValue(`padding-${side}`)) === 0);
  const fillsPadding = (style: CSSStyleDeclaration): boolean => {
    const clip = clipOf(style);
    return clip === 'border-box' || clip === 'padding-box' || (clip === 'content-box' && unpadded(style));
  };
  const paintsWhole = (style: CSSStyleDeclaration): boolean =>
    clipOf(style) === 'border-box' || (fillsPadding(style) && SIDES.every((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) === 0 || borderShows(style, side)));
  const KNOWN_CLIPS = ['border-box', 'padding-box', 'content-box', 'text'];
  const clipsOf = (style: CSSStyleDeclaration): string[] => {
    const s = style as CSSStyleDeclaration & { webkitBackgroundClip?: string };
    const plain = topLevel(s.backgroundClip ?? '');
    const webkit = topLevel(s.webkitBackgroundClip ?? '');
    return plain.map((clip, i) => (webkit[i % webkit.length] === 'text' ? 'text' : clip || 'border-box'));
  };
  const frameOf = (style: CSSStyleDeclaration, r: DOMRect): Record<(typeof SIDES)[number], number> => {
    const given = style.borderImageWidth.trim().split(/\s+/);
    const at = [given[0], given[1] ?? given[0], given[2] ?? given[0], given[3] ?? given[1] ?? given[0]];
    const band = { top: 0, right: 0, bottom: 0, left: 0 };
    SIDES.forEach((side, i) => {
      const value = at[i] ?? '1';
      const across = side === 'top' || side === 'bottom' ? r.height : r.width;
      band[side] = /^[\d.]+$/.test(value)
        ? parseFloat(value) * parseFloat(style.getPropertyValue(`border-${side}-width`))
        : value.endsWith('px')
          ? parseFloat(value)
          : value.endsWith('%')
            ? (parseFloat(value) / 100) * across
            : Infinity;
    });
    return band;
  };
  const boxPaint = (el: Element, style: CSSStyleDeclaration, x: number, y: number): Paint => {
    const r = el.getBoundingClientRect();
    const width = (side: (typeof SIDES)[number]) => parseFloat(style.getPropertyValue(`border-${side}-width`));
    const inset = (side: (typeof SIDES)[number]) => width(side) + parseFloat(style.getPropertyValue(`padding-${side}`));
    const from = { top: y - r.top, right: r.right - x, bottom: r.bottom - y, left: x - r.left };
    const inBand = SIDES.filter((side) => from[side] < width(side));
    const paints = (clip: string): boolean =>
      clip === 'border-box' || (clip === 'padding-box' && inBand.length === 0) || (clip === 'content-box' && SIDES.every((side) => from[side] >= inset(side))) || !KNOWN_CLIPS.includes(clip);
    const clip = clipOf(style);
    const painted = paints(clip);
    const alpha = painted ? alphaOf(style.backgroundColor) : 0;
    const solid = alpha === 255 && KNOWN_CLIPS.includes(clip);
    const framed = pictured(style.borderImageSource) && (/\bfill\b/.test(style.borderImageSlice) || SIDES.some((side) => from[side] < frameOf(style, r)[side]));
    if (framed) return solid ? 'opaque' : 'unread';
    const edges = inBand.filter((side) => borderShows(style, side));
    if (edges.length > 0) return edges.every((side) => borderSolid(style, side)) ? 'opaque' : 'partial';
    if (solid) return 'opaque';
    const clips = clipsOf(style);
    const image = topLevel(style.backgroundImage).some((layer, i) => layer !== '' && layer !== 'none' && paints(clips[i % clips.length] ?? 'border-box'));
    if (image) return 'unread';
    if (alpha > 0 || (style.backdropFilter ?? 'none') !== 'none') return 'partial';
    return 'none';
  };
  const layerStyles = new Map<string, CSSStyleDeclaration>();
  const layerKeys = new Map<Element, number>();
  const layerStyle = (el: Element, which: Layer): CSSStyleDeclaration => {
    let key = layerKeys.get(el);
    if (key === undefined) {
      key = layerKeys.size;
      layerKeys.set(el, key);
    }
    let style = layerStyles.get(`${key}${which}`);
    if (style === undefined) {
      style = getComputedStyle(el, which);
      layerStyles.set(`${key}${which}`, style);
    }
    return style;
  };
  const hasLayer = (el: Element, which: Layer): boolean => {
    const style = layerStyle(el, which);
    return style.content !== 'none' && style.content !== 'normal' && style.display !== 'none';
  };
  const layerPaint = (el: Element, which: Layer): Paint => {
    if (!hasLayer(el, which)) return 'none';
    const style = layerStyle(el, which);
    if (style.visibility !== 'visible' || parseFloat(style.opacity) === 0) return 'none';
    const content = contentOf(style.content);
    const edges = SIDES.filter((side) => borderShows(style, side));
    const ground = clipOf(style) !== 'text';
    const alpha = ground ? alphaOf(style.backgroundColor) : 0;
    const framed = pictured(style.borderImageSource);
    const picture = (ground && pictured(style.backgroundImage)) || content.picture || framed;
    if (!picture && alpha === 0 && edges.length === 0 && !content.text && style.boxShadow === 'none' && (style.backdropFilter ?? 'none') === 'none') return 'none';
    const solid =
      alpha === 255 &&
      !content.text &&
      !(parseFloat(style.opacity) < 1) &&
      (framed ? clipOf(style) === 'border-box' : paintsWhole(style) && edges.every((side) => borderSolid(style, side)));
    if (solid) return 'opaque';
    return picture ? 'unread' : 'partial';
  };
  const PART_ATTR = `data-${args.styleId}-part`;
  const partAt = (el: Element, part: 'own' | 'before' | 'after', x: number, y: number, over: Element | null): boolean => {
    el.setAttribute(PART_ATTR, part);
    try {
      const stack = document.elementsFromPoint(x, y);
      const at = stack.indexOf(el);
      const under = over === null ? -1 : stack.indexOf(over);
      return at >= 0 && (under < 0 || at < under);
    } finally {
      el.removeAttribute(PART_ATTR);
    }
  };
  const fadedBetween = (el: Element, stopAt: Element): Element | null => {
    for (let a: Element | null = el; a !== null && !a.contains(stopAt); a = a.parentElement) {
      if (parseFloat(styleOf(a).opacity) < 1) return a;
    }
    return null;
  };
  const fadedOut = (el: Element, stopAt: Element): boolean => {
    for (let a: Element | null = el; a !== null && !a.contains(stopAt); a = a.parentElement) {
      if (parseFloat(styleOf(a).opacity) === 0) return true;
    }
    return false;
  };
  const SHADOWS_ONLY = /^(drop-shadow\((?:[^()]|\([^()]*\))*\)\s*)+$/;
  const effectOf = (style: CSSStyleDeclaration): string | null => {
    const s = style as CSSStyleDeclaration & { webkitMaskImage?: string };
    if (s.mixBlendMode !== '' && s.mixBlendMode !== 'normal') return 'a blend mode';
    const masks = [s.maskImage, s.webkitMaskImage, s.getPropertyValue('-webkit-mask-box-image-source')];
    if (masks.some((mask) => mask !== undefined && mask !== '' && mask !== 'none')) return 'a mask';
    if (s.filter !== '' && s.filter !== 'none' && !SHADOWS_ONLY.test(s.filter.trim())) return 'a filter';
    return null;
  };
  const effectBetween = (el: Element, stopAt: Element): string | null => {
    for (let a: Element | null = el; a !== null && !a.contains(stopAt); a = a.parentElement) {
      const effect = effectOf(styleOf(a));
      if (effect !== null) return a === el ? effect : `${effect} on ${describe(a)}`;
    }
    return null;
  };
  type Cover = { state: 'clear' | 'hidden' | 'unsure'; by: Element | null; layer?: Layer; over?: boolean; thin?: boolean; effect?: string; unread?: boolean };
  const CLEAR: Cover = { state: 'clear', by: null };
  const coveredBy = (paint: Paint, el: Element, target: Element, layer?: Layer): Cover => {
    const at: Cover = layer === undefined ? { state: 'unsure', by: el } : { state: 'unsure', by: el, layer };
    const effect = (layer === undefined ? null : effectOf(layerStyle(el, layer))) ?? effectBetween(el, target);
    if (effect !== null) return { ...at, effect };
    if (paint === 'unread') return { ...at, unread: true };
    return paint === 'opaque' && fadedBetween(el, target) === null ? { ...at, state: 'hidden' } : at;
  };
  const ownLayerAt = (target: Element, x: number, y: number): Cover => {
    for (const which of ['::after', '::before'] as const) {
      const paint = layerPaint(target, which);
      if (paint === 'none') continue;
      const style = layerStyle(target, which);
      if (style.position === 'static' || parseInt(style.zIndex, 10) < 0) continue;
      if (!partAt(target, which === '::after' ? 'after' : 'before', x, y, null)) continue;
      const effect = effectOf(style);
      if (effect !== null) return { state: 'unsure', by: target, layer: which, effect };
      if (paint === 'unread') return { state: 'unsure', by: target, layer: which, unread: true };
      return { state: paint === 'opaque' ? 'hidden' : 'unsure', by: target, layer: which };
    }
    return CLEAR;
  };
  const coversAt = (x: number, y: number, target: Element, asName: boolean): Cover[] => {
    const stack = document.elementsFromPoint(x, y);
    const isTarget = (el: Element) => el === target || (asName && target.contains(el));
    const hit = stack.some(isTarget);
    const found: Cover[] = [];
    for (const el of stack) {
      if (isTarget(el)) {
        const own = asName ? CLEAR : ownLayerAt(target, x, y);
        if (own.state !== 'clear') found.push(own);
        return found;
      }
      const around = el.contains(target);
      if (around && !hit) return found;
      if (!around && fadedOut(el, target)) continue;
      const over = hit ? target : null;
      let layered = false;
      for (const which of ['::after', '::before'] as const) {
        if (!hasLayer(el, which)) continue;
        layered = true;
        const paint = layerPaint(el, which);
        if (paint !== 'none' && partAt(el, which === '::after' ? 'after' : 'before', x, y, over)) found.push(coveredBy(paint, el, target, which));
      }
      if (layered && !partAt(el, 'own', x, y, over)) continue;
      const paint = paintAt(el, x, y);
      if (paint === 'none') continue;
      found.push(around ? { state: 'unsure', by: el, over: true } : coveredBy(paint, el, target));
    }
    return found;
  };
  const liesOver = (cover: Cover, x: number, y: number, target: Element, asName: boolean): boolean => {
    const by = cover.by;
    if (by === null) return false;
    const hit = document.elementsFromPoint(x, y).some((el) => el === target || (asName && target.contains(el)));
    const over = by === target || !hit ? null : target;
    if (cover.layer !== undefined) return partAt(by, cover.layer === '::after' ? 'after' : 'before', x, y, over);
    return partAt(by, 'own', x, y, over) && paintAt(by, x, y) === 'opaque';
  };
  const withPointers = <T>(look: () => T): T => {
    const force = document.createElement('style');
    force.id = args.styleId;
    force.textContent = `*, *::before, *::after { pointer-events: auto !important; } [${PART_ATTR}], [${PART_ATTR}]::before, [${PART_ATTR}]::after { pointer-events: none !important; } [${PART_ATTR}="own"], [${PART_ATTR}="before"]::before, [${PART_ATTR}="after"]::after { pointer-events: auto !important; }`;
    document.head.appendChild(force);
    try {
      return look();
    } finally {
      force.remove();
    }
  };
  let undrawn = false;
  const drawnAgain = (): Promise<boolean> =>
    new Promise((resolve) => {
      const late = setTimeout(() => resolve(false), REDRAW_LIMIT_MS);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            clearTimeout(late);
            resolve(true);
          }, 0),
        ),
      );
    });
  const settle = async (): Promise<void> => {
    if (!(await drawnAgain())) undrawn = true;
    lineStarts.clear();
  };
  type Kept = Map<Element, { left: number; top: number }>;
  const everKept: Kept = new Map();
  const keepScroll = (el: Element, kept: Kept): void => {
    for (let a: Element | null = el.parentElement; a !== null; a = a.parentElement) {
      if (kept.has(a)) continue;
      kept.set(a, { left: a.scrollLeft, top: a.scrollTop });
      if (!everKept.has(a)) everKept.set(a, { left: a.scrollLeft, top: a.scrollTop });
    }
  };
  const fixedAxis = (overflow: string): boolean => overflow === 'hidden' || overflow === 'clip';
  const scrollBack = (kept: Kept): boolean => {
    let moved = false;
    for (const [box, { left, top }] of kept) {
      if (box.scrollLeft === left && box.scrollTop === top) continue;
      box.scrollTo({ left, top, behavior: 'instant' });
      moved = true;
    }
    return moved;
  };
  const zeroOpacity = (el: Element): Element | null => {
    for (let a: Element | null = el; a !== null; a = a.parentElement) if (parseFloat(styleOf(a).opacity) === 0) return a;
    return null;
  };
  const clippedText = (el: Element): boolean => {
    for (let a: Element | null = el; a !== null; a = a.parentElement) {
      const style = styleOf(a) as CSSStyleDeclaration & { webkitBackgroundClip?: string };
      if ((style.backgroundClip === 'text' || style.webkitBackgroundClip === 'text') && (style.backgroundImage !== 'none' || alphaOf(style.backgroundColor) > 0)) return true;
    }
    return false;
  };
  const drawnThrough = (el: Element): string | null => {
    for (let a: Element | null = el; a !== null; a = a.parentElement) {
      const style = styleOf(a) as CSSStyleDeclaration & { webkitMaskImage?: string };
      if (style.clipPath !== '' && style.clipPath !== 'none' && !/inset\(\s*50%/.test(style.clipPath)) return `a clip-path on ${describe(a)}`;
      const masks = [style.maskImage, style.webkitMaskImage, style.getPropertyValue('-webkit-mask-box-image-source')];
      if (masks.some((mask) => mask !== undefined && mask !== '' && mask !== 'none')) return `a mask on ${describe(a)}`;
      if (style.filter !== '' && style.filter !== 'none' && !SHADOWS_ONLY.test(style.filter.trim())) return `a filter on ${describe(a)}`;
    }
    return null;
  };
  const POPUP_LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], dialog';
  const sticksInPlace = (el: Element): boolean => {
    for (let a: Element | null = el; a !== null; a = a.parentElement) {
      const position = styleOf(a).position;
      if (position === 'sticky') return true;
      if (position === 'fixed') return el.closest(POPUP_LAYERS) === null;
    }
    return false;
  };
  const userScrolls = (box: Element, axis: 'x' | 'y'): boolean => {
    const overflowOf = (of: Element) => (axis === 'x' ? styleOf(of).overflowX : styleOf(of).overflowY);
    const room = axis === 'x' ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight;
    if (room < 1) return false;
    if (box === document.scrollingElement) {
      const own = overflowOf(box);
      return !fixedAxis(own === 'visible' && document.body !== null ? overflowOf(document.body) : own);
    }
    return ['auto', 'scroll', 'overlay'].includes(overflowOf(box));
  };
  const viewOf = (box: Element): Box => {
    if (box === document.scrollingElement) return { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight };
    const r = box.getBoundingClientRect();
    const left = r.left + box.clientLeft;
    const top = r.top + box.clientTop;
    return { left, top, right: left + box.clientWidth, bottom: top + box.clientHeight };
  };
  type Seen = { state: TextState; reason: string };
  type Glyph = { key: number; box: Box };
  type GlyphSeen = { seen: boolean; why: string };
  type Judged = Seen & { partly: boolean; glyphs: Map<number, GlyphSeen> };
  const restOf = (reason: string): string => (reason === 'its text colour is transparent' ? 'drawn in a transparent text colour' : reason.replace(/^it is /, ''));
  const whole = (seen: Seen, keys: readonly number[]): Judged => ({ ...seen, partly: false, glyphs: new Map(keys.map((key) => [key, { seen: seen.state === 'drawn', why: restOf(seen.reason) }])) });
  const cutText = (by: Element | 'page' | null, ellipsis: boolean): string => {
    if (by === 'page') return 'placed partly outside the page';
    if (by === null) return 'cut off';
    const squeeze = squeezeOf(by);
    return `cut off${ellipsis ? ' with an ellipsis' : ''} by ${describe(by)}${squeeze === null ? '' : `, ${squeeze}`}`;
  };
  const REDRAWN = 'the page drew it again while the driver scrolled, and the driver could not tell which copy, if any, now stands for it, so what a person sees there could not be checked';
  type Twin = { el: Element; measure: () => Glyph[] };
  type Shift = { x: number; y: number };
  const drawnAgainAs = new Map<Element, Element>();
  const chainOf = new Map<Element, Element[]>();
  const originOf = new Map<Element, Box>();
  const readerHidden = new Set<Element>();
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };
  const remember = (el: Element): void => {
    if (chainOf.has(el)) return;
    const chain: Element[] = [];
    for (let a = el.parentElement; a !== null; a = a.parentElement) chain.push(a);
    chainOf.set(el, chain);
    originOf.set(el, boxOf(el));
    if (el.closest('[aria-hidden="true"]') !== null) readerHidden.add(el);
  };
  const aroundOf = (el: Element): Element | null => (chainOf.get(el) ?? []).find((a) => a.isConnected) ?? null;
  const oneOf = <T>(copies: T[], at: (copy: T) => Element, start: Element, shift: Shift): T | null => {
    if (copies.length === 1) return copies[0];
    const origin = originOf.get(start);
    if (origin === undefined) return null;
    const there = copies.filter((copy) => {
      const box = boxOf(at(copy));
      return [box.left - origin.left - shift.x, box.right - origin.right - shift.x, box.top - origin.top - shift.y, box.bottom - origin.bottom - shift.y].every((gap) => Math.abs(gap) < 1);
    });
    return there.length === 1 ? there[0] : null;
  };
  let centredCount = 0;
  const UNDRAWN = 'the page did not draw again within a second after the driver scrolled it, so what is drawn over it could not be checked';
  const judgeBox = async (start: Element, measured: () => Glyph[], textColorFrom: Element | null, asName = false, twin?: (within: Element | null, shift: Shift) => Twin | null): Promise<Judged> => {
    let el = start;
    let measure = measured;
    const ownContent = textColorFrom !== null;
    const keys = measure().map((g) => g.key);
    const kept: Kept = new Map();
    const shiftOf = (): Shift => {
      const shift = { x: 0, y: 0 };
      for (const [box, before] of kept) {
        if (!box.isConnected) continue;
        shift.x += before.left - box.scrollLeft;
        shift.y += before.top - box.scrollTop;
      }
      return shift;
    };
    const copyOf = (): Twin | null => twin?.(aroundOf(start) ?? [...kept.keys()].find((box) => box.isConnected) ?? null, shiftOf()) ?? null;
    if (!el.isConnected) {
      const copy = copyOf();
      if (copy === null) return whole({ state: 'unsure', reason: REDRAWN }, keys);
      drawnAgainAs.set(start, copy.el);
      el = copy.el;
      measure = copy.measure;
    }
    if (!visibleNow(el, true)) {
      const faded = zeroOpacity(el);
      return whole({ state: 'hidden', reason: `it is drawn at 0% opacity${faded !== null && faded !== el ? ` (${describe(faded)})` : ''}` }, keys);
    }
    if (ownContent) {
      const style = styleOf(el);
      const fill = style.getPropertyValue('-webkit-text-fill-color') || style.color;
      if (alphaOf(fill) === 0 && !clippedText(el)) return whole({ state: 'hidden', reason: 'its text colour is transparent' }, keys);
    }
    type Placed = { glyph: Glyph; reach: Clipped; kind: 'whole' | 'cut' | 'gone' | 'away'; why: string; now: Box | null };
    const sizedOf = () => measure().filter((g) => g.box.right - g.box.left >= 0.5 && g.box.bottom - g.box.top >= 0.5);
    const place = (glyphs: Glyph[]): Placed[] =>
      glyphs.map((glyph) => {
        const reach = clipThrough(glyph.box, el, ownContent, 'reach');
        if (reach.box === null || empty(reach.part)) {
          const why = reach.reader ? 'screen-reader-only text' : reach.by === 'page' ? 'placed outside the page' : cutText(reach.by, reach.byEllipsis);
          return { glyph, reach, kind: 'gone', why, now: null };
        }
        const g = glyph.box;
        const p = reach.part;
        const slack = Math.max(1, 0.2 * (g.bottom - g.top));
        const cut = g.right - g.left - (p.right - p.left) >= CUT_WIDTH_PX || p.top - g.top > slack || g.bottom - p.bottom > slack;
        if (cut && reach.cutBy instanceof Element && squeezeOf(reach.cutBy) !== null) {
          const reader = readerBox(reach.cutBy);
          const gone = { ...reach, box: null, by: reach.cutBy, byEllipsis: reach.cutByEllipsis, reader };
          return { glyph, reach: gone, kind: 'gone', why: reader ? 'screen-reader-only text' : cutText(reach.cutBy, reach.cutByEllipsis), now: null };
        }
        const now = clipThrough(glyph.box, el, ownContent, 'now');
        const seenNow = now.box === null || empty(now.part) ? null : now.part;
        const inWindow = seenNow !== null && !(p.right - p.left - (seenNow.right - seenNow.left) >= 1 || seenNow.top - p.top > slack || p.bottom - seenNow.bottom > slack);
        if (cut) return { glyph, reach, kind: 'cut', why: cutText(reach.cutBy, reach.cutByEllipsis), now: seenNow };
        return { glyph, reach, kind: inWindow ? 'whole' : 'away', why: 'outside the window, where the driver could not bring it to check what is drawn over it', now: seenNow };
      });
    const sized = sizedOf();
    if (sized.length === 0) return whole({ state: 'hidden', reason: 'it takes up no space' }, keys);
    let placed = place(sized);
    const unreadBy = placed.find((p) => p.reach.unread !== null)?.reach.unread ?? null;
    if (unreadBy !== null) {
      const unmeasured = clipEdge(unreadBy) === 'scaled' ? 'does not measure under a transform, a zoom or an SVG drawing' : 'cannot read';
      return whole({ state: 'unsure', reason: `it is past the content edge of ${describe(unreadBy)}, whose overflow-clip-margin the driver ${unmeasured}` }, keys);
    }
    if (placed.every((p) => p.kind === 'gone')) {
      const first = placed[0].reach;
      if (first.reader) return whole({ state: 'reader', reason: 'it is screen-reader-only text, clipped to a box too small to draw it' }, keys);
      if (first.by === 'page') return whole({ state: 'hidden', reason: 'it is placed outside the page' }, keys);
      const squeeze = first.by instanceof Element ? squeezeOf(first.by) : null;
      return whole({ state: 'hidden', reason: `it is clipped away by ${first.by instanceof Element ? describe(first.by) : 'a box around it'}${squeeze === null ? '' : `, ${squeeze}`}` }, keys);
    }
    const effect = drawnThrough(el);
    if (effect !== null) return whole({ state: 'unsure', reason: `it is drawn through ${effect}, which the driver does not read` }, keys);
    let sideways = false;
    const lettersOf = (): Box | null => {
      const glyphs = sizedOf();
      if (glyphs.length === 0) return null;
      return {
        left: Math.min(...glyphs.map((g) => g.box.left)),
        top: Math.min(...glyphs.map((g) => g.box.top)),
        right: Math.max(...glyphs.map((g) => g.box.right)),
        bottom: Math.max(...glyphs.map((g) => g.box.bottom)),
      };
    };
    const bring = (axis: 'x' | 'y', how: 'center' | 'nearest'): void => {
      for (let a: Element | null = ownContent ? el : el.parentElement; a !== null; a = a.parentElement) {
        if (userScrolls(a, axis)) {
          const letters = lettersOf();
          if (letters === null) return;
          const view = viewOf(a);
          const [from, to, start, end] = axis === 'x' ? [letters.left, letters.right, view.left, view.right] : [letters.top, letters.bottom, view.top, view.bottom];
          const by = how === 'center' ? (from + to - start - end) / 2 : from < start ? from - start : to > end ? Math.min(from - start, to - end) : 0;
          if (Math.abs(by) >= 0.5) {
            if (!kept.has(a)) kept.set(a, { left: a.scrollLeft, top: a.scrollTop });
            if (!everKept.has(a)) everKept.set(a, { left: a.scrollLeft, top: a.scrollTop });
            a.scrollBy(axis === 'x' ? { left: by, behavior: 'instant' } : { top: by, behavior: 'instant' });
          }
        }
        if (styleOf(a).position === 'fixed') return;
      }
    };
    const centre = async (across: 'nearest' | 'center' = 'nearest') => {
      centredCount += 1;
      if (across === 'center') sideways = true;
      keepScroll(el, kept);
      bring('y', 'center');
      bring('x', across);
      await settle();
      placed = place(sizedOf());
    };
    const linesOf = (from: Placed[]): Placed[][] => {
      const lines: Placed[][] = [];
      for (const p of from) {
        const line = lines.at(-1);
        const last = line?.at(-1);
        const box = p.now as Box;
        const lastBox = last?.now ?? null;
        if (line === undefined || lastBox === null || Math.abs((box.top + box.bottom) / 2 - (lastBox.top + lastBox.bottom) / 2) > (lastBox.bottom - lastBox.top) / 2 || box.left < lastBox.left - 1) lines.push([p]);
        else line.push(p);
      }
      return lines;
    };
    const hiddenAt = (x: number, y: number): boolean => coversAt(x, y, el, asName).some((cover) => cover.state === 'hidden');
    const fills = (cover: Cover): boolean => {
      const by = cover.by;
      if (!(by instanceof HTMLElement) || MEDIA.has(by.tagName.toLowerCase()) || (by instanceof HTMLInputElement && by.type === 'image')) return false;
      const style = cover.layer === undefined ? styleOf(by) : layerStyle(by, cover.layer);
      if (style.display === 'inline' || alphaOf(style.backgroundColor) !== 255 || !fillsPadding(style)) return false;
      if (cover.layer !== undefined && style.clipPath !== '' && style.clipPath !== 'none') return false;
      for (let a: Element | null = by; a !== null && !a.contains(el); a = a.parentElement) {
        const shape = styleOf(a).clipPath;
        if (shape !== '' && shape !== 'none') return false;
      }
      return true;
    };
    const asWide = (x: number, y: number, left: number, right: number): boolean => {
      const width = right - left;
      let run = 1;
      for (let at = x + 0.5; run < width && hiddenAt(at, y); at += 0.5) run += 0.5;
      for (let at = x - 0.5; run < width && hiddenAt(at, y); at -= 0.5) run += 0.5;
      return run >= width;
    };
    const sureOf = (x: number, y: number, top: number, bottom: number, left: number, right: number): Cover => {
      const found = coversAt(x, y, el, asName);
      const first = found[0] ?? CLEAR;
      if (first.state !== 'hidden') return first;
      const fifth = (bottom - top) / 5;
      const hides = found.find((cover) => cover.state === 'hidden' && liesOver(cover, x, top + fifth, el, asName) && liesOver(cover, x, bottom - fifth, el, asName));
      let sure = hides !== undefined && fills(hides) ? hides : null;
      if (sure === null) {
        const heights: number[] = [];
        for (let h = top + fifth; h < bottom - fifth; h += 0.5) heights.push(h);
        heights.push(bottom - fifth);
        if (!heights.every((h) => hiddenAt(x, h))) return { ...first, state: 'unsure', thin: true };
        sure = hides ?? first;
      }
      return asWide(x, y, left, right) ? sure : { ...sure, state: 'unsure', thin: true };
    };
    const coversOf = (lines: Placed[][]): Array<Cover & { at: Placed }> =>
      withPointers(() => {
        const covers: Array<Cover & { at: Placed }> = [];
        for (const line of lines) {
          const boxes = line.map((p) => p.now as Box);
          const left = boxes[0].left;
          const right = boxes[boxes.length - 1].right;
          const top = Math.min(...boxes.map((b) => b.top));
          const bottom = Math.max(...boxes.map((b) => b.bottom));
          const y = (top + bottom) / 2;
          const inset = Math.min(2, (right - left) / 4);
          for (const x of [left + inset, (left + right) / 2, right - inset]) {
            const at = line.find((p) => x <= (p.now as Box).right) ?? line[line.length - 1];
            const letter = at.now as Box;
            covers.push({ ...sureOf(x, y, top, bottom, letter.left, letter.right), at });
          }
        }
        return covers;
      });
    const drawnOf = () => placed.filter((p) => p.now !== null && p.kind !== 'gone');
    const lost = (): Judged | null => {
      if (el.isConnected) return null;
      const copy = copyOf();
      if (copy === null) return whole({ state: 'unsure', reason: REDRAWN }, keys);
      drawnAgainAs.set(start, copy.el);
      el = copy.el;
      measure = copy.measure;
      placed = place(sizedOf());
      return null;
    };
    try {
      if (placed.some((p) => p.kind === 'away')) await centre();
      const lostFirst = lost();
      if (lostFirst !== null) return lostFirst;
      let covers = coversOf(linesOf(drawnOf()));
      if (!sideways && covers.some((c) => c.state !== 'clear' && c.by !== null && sticksInPlace(c.by))) {
        await centre('center');
        const lostAgain = lost();
        if (lostAgain !== null) return lostAgain;
        covers = coversOf(linesOf(drawnOf()));
      }
      const drawn = drawnOf();
      if (undrawn) return { state: 'unsure', reason: UNDRAWN, partly: false, glyphs: new Map(keys.map((key) => [key, { seen: false, why: UNDRAWN }])) };
      const glyphs = new Map<number, GlyphSeen>(keys.map((key) => [key, { seen: false, why: 'cut off' }]));
      for (const p of placed) glyphs.set(p.glyph.key, { seen: p.kind === 'whole', why: p.why });
      const coverName = (cover: Cover) => (cover.layer !== undefined ? `a layer that ${describe(cover.by as Element)} draws with ${cover.layer}` : describe(cover.by as Element));
      const coverWhy = (cover: Cover) =>
        cover.thin === true
          ? `under a line or edge of ${coverName(cover)}`
          : cover.state === 'hidden'
            ? `covered by ${coverName(cover)}`
            : cover.over === true
              ? `under ${coverName(cover)}`
              : cover.effect !== undefined
                ? `under ${coverName(cover)}, drawn through ${cover.effect}`
                : cover.unread === true
                  ? `under ${coverName(cover)}, which the driver cannot read there`
                  : `under something see-through (${coverName(cover)})`;
      for (const cover of covers) if (cover.state !== 'clear') glyphs.set(cover.at.glyph.key, { seen: false, why: coverWhy(cover) });
      const shown = covers.some((c) => c.state === 'clear');
      const hiddenAt = covers.find((c) => c.state === 'hidden');
      const seeThrough = covers.find((c) => c.state === 'unsure');
      const notWhole = placed.some((p) => p.kind === 'cut' || p.kind === 'gone');
      const away = placed.find((p) => p.kind === 'away');
      if (asName && shown) return { state: 'drawn', reason: '', partly: false, glyphs };
      if (shown && (hiddenAt !== undefined || notWhole)) {
        withPointers(() => {
          for (const p of drawn) {
            const mark = glyphs.get(p.glyph.key);
            if (mark === undefined || !mark.seen) continue;
            const box = p.now as Box;
            const x = (box.left + box.right) / 2;
            const cover = sureOf(x, (box.top + box.bottom) / 2, box.top, box.bottom, box.left, box.right);
            if (cover.state !== 'clear') glyphs.set(p.glyph.key, { seen: false, why: coverWhy(cover) });
          }
        });
        return { state: 'unsure', reason: '', partly: true, glyphs };
      }
      if (!shown && hiddenAt !== undefined && seeThrough === undefined) {
        const why = `covered by ${coverName(hiddenAt)}`;
        return { state: 'hidden', reason: `it is ${why}`, partly: false, glyphs: new Map(keys.map((key) => [key, { seen: false, why }])) };
      }
      if (seeThrough !== undefined) {
        const reason =
          seeThrough.thin === true
            ? `a line or edge of ${coverName(seeThrough)} is drawn through it, and the driver cannot tell what of it a person still reads`
            : seeThrough.over === true
              ? `${coverName(seeThrough)} is drawn over it, and the driver cannot tell what of it a person sees through that`
              : seeThrough.effect !== undefined
                ? `${coverName(seeThrough)} is drawn over it through ${seeThrough.effect}, which the driver does not read`
                : seeThrough.unread === true
                  ? `${coverName(seeThrough)} is drawn over it, and the driver cannot read what it draws there`
                  : `something see-through is drawn over it (${coverName(seeThrough)})`;
        return { state: 'unsure', reason, partly: false, glyphs };
      }
      if (!shown) return { state: 'unsure', reason: 'it could not be brought into the window to check what is drawn over it', partly: false, glyphs };
      if (away !== undefined) return { state: 'unsure', reason: 'part of it could not be brought into the window to check what is drawn over it', partly: false, glyphs };
      return { state: 'drawn', reason: '', partly: false, glyphs };
    } finally {
      if (scrollBack(kept)) await settle();
    }
  };
  const RANK: Record<TextState, number> = { drawn: 0, reader: 1, label: 2, unsure: 3, hidden: 4 };
  const placeOf = (el: Element): string => {
    if (args.mode === 'region') return '';
    if (also !== undefined && el.closest(also.selector) !== null) return also.place;
    const dialog = el.closest('[role="dialog"], [role="alertdialog"], dialog');
    if (dialog !== null) {
      const name = norm(dialog.getAttribute('aria-label')) || norm(dialog.querySelector('h1, h2, h3, [role="heading"]')?.textContent);
      return name !== '' ? `dialog "${clip(name, 40)}"` : 'the open dialog';
    }
    if (inMain(el)) return 'the main area';
    const landmark = el.closest(LANDMARK);
    if (landmark === null) return 'the page outside the main area';
    const label = norm(landmark.getAttribute('aria-label'));
    for (let a: Element | null = landmark; a !== null; a = a.parentElement) if (isSidebar(a)) return `the sidebar (${describe(landmark, label)})`;
    return label === '' ? 'the page outside the main area' : describe(landmark, label);
  };
  const commonAncestor = (nodes: Element[]): Element => {
    let common = nodes[0];
    for (const el of nodes.slice(1)) while (!common.contains(el) && common.parentElement !== null) common = common.parentElement;
    return common;
  };
  const namesKey = (el: Element): string => ['aria-label', 'aria-labelledby', 'alt', 'title'].map((attr) => el.getAttribute(attr) ?? '').join('\n');
  const standIn = (el: Element, taken: ReadonlySet<Element>): Element | undefined => {
    if (el.isConnected) return el;
    const copies = Array.from(document.getElementsByTagName(el.tagName)).filter((other) => other.textContent === el.textContent && namesKey(other) === namesKey(el) && !taken.has(other));
    return oneOf(copies, (copy) => copy, el, { x: 0, y: 0 }) ?? undefined;
  };
  const originalOf = new Map<TextFound, Element>();
  let found: TextFound[] = [];
  let holders = new Map<TextFound, Element[]>();
  for (const old of Array.from(document.querySelectorAll(`[${args.markAttr}]`))) old.removeAttribute(args.markAttr);
  const lowerNeedle = needle.toLowerCase();
  let left = 0;
  let leftExact = 0;
  const judgeAll = async (): Promise<void> => {
      const lowerFlat = flat.toLowerCase();
      const places: number[] = [];
      for (let at = lowerFlat.indexOf(lowerNeedle); at >= 0; at = lowerFlat.indexOf(lowerNeedle, at + 1)) places.push(at);
      const exactAt = new Set(places.filter((at) => isStrict(flat, at)));
      const ordered = [...places.filter((at) => exactAt.has(at)), ...places.filter((at) => !exactAt.has(at))];
      type Piece = { el: Element; from: number; to: number; field: boolean };
      const chosen: Array<{ at: number; pieces: Map<Node, Piece>; origin: Element; where: string }> = [];
      let unjudged: number[] = [];
      for (const [index, at] of ordered.entries()) {
        if (chosen.length >= args.placeCap) {
          unjudged = ordered.slice(index);
          break;
        }
        const pieces = new Map<Node, Piece>();
        for (const slot of slots.slice(at, at + needle.length)) {
          if (slot.field !== null) {
            if (!pieces.has(slot.field)) pieces.set(slot.field, { el: slot.field, from: 0, to: 0, field: true });
          } else if (slot.node !== null && slot.node.parentElement !== null) {
            const piece = pieces.get(slot.node);
            if (piece === undefined) pieces.set(slot.node, { el: slot.node.parentElement, from: slot.offset, to: slot.offset + 1, field: false });
            else piece.to = slot.offset + 1;
          }
        }
        for (const [node, piece] of pieces) if (!piece.field && (node.textContent ?? '').slice(piece.from, piece.to).trim() === '') pieces.delete(node);
        if (pieces.size === 0) continue;
        const origin = commonAncestor([...pieces.values()].map((piece) => piece.el));
        chosen.push({ at, pieces, origin, where: placeOf(origin) });
      }
      const namesOf = (el: Element): string[] => {
        const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
          .split(/\s+/)
          .filter((id) => id !== '')
          .map((id) => norm(document.getElementById(id)?.textContent))
          .join(' ');
        return [el.getAttribute('aria-label'), labelledBy, el.getAttribute('alt'), el.getAttribute('title')].map(norm).filter((n) => n !== '');
      };
      const candidates: Array<{ el: Element; name: string; at: number; exact: boolean }> = [];
      for (const el of named) {
        const names = namesOf(el);
        let pick: { name: string; at: number; exact: boolean } | null = null;
        for (const name of names) {
          const lower = name.toLowerCase();
          for (let at = lower.indexOf(lowerNeedle); at >= 0 && pick?.exact !== true; at = lower.indexOf(lowerNeedle, at + 1)) {
            const exact = isStrict(name, at);
            if (pick === null || exact) pick = { name, at, exact };
          }
        }
        if (pick !== null) candidates.push({ el, ...pick });
      }
      const orderedNames = [...candidates.filter((c) => c.exact), ...candidates.filter((c) => !c.exact)];
      const nameWhere = new Map(orderedNames.slice(0, args.nameCap).map(({ el }) => [el, placeOf(el)] as const));
      for (const { pieces, origin } of chosen) {
        remember(origin);
        for (const piece of pieces.values()) remember(piece.el);
      }
      for (const el of nameWhere.keys()) remember(el);
      for (const { at, pieces, origin, where } of chosen) {
        const end = at + needle.length;
        const covered = slots.slice(at, end);
        const crosses = blockAt.slice(at, end - 1).some(Boolean);
        const judged = new Map<Node, Judged>();
        const centredBefore = centredCount;
        for (const [node, piece] of pieces) {
          const glyphsOf = (text: Node) => (): Glyph[] => {
            const data = text.textContent ?? '';
            const range = document.createRange();
            const glyphs: Glyph[] = [];
            for (let i = piece.from; i < piece.to; i++) {
              if (/\s/.test(data[i])) continue;
              range.setStart(text, i);
              range.setEnd(text, i + 1);
              const r = range.getBoundingClientRect();
              glyphs.push({ key: i, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
            }
            return glyphs;
          };
          const fieldBox = (): Glyph[] => {
            const r = piece.el.getBoundingClientRect();
            return [{ key: 0, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } }];
          };
          const twin = (within: Element | null, shift: Shift): Twin | null => {
            if (within === null) return null;
            if (piece.field) {
              const value = norm(fieldText(piece.el));
              const field = oneOf(Array.from(within.getElementsByTagName(piece.el.tagName)).filter((other) => norm(fieldText(other)) === value), (other) => other, piece.el, shift);
              return field === null ? null : { el: field, measure: () => [{ key: 0, box: boxOf(field) }] };
            }
            const copies: Node[] = [];
            const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
            for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) if (text.textContent === node.textContent && text.parentElement?.tagName === piece.el.tagName) copies.push(text);
            const copy = oneOf(copies, (text) => text.parentElement as Element, piece.el, shift);
            return copy?.parentElement ? { el: copy.parentElement, measure: glyphsOf(copy) } : null;
          };
          judged.set(node, await judgeBox(piece.el, piece.field ? fieldBox : glyphsOf(node), piece.field ? null : piece.el, false, twin));
        }
        const verdicts = [...judged.values()];
        const partly = verdicts.some((v) => v.partly) || (verdicts.some((v) => v.state === 'drawn') && verdicts.some((v) => v.state === 'hidden'));
        let worst: Seen = { state: 'drawn', reason: '' };
        for (const seen of verdicts) if (RANK[seen.state] > RANK[worst.state]) worst = seen;
        let partText: string | undefined;
        if (partly) {
          let marked = '';
          const whys: string[] = [];
          let lastSeen = true;
          covered.forEach((slot, k) => {
            const ch = flat.charAt(at + k);
            if (/\s/.test(ch)) {
              marked += ' ';
              return;
            }
            const owner = slot.field ?? slot.node;
            const mark = owner === null ? undefined : judged.get(owner)?.glyphs.get(slot.field !== null ? 0 : slot.offset);
            const seen = mark === undefined ? lastSeen : mark.seen;
            lastSeen = seen;
            marked += seen ? ch : '\u0000';
            if (!seen && mark !== undefined && !whys.includes(mark.why)) whys.push(mark.why);
          });
          const runs = marked
            .split(/\u0000+/)
            .map(norm)
            .filter((run) => run !== '');
          const rest = whys.slice(0, 2).join(' and ') || 'hidden';
          partText = runs.length > 0 ? `a person sees ${runs.map((run) => `"${clip(run)}"`).join(', ')}, and the rest is ${rest}` : `a person sees none of it whole: part of it is ${rest}`;
        }
        const elements = [...pieces.values()].map((p) => drawnAgainAs.get(p.el) ?? p.el);
        const common = commonAncestor(elements);
        const holder = standIn(common, new Set()) ?? standIn(origin, new Set()) ?? common;
        const holderText = norm((holder as HTMLElement).innerText ?? holder.textContent);
        const matched = flat.slice(at, end);
        const exact = isStrict(flat, at);
        const item: TextFound = {
          state: partText !== undefined ? 'unsure' : worst.state,
          exact,
          crosses,
          where: holder.isConnected ? placeOf(holder) : where,
          what: holderText === matched ? describe(holder, holderText) : `inside ${describe(holder, holderText)}`,
          matched,
          shows: exact ? matched : touchingAt(flat, at, needle.length),
          reason: partText !== undefined ? `only part of it is on show: ${partText}` : worst.reason,
          ariaHidden: [...pieces.values()].some((piece) => readerHidden.has(piece.el)),
          broughtToMiddle: centredCount > centredBefore,
          byName: false,
          ...(partText !== undefined ? { partly: partText } : {}),
        };
        found.push(item);
        holders.set(item, [holder, ...elements]);
        originalOf.set(item, origin);
        if (item.exact && item.state === 'drawn' && !item.crosses) return;
      }
      left += unjudged.length;
      leftExact += unjudged.filter((place) => exactAt.has(place)).length;
      for (const [index, { el, name, at, exact }] of orderedNames.entries()) {
        if (index >= args.nameCap) {
          const rest = orderedNames.slice(index);
          left += rest.length;
          leftExact += rest.filter((c) => c.exact).length;
          break;
        }
        const centredBeforeName = centredCount;
        const nameKey = namesOf(el).join('\n');
        const twin = (within: Element | null, shift: Shift): Twin | null => {
          if (within === null) return null;
          const copy = oneOf(Array.from(within.getElementsByTagName(el.tagName)).filter((other) => namesOf(other).join('\n') === nameKey), (other) => other, el, shift);
          return copy === null ? null : { el: copy, measure: () => [{ key: 0, box: boxOf(copy) }] };
        };
        const judgedName = await judgeBox(el, () => [{ key: 0, box: boxOf(el) }], null, true, twin);
        const seen: Seen = judgedName.partly ? { state: 'unsure', reason: `only part of it is on show: part of it is ${[...judgedName.glyphs.values()].find((g) => !g.seen)?.why ?? 'hidden'}` } : judgedName;
        const present = standIn(drawnAgainAs.get(el) ?? el, new Set()) ?? standIn(el, new Set()) ?? el;
        const item: TextFound = {
          state: seen.state === 'drawn' ? 'label' : seen.state,
          exact,
          crosses: false,
          where: present.isConnected ? placeOf(present) : (nameWhere.get(el) ?? placeOf(present)),
          what: describe(el, name),
          matched: name.slice(at, at + needle.length),
          shows: exact ? name.slice(at, at + needle.length) : touchingAt(name, at, needle.length),
          reason: seen.state === 'drawn' ? `it is the accessible name of ${describe(el, name)}, not text drawn on screen` : seen.reason,
          ariaHidden: readerHidden.has(el),
          broughtToMiddle: centredCount > centredBeforeName,
          byName: true,
        };
        found.push(item);
        holders.set(item, [present]);
        originalOf.set(item, el);
      }
  };
  if (needle !== '') {
    const HOVER_EVENTS = ['pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointermove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'mousemove'];
    const stopHover = (event: Event) => event.stopImmediatePropagation();
    for (const type of HOVER_EVENTS) window.addEventListener(type, stopHover, true);
    try {
      await judgeAll();
    } finally {
      if (scrollBack(everKept)) await settle();
      if (everKept.size > 0) await drawnAgain();
      for (const type of HOVER_EVENTS) window.removeEventListener(type, stopHover, true);
    }
  }
  found.sort((a, b) => Number(b.exact) - Number(a.exact) || Number(a.byName) - Number(b.byName) || RANK[a.state] - RANK[b.state]);
  const connectedHolders = new Set([...holders.values()].map((els) => els[0]).filter((el) => el !== undefined && el.isConnected));
  found.forEach((item, index) => {
    const first = holders.get(item)?.[0];
    const original = originalOf.get(item);
    const holder = (first === undefined ? undefined : standIn(first, connectedHolders)) ?? (original === undefined ? undefined : standIn(original, connectedHolders));
    if (holder === undefined) return;
    const marks = (holder.getAttribute(args.markAttr) ?? '').split(' ').filter((mark) => mark !== '');
    holder.setAttribute(args.markAttr, [...marks, String(index)].join(' '));
  });
  const datedHits = needle === '' ? [] : dated.filter((d) => d.value.toLowerCase().includes(lowerNeedle)).map((d) => ({ name: fieldName(d.el), value: d.value }));
  return { root: rootState, away: false, blank, found, dated: datedHits, judged: found.length, left, leftExact };
}

export const textProbeInPage = inPage(textProbe, [wholeWordsAt, touchingAt]);

export interface WordsShotArgs {
  key: string;
  broughtToMiddle: boolean;
}

export async function wordsIntoView(el: Element, args: WordsShotArgs): Promise<{ box: { x: number; y: number; width: number; height: number }; scrolled: boolean } | null> {
  if (!el.isConnected) return null;
  const HOVER_EVENTS = ['pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointermove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'mousemove'];
  const drawnAgainWithin = (limitMs: number): Promise<void> =>
    new Promise((resolve) => {
      const late = setTimeout(resolve, limitMs);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            clearTimeout(late);
            resolve();
          }, 0),
        ),
      );
    });
  const measured = () => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  const r = el.getBoundingClientRect();
  let wholeInWindow = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  for (let a: Element | null = el.parentElement; a !== null && wholeInWindow; a = a.parentElement) {
    const style = getComputedStyle(a);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = a.getBoundingClientRect();
    if (r.left < box.left || r.top < box.top || r.right > box.right || r.bottom > box.bottom) wholeInWindow = false;
  }
  if (wholeInWindow && !args.broughtToMiddle) return { box: measured(), scrolled: false };
  const stopHover = (event: Event) => event.stopImmediatePropagation();
  for (const type of HOVER_EVENTS) window.addEventListener(type, stopHover, true);
  const kept: Array<[Element, number, number]> = [];
  for (let a: Element | null = el.parentElement; a !== null; a = a.parentElement) kept.push([a, a.scrollLeft, a.scrollTop]);
  (window as unknown as Record<string, unknown>)[args.key] = { kept, stopHover };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  for (const [box, left, top] of kept) {
    const style = getComputedStyle(box);
    const keepLeft = style.overflowX === 'hidden' || style.overflowX === 'clip' ? left : box.scrollLeft;
    const keepTop = style.overflowY === 'hidden' || style.overflowY === 'clip' ? top : box.scrollTop;
    if (keepLeft !== box.scrollLeft || keepTop !== box.scrollTop) box.scrollTo({ left: keepLeft, top: keepTop, behavior: 'instant' });
  }
  await drawnAgainWithin(1000);
  return { box: measured(), scrolled: kept.some(([box, left, top]) => box.scrollLeft !== left || box.scrollTop !== top) };
}

export async function wordsScrollBack(key: string): Promise<void> {
  const holder = window as unknown as Record<string, unknown>;
  const held = holder[key] as { kept: Array<[Element, number, number]>; stopHover: (event: Event) => void } | undefined;
  delete holder[key];
  const HOVER_EVENTS = ['pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'pointermove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'mousemove'];
  const drawnAgainWithin = (limitMs: number): Promise<void> =>
    new Promise((resolve) => {
      const late = setTimeout(resolve, limitMs);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          setTimeout(() => {
            clearTimeout(late);
            resolve();
          }, 0),
        ),
      );
    });
  if (held === undefined) return;
  let moved = false;
  for (const [box, left, top] of held.kept) {
    if (box.scrollLeft === left && box.scrollTop === top) continue;
    box.scrollTo({ left, top, behavior: 'instant' });
    moved = true;
  }
  if (moved) await drawnAgainWithin(1000);
  await drawnAgainWithin(1000);
  for (const type of HOVER_EVENTS) window.removeEventListener(type, held.stopHover, true);
}

export function clearMarks(args: { attrs: readonly string[]; outline: string }): void {
  for (const attr of args.attrs) for (const marked of Array.from(document.querySelectorAll(`[${attr}]`))) marked.removeAttribute(attr);
  for (const ring of Array.from(document.querySelectorAll(`[${args.outline}]`))) ring.remove();
}

export function fieldStyles(): Array<[Element, string | null]> {
  const roots: Array<Document | ShadowRoot> = [document];
  const fields: Array<[Element, string | null]> = [];
  for (let i = 0; i < roots.length; i += 1) {
    for (const el of Array.from(roots[i].querySelectorAll('*'))) {
      if (el.shadowRoot !== null) roots.push(el.shadowRoot);
      if (el.matches('input, textarea, [contenteditable]')) fields.push([el, el.getAttribute('style')]);
    }
  }
  return fields;
}

export function restoreFieldStyles(fields: Array<[Element, string | null]>): void {
  const same = document.createElement('div');
  for (const [el, style] of fields) {
    const now = el.getAttribute('style');
    if (now === style) continue;
    if (style === null) {
      if (now === '') el.removeAttribute('style');
      continue;
    }
    same.setAttribute('style', style);
    if (now !== null && (el as HTMLElement).style.cssText === same.style.cssText) el.setAttribute('style', style);
  }
}
