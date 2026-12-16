const APP_DIR_STUB = '/Users/you/Library/Application Support/com.raymondgochuico.cairn';

const warned = new Set<string>();
function stubbed(name: string): string {
  if (!warned.has(name)) {
    warned.add(name);
    console.warn(`[browser-shim/api/path] ${name} stubbed →`, APP_DIR_STUB);
  }
  return APP_DIR_STUB;
}

export async function appDataDir(): Promise<string> {
  return stubbed('appDataDir');
}

export async function appConfigDir(): Promise<string> {
  return stubbed('appConfigDir');
}

export async function join(...paths: string[]): Promise<string> {
  const whole = paths.map((p) => (p.endsWith('/') || p.endsWith('\\') ? p : `${p}/`)).join('');
  let out = whole.startsWith('/') ? '/' : '';
  for (const part of whole.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out !== '/' && out !== '') {
        const cut = out.lastIndexOf('/');
        out = cut < 0 ? '' : out.slice(0, Math.max(cut, 1));
      }
      continue;
    }
    out = out === '' || out.endsWith('/') || out.endsWith('\\') ? `${out}${part}` : `${out}/${part}`;
  }
  return out;
}
