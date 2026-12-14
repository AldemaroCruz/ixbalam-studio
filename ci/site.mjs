import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { strict as assert } from 'node:assert';

const sha = value => createHash('sha256').update(value).digest('hex');
const root = join(import.meta.dirname, '..');

const types = new Map([
  ['.html', ['text/html']], ['.css', ['text/css']], ['.js', ['text/javascript', 'application/javascript']],
  ['.webp', ['image/webp']], ['.svg', ['image/svg+xml']], ['.woff2', ['font/woff2']], ['.txt', ['text/plain']]
]);

export function checkMime(path, value) {
  const mime = value?.split(';')[0].trim().toLowerCase();
  assert.ok(types.get(extname(path))?.includes(mime), 'Tipo MIME incorrecto en ' + path);
}

export function siteId(value) {
  assert.match(value || '', /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/, 'FIREBASE_SITE_ID inválido');
  return value;
}

// La configuración de Hosting se genera desde la misma política que usa el servidor de pruebas.
export function readPolicy(text) {
  const [pattern, ...rules] = text.trim().split(/\r?\n/);
  assert.equal(pattern, '/*');
  const headers = Object.create(null);
  for (const rule of rules) {
    const pair = /^\s+([a-zA-Z-]+):\s+([^\r\n]+)$/.exec(rule);
    assert.ok(pair, 'Regla HTTP inválida');
    const key = pair[1].toLowerCase();
    assert.ok(!(key in headers), 'Cabecera repetida');
    headers[key] = pair[2].trim();
  }
  const csp = headers['content-security-policy'] || '';
  const ruleset = csp.split(';').map(rule => rule.trim());
  assert.doesNotMatch(csp, /unsafe-|https?:|\*/i);
  for (const name of ['default-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors', 'frame-src', 'connect-src', 'worker-src']) {
    assert.ok(ruleset.includes(name + " 'none'"), 'Falta restringir ' + name);
  }
  for (const name of ['script-src', 'style-src', 'img-src', 'font-src']) {
    assert.ok(ruleset.includes(name + " 'self'"), 'Origen incorrecto en ' + name);
  }
  assert.equal(ruleset.length, 12, 'Revisá las directivas de CSP');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(headers['permissions-policy'], 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  assert.equal(headers['strict-transport-security'], 'max-age=31536000');
  assert.equal(Object.keys(headers).length, 8, 'Hay cabeceras no revisadas');
  headers['cache-control'] = 'public, max-age=0, must-revalidate';
  return { headers: [{ glob: '**', headers }] };
}

function inventory(path, prefix = '') {
  assert.ok(lstatSync(path).isDirectory(), 'Se requiere un directorio real');
  const list = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const key = prefix + entry.name;
    if (entry.isDirectory()) {
      assert.ok(['assets', 'assets/fonts', 'assets/img'].includes(key), 'Directorio imprevisto en dist');
      list.push(...inventory(join(path, entry.name), key + '/'));
    }
    else {
      assert.ok(entry.isFile(), 'Se detectó un enlace o archivo especial');
      list.push(key);
    }
  }
  return list;
}

export function bundle(directory = join(root, 'dist')) {
  assert.ok(lstatSync(join(root, 'ci/public-files.txt')).isFile(), 'La lista debe ser un archivo regular');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.equal(Object.keys(pkg[key] ?? {}).length, 0, 'Se agregaron dependencias. Integrá npm ci y auditoría antes de publicar.');
  }
  const approved = readFileSync(join(root, 'ci/public-files.txt'), 'utf8').trim().split(/\r?\n/).sort();
  assert.ok(approved.includes('index.html') && approved.length === new Set(approved).size);
  assert.deepEqual(inventory(directory).sort(), [...approved, '_headers'].sort(), 'Revisá dist/ y ci/public-files.txt');
  const config = readPolicy(readFileSync(join(directory, '_headers'), 'utf8'));
  const files = new Map();
  for (const path of approved) {
    assert.match(path, /^(?:index\.html|assets\/studio\.(?:js|css)|assets\/img\/[\w-]+\.(?:webp|svg)|assets\/fonts\/[\w-]+(?:\.woff2|-OFL\.txt))$/);
    const data = readFileSync(join(directory, path));
    assert.ok(data.length > 0);
    files.set('/' + path, data);
  }
  const fingerprint = sha(JSON.stringify([config, Array.from(files, ([name, data]) => [name, sha(data)])]));
  return { files, config, fingerprint };
}

if (import.meta.main) console.log('fingerprint=' + bundle().fingerprint);
