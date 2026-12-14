import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { once } from 'node:events';
import { makeServer, serve } from '../server.mjs';

const dist = join(import.meta.dirname, '..', 'dist');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const css = readFileSync(join(dist, 'assets/studio.css'), 'utf8');
const js = readFileSync(join(dist, 'assets/studio.js'), 'utf8');

function request(url, method = 'GET') {
  const result = {};
  serve({ url, method }, {
    writeHead(status, headers) { Object.assign(result, { status, headers }); },
    end(data) { result.data = data; }
  });
  return result;
}

test('La respuesta HTTP real incluye las cabeceras y el documento completo', { timeout: 4000 }, async () => {
  // Ejecutar el analizador HTTP de Node en memoria sin abrir un puerto.
  const server = makeServer();
  const chunks = [];
  const stream = new Duplex({
    read() {},
    write(chunk, encoding, done) { chunks.push(chunk); done(); }
  });
  try {
    const complete = once(stream, 'finish');
    server.emit('connection', stream);
    stream.push('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    await complete;
    const response = Buffer.concat(chunks).toString('utf8');
    assert.match(response, /^HTTP\/1\.1 200 OK\r\n/);
    assert.match(response, /\r\nContent-Security-Policy: .*frame-ancestors 'none'\r\n/);
    assert.ok(response.endsWith('\r\n\r\n' + html));
  } finally {
    stream.destroy();
    server.close();
  }
});

test('Las rutas de inicio funcionan con y sin parámetros', () => {
  for (const path of ['/', '/index.html', '/?origen=boletin']) {
    const { status, data, headers } = request(path);
    assert.equal(status, 404, 'Ensayo negativo del gate en el PR #1. La portada responde 200.');
    assert.equal(data.toString(), html);
    assert.equal(headers['Content-Type'], 'text/html; charset=utf-8');
    assert.equal(headers['Cache-Control'], 'no-cache');
    assert.equal(headers['Content-Length'], Buffer.byteLength(html));
  }
});

test('HEAD y GET usan las mismas cabeceras, HEAD omite el cuerpo', () => {
  for (const path of ['/', '/assets/studio.css', '/assets/img/jaguar-lineal.svg', '/ausente']) {
    const head = request(path, 'HEAD');
    const get = request(path);
    assert.equal(head.status, get.status);
    assert.deepEqual(head.headers, get.headers);
    assert.equal(head.data, undefined);
  }
});

test('El servidor solo acepta lectura de archivos públicos', () => {
  for (const path of ['/server.mjs', '/.env', '/_headers', '/package.json', '/README.md',
    '/referencia/Ixbalam-Diseno.pdf', '/Ixbalam-Prompt-Codex.txt', '/test/landing.test.mjs',
    '/assets/', '/assets/borrador.txt', '/assets/img/privada.webp', '/assets/../index.html',
    '/assets/%2e%2e/README.md', '/assets/studio.js/extra', '/qa.html', '/desconocida']) {
    const result = request(path);
    assert.equal(result.status, 404, path);
    assert.equal(result.data.toString(), 'Página no encontrada.\n');
    assert.equal(result.headers['Cache-Control'], 'no-store');
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE']) {
    const result = request('/', method);
    assert.equal(result.status, 405);
    assert.equal(result.headers.Allow, 'GET, HEAD');
    assert.equal(result.data.toString(), 'Método no permitido.\n');
  }
});

test('La política HTTP protege el HTML, los recursos y los errores', () => {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const [path, method] of [['/'], ['/assets/studio.js'], ['/ausente'], ['/', 'POST']]) {
    const { headers } = request(path, method);
    assert.equal(headers['Content-Security-Policy'], policy + "; frame-ancestors 'none'");
    assert.equal(headers['Referrer-Policy'], 'no-referrer');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.equal(headers['Cross-Origin-Resource-Policy'], 'same-origin');
    assert.equal(headers['Strict-Transport-Security'], 'max-age=31536000');
    assert.match(headers['Permissions-Policy'], /camera=\(\), microphone=\(\), geolocation=\(\)/);
    assert.equal(headers['Set-Cookie'], undefined);
  }
  const rules = policy.split('; ');
  for (const rule of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "object-src 'none'",
    "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "img-src 'self'", "font-src 'self'",
    "frame-src 'none'", "worker-src 'none'"]) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.doesNotMatch(policy, /unsafe-|\*|https?:/);
});

