import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, 'dist');
const types = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8']
]);

// La configuración global de cabeceras también se puede usar en un host estático.
function readPolicy() {
  const [pattern, ...lines] = readFileSync(join(root, '_headers'), 'utf8').trim().split(/\r?\n/);
  if (pattern !== '/*') throw new Error('Se esperaba una política global para el sitio.');
  const headers = Object.create(null);
  for (const line of lines) {
    const match = line.match(/^\s+([a-zA-Z-]+):\s+(.+)$/);
    if (!match || match[1] in headers) throw new Error('Revisá el formato de dist/_headers.');
    headers[match[1]] = match[2];
  }
  if (!headers['Content-Security-Policy']) throw new Error('Falta la CSP del sitio.');
  return Object.freeze(headers);
}

const security = readPolicy();
const index = { data: readFileSync(join(root, 'index.html')), type: 'text/html; charset=utf-8' };
const files = new Map([['/', index], ['/index.html', index]]);

// Una copia de trabajo dentro de assets/ no debe volverse pública por su extensión.
const publicAssets = [
  'studio.css', 'studio.js',
  'fonts/dm-mono-400.woff2', 'fonts/dm-mono-OFL.txt',
  'fonts/inter-400.woff2', 'fonts/inter-700.woff2', 'fonts/inter-OFL.txt',
  'fonts/space-grotesk-700.woff2', 'fonts/space-grotesk-OFL.txt',
  'img/ixbalam.webp', 'img/favicon.svg',
  'img/jaguar.webp', 'img/jaguar-sm.webp', 'img/jaguar.svg', 'img/jaguar-lineal.svg',
  'img/clipforge.webp', 'img/clipforge-sm.webp', 'img/onda.svg',
  'img/lexsv.webp', 'img/lexsv-sm.webp',
  'img/espiral.svg', 'img/espiral-clara.svg', 'img/trazos.svg'
];

// Solo leemos del disco al arrancar. La URL de la petición es una clave del mapa.
for (const asset of publicAssets) {
  const type = types.get(extname(asset));
  if (!type) throw new Error('Falta el tipo MIME de ' + asset);
  files.set('/assets/' + asset, { type, data: readFileSync(join(root, 'assets', asset)) });
}

export function serve(req, res) {
  const allowed = req.method === 'GET' || req.method === 'HEAD';
  const file = allowed && files.get(req.url.split('?', 1)[0]);
  const status = !allowed ? 405 : file ? 200 : 404;
  const data = file ? file.data : Buffer.from(allowed ? 'Página no encontrada.\n' : 'Método no permitido.\n');
  const headers = {
    ...security,
    'Content-Type': file ? file.type : 'text/plain; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': !file ? 'no-store' : file === index ? 'no-cache' : 'public, max-age=3600'
  };
  if (!allowed) headers.Allow = 'GET, HEAD';
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : data);
}

export function makeServer() {
  return createServer({
    requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 5000,
    maxHeaderSize: 16384, requireHostHeader: true
  }, serve);
}

// La comparación de URL permite arrancar también en versiones sin import.meta.main.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT debe ser un entero entre 1 y 65535.');
  }
  const server = makeServer();
  server.on('error', err => {
    console.error('No se pudo iniciar Ixbalam Studio.', err.code);
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log('Ixbalam Studio disponible en http://' + host + ':' + port));
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => server.close());
  }
}
