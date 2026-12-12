const CHOICE_LINE = /^(\s*)- (combobox|listbox)\b(.*):\s*$/;
const OPTION_LINE = /^(\s*)- option\b(.*)$/;
const QUOTED = /^"((?:[^"\\]|\\.)*)"/;

const indentOf = (line: string): number => line.length - line.trimStart().length;

function unquote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) return trimmed.slice(1, -1).replace(/''/g, "'");
  return trimmed;
}

function optionName(rest: string): { name: string; selected: boolean } {
  const body = rest.trim().replace(/:$/, '');
  const quoted = body.match(QUOTED);
  return { name: quoted ? unquote(`"${quoted[1]}"`) : body.replace(/\[.*?\]/g, '').trim(), selected: /\[selected\]/.test(body) };
}

export function collapseChoices(snapshot: string): string {
  const lines = snapshot.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const choice = line.match(CHOICE_LINE);
    if (!choice) {
      out.push(line);
      continue;
    }
    const base = indentOf(line);
    let j = i + 1;
    const options: Array<{ name: string; selected: boolean }> = [];
    let others = 0;
    while (j < lines.length && (lines[j].trim() === '' || indentOf(lines[j]) > base)) {
      const option = lines[j].match(OPTION_LINE);
      if (option) options.push(optionName(option[2]));
      else if (lines[j].trim() !== '') others += 1;
      j += 1;
    }
    if (options.length === 0 || others > 0) {
      out.push(line);
      continue;
    }
    const chosen = options.filter((o) => o.selected).map((o) => JSON.stringify(o.name));
    const shown = chosen.length > 0 ? chosen.join(', ') : 'nothing chosen';
    out.push(`${choice[1]}- ${choice[2]}${choice[3]}: ${shown} (${options.length} ${options.length === 1 ? 'option' : 'options'})`);
    i = j - 1;
  }
  return out.join('\n');
}

export function readableParts(line: string): string[] {
  let body = line.trim();
  if (!body.startsWith('- ')) return [];
  body = body.slice(2).trim();
  if (body.startsWith("'") && body.endsWith("'")) body = body.slice(1, -1).replace(/''/g, "'");
  const role = body.match(/^[^\s:"]+/)?.[0] ?? '';
  if (role.startsWith('/')) return [];
  let rest = body.slice(role.length).trimStart();
  const parts: string[] = [];
  const name = rest.match(QUOTED);
  if (name) {
    parts.push(unquote(`"${name[1]}"`));
    rest = rest.slice(name[0].length).trimStart();
  }
  rest = rest.replace(/^(\[[^\]]*\]\s*)+/, '');
  if (rest.startsWith(':')) {
    const value = unquote(rest.slice(1));
    if (value !== '') parts.push(value);
  }
  return parts.map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p !== '');
}

export function snapshotLinesWith(snapshot: string, text: string, caseSensitive = false): string[] {
  const fold = (value: string) => (caseSensitive ? value : value.toLowerCase());
  const wanted = fold(text.replace(/\s+/g, ' ').trim());
  if (wanted === '') return [];
  return snapshot
    .split('\n')
    .filter((line) => readableParts(line).some((part) => fold(part).includes(wanted)))
    .map((line) => line.trim());
}