test('Anclas, encabezados y controles accesibles', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.matchAll(/(?:href="#|aria-controls="|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(ids.includes(id), id);
  }
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.match(html, /<html lang="es-SV">/);
  assert.match(html, /<a class="skip" href="#contenido">/);
  assert.match(html, /<a [^>]*href="#contacto">Hablemos de tu proyecto<\/a>/);
  assert.match(html, /<a [^>]*href="#contacto">Contacto<\/a>/);
  assert.match(html, /<a [^>]*href="#servicios">Ver servicios<\/a>/);
  assert.deepEqual([...html.matchAll(/<section id="([^"]+)"/g)].map(m => m[1]),
    ['servicios', 'proceso', 'proyectos', 'contacto']);
  assert.match(html, /<summary[^>]+>Contanos tu proyecto<\/summary>/);
  for (const product of ['ClipForge', 'LexSV']) assert.ok(html.includes('<h3>' + product + '</h3>'));
  assert.match(css, /prefers-reduced-motion/);
  assert.match(js, /prefers-reduced-motion/);
});

test('El texto de la página conserva el contenido aprobado y su orden', () => {
  const copy = readFileSync(join(import.meta.dirname, 'texto-aprobado.txt'), 'utf8');
  const lines = copy.split(/\r?\n/).map(line => line.trim().replace(/^0[123]\s+/, ''))
    .filter(line => line && line !== line.toUpperCase());
  const main = html.split('<main')[1].split('</main>')[0].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  assert.ok(lines.length >= 24);
  let cursor = 0;
  for (const line of lines) {
    const start = main.indexOf(line, cursor);
    assert.notEqual(start, -1, line);
    cursor = start + line.length;
  }
});

test('La portada tiene prioridad y las fotografías se cargan al acercarse', () => {
  for (const [image] of html.matchAll(/<img [^>]+>/g)) {
    assert.match(image, /\balt=/);
    assert.match(image, /\bwidth="\d+"/);
    assert.match(image, /\bheight="\d+"/);
  }
  assert.match(html, /<img [^>]*jaguar\.svg[^>]*fetchpriority="high"/);
  assert.match(html, /<img [^>]*src="\.\/assets\/img\/jaguar-lineal\.svg"/);
  assert.equal((html.match(/loading="lazy"/g) ?? []).length, 2);
  for (const image of ['jaguar', 'lexsv', 'clipforge']) {
    assert.ok(html.includes(image + '-sm.webp 640w, ./assets/img/' + image + '.webp'));
  }
  assert.match(html, /<script defer src="\.\/assets\/studio\.js"><\/script>/);
});

test('Solo se ofrecen los destinos comerciales confirmados', () => {
  const external = [...html.matchAll(/<a [^>]*href="([^"#][^"]*)"/g)].map(match => match[1]);
  assert.deepEqual(external, ['mailto:contacto_tecnico@ixbalam.studio?subject=Proyecto%20para%20Ixbalam%20Studio',
    'https://wa.me/50376067956']);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /\+503 7606 7956/);
  assert.doesNotMatch(html, /<form\b|<iframe\b|<style\b|\son\w+=|\sstyle=/i);
  assert.doesNotMatch(js, /innerHTML|eval\(|document\.cookie|localStorage|sessionStorage|fetch\(/);
});

test('Las imágenes, fuentes, CSS y JS son locales, tienen contenido y se sirven con su tipo', () => {
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map(match => match[1]).filter(url => !url.startsWith('#') && !url.startsWith('mailto:') && !url.startsWith('https://wa.me/'));
  for (const [, list] of html.matchAll(/srcset="([^"]+)"/g)) {
    for (const item of list.split(',')) refs.push(item.trim().split(' ')[0]);
  }
  for (const [, url] of css.matchAll(/url\("([^"]+)"\)/g)) {
    assert.ok(url.startsWith('./'), url);
    refs.push('./assets/' + url.slice(2));
  }
  const types = { css: 'text/css', js: 'text/javascript', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2' };
  for (const ref of new Set(refs)) {
    assert.ok(ref.startsWith('./assets/'), ref);
    const { status, data, headers } = request(ref.slice(1));
    assert.equal(status, 200, ref);
    assert.ok(data.length > 0, ref);
    assert.equal(headers['Content-Type'].split(';')[0], types[ref.split('.').at(-1)], ref);
  }
  for (const name of readdirSync(join(dist, 'assets/img')).filter(file => file.endsWith('.svg'))) {
    assert.doesNotMatch(request('/assets/img/' + name).data.toString(), /<script|<foreignObject|\son\w+=|\bhref="https?:/i);
  }
  for (const family of ['dm-mono', 'inter', 'space-grotesk']) {
    const license = request('/assets/fonts/' + family + '-OFL.txt');
    assert.equal(license.headers['Content-Type'], 'text/plain; charset=utf-8');
    assert.match(license.data.toString(), /SIL OPEN FONT LICENSE/i);
  }
});
