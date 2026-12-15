import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { bundle, checkMime, readPolicy } from './site.mjs';
import { checkHead } from './check-head.mjs';
import { serve } from '../server.mjs';
import { checkReleaseJob, publish } from './publish.mjs';
import { smoke } from './smoke.mjs';

const input = bundle();
const site = 'demo-ixbalam';
const commit = 'a'.repeat(40);
const name = 'sites/' + site + '/versions/local1';
const upload = 'https://upload-firebasehosting.googleapis.com/upload/' + name + '/files';
const base = 'https://firebasehosting.googleapis.com/v1beta1/';
const identity = { site, commit, token: 'simulated-only', expected: input.fingerprint, input,
  verifyHead: async sha => assert.equal(sha, commit) };
const policy = readFileSync(new URL('../dist/_headers', import.meta.url), 'utf8');
const directory = join(import.meta.dirname, '../dist');

test('El publicador rechaza la ejecución local, los PR y los jobs de validación', () => {
  const job = {
    GITHUB_ACTIONS: 'true', GITHUB_JOB: 'deploy', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_ACTOR_ID: '25622607', GITHUB_TRIGGERING_ACTOR: 'AldemaroCruz', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY_ID: '1496864160',
    GITHUB_REPOSITORY_OWNER_ID: '25622607',
    GITHUB_WORKFLOW_REF: 'AldemaroCruz/ixbalam-studio/.github/workflows/ixbalam.yml@refs/heads/main'
  };
  checkReleaseJob(job);
  assert.throws(() => checkReleaseJob({}), /job deploy/);
  for (const change of [
    { GITHUB_ACTOR_ID: '1' }, { GITHUB_TRIGGERING_ACTOR: 'otro' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_JOB: 'security' }, { GITHUB_REF: 'refs/tags/main' },
    { GITHUB_REPOSITORY_ID: '0' }, { GITHUB_REPOSITORY_OWNER_ID: '0' },
    { GITHUB_WORKFLOW_REF: 'otro' }, { GITHUB_ACTIONS: 'false' }
  ]) assert.throws(() => checkReleaseJob({ ...job, ...change }), /job deploy/);
});

function simulation(options = {}) {
  const seen = [];
  let hashes;
  async function transport(url, request) {
    assert.equal(request.headers.authorization, 'Bearer simulated-only');
    assert.equal(request.redirect, 'error');
    seen.push(url);
    if (url === base + 'sites/' + site + '/versions') {
      assert.deepEqual(JSON.parse(request.body).config.headers[0].glob, '**');
      assert.match(JSON.parse(request.body).config.headers[0].headers['content-security-policy'], /frame-ancestors 'none'/);
      return Response.json({ name, status: 'CREATED' });
    }
    if (url === base + name + ':populateFiles') {
      hashes = JSON.parse(request.body).files;
      assert.deepEqual(Object.keys(hashes), [...input.files.keys()]);
      return Response.json({ uploadUrl: options.destination || upload,
        uploadRequiredHashes: options.cached ? [] : [...new Set(Object.values(hashes))] });
    }
    if (url.startsWith(upload + '/')) {
      if (options.failUpload) return new Response('', { status: 403 });
      const hash = createHash('sha256').update(request.body).digest('hex');
      assert.equal(url, upload + '/' + hash);
      const key = Object.keys(hashes).find(path => hashes[path] === hash);
      assert.ok(gunzipSync(request.body).equals(input.files.get(key)));
      return new Response('');
    }
    if (url === base + name + '?updateMask=status') {
      assert.equal(request.method, 'PATCH');
      assert.equal(JSON.parse(request.body).status, 'FINALIZED');
      return Response.json({ name, status: options.incomplete ? 'CREATED' : 'FINALIZED' });
    }
    assert.equal(url, base + 'sites/' + site + '/releases?versionName=' + encodeURIComponent(name));
    return Response.json({ version: { name } });
  }
  return { seen, run: (params = {}) => publish({ ...identity, transport, ...params }) };
}

test('El manifiesto solo incorpora archivos revisados y conserva la configuración fuera del contenido', () => {
  assert.equal(input.files.size, 24);
  assert.match(input.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(input.files.has('/_headers'), false);
  assert.ok(input.files.has('/assets/img/jaguar-lineal.svg'));
  assert.ok(input.files.has('/index.html'));
  assert.equal(bundle().fingerprint, input.fingerprint);
  assert.ok(![...input.files.keys()].some(n => n.includes('server.mjs') || n.includes('.env')));
  for (const [url, bytes] of input.files) {
    serve({ method: 'GET', url }, {
      writeHead(status, headers) {
        assert.equal(status, 200, url);
        checkMime(url, headers['Content-Type']);
      },
      end(data) { assert.ok(bytes.equals(data), url); }
    });
  }
});

test('Los cambios de contenido cambian la huella y un archivo imprevisto bloquea el paquete', t => {
  const temp = mkdtempSync(join(tmpdir(), 'ixbalam-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync(directory, temp, { recursive: true });
  writeFileSync(join(temp, 'index.html'), 'cambio');
  assert.notEqual(bundle(temp).fingerprint, input.fingerprint);
  writeFileSync(join(temp, 'interno.txt'), 'interno');
  assert.throws(() => bundle(temp), /Revisá dist/);
});

test('Un enlace a otro directorio queda excluido aun si sus archivos coinciden', t => {
  const temp = mkdtempSync(join(tmpdir(), 'ixbalam-link-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  symlinkSync(directory, join(temp, 'dist'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => bundle(join(temp, 'dist')), /directorio real/);
  symlinkSync(join(directory, 'assets'), join(temp, 'assets'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => bundle(temp), /enlace/);
});

test('Una política debilitada o una cabecera repetida impiden publicar', () => {
  assert.throws(() => readPolicy(policy.replace("script-src 'self'", "script-src 'unsafe-inline'")));
  assert.throws(() => readPolicy(policy.replace("frame-ancestors 'none'", '')));
  assert.throws(() => readPolicy(policy.trim() + '\n  Referrer-Policy: origin'));
  assert.throws(() => readPolicy(policy.replace('usb=()', 'usb=*')));
  assert.throws(() => readPolicy(policy.replace('payment=(), ', '')));
  assert.throws(() => readPolicy(policy.replace('31536000', '31536000; includeSubDomains')));
});

test('Una huella distinta, un sitio inválido o un token ausente fallan antes de llamar a Google', async () => {
  const { run, seen } = simulation();
  await assert.rejects(run({ expected: 'otro' }));
  await assert.rejects(run({ site: 'https://ejemplo.test' }));
  await assert.rejects(run({ token: '' }));
  assert.equal(seen.length, 0);
});

test('Publicación simulada con compresión, integridad de cada recurso y reutilización de archivos', async () => {
  for (const cached of [false, true]) {
    const { run, seen } = simulation({ cached });
    assert.equal(await run(), name);
    assert.equal(seen.at(-1).includes('/releases?'), true);
    assert.equal(seen.length === 4, cached);
  }
});

test('Los destinos inesperados no reciben credenciales', async () => {
  const { run, seen } = simulation({ destination: 'https://ejemplo.test/files' });
  await assert.rejects(run(), /Destino/);
  assert.equal(seen.length, 2);
  assert.ok(seen.every(url => url.startsWith(base)));
});

test('Reanudar exige un borrador vacío del mismo publicador, SHA, política y huella', async () => {
  const created = '2026-01-01T00:00:00Z';
  const id = 'a'.repeat(16);
  const draft = 'sites/' + site + '/versions/' + id;
  const resume = [commit, input.fingerprint, id, created].join('|');
  for (const bad of ['', 'fecha', 'autor', 'estado', 'política', 'ocupado', 'otra página', 'hash', '403']) {
    let files;
    let releases = 0;
    const config = JSON.parse(JSON.stringify(input.config));
    async function transport(url, options) {
      assert.equal(options.redirect, 'error');
      if (url === base + draft) {
        assert.equal(options.method, 'GET');
        if (bad === '403') return Response.json({ error: { status: 'PERMISSION_DENIED', message: 'privado' } }, { status: 403 });
        return Response.json({ name: draft, config: bad === 'política' ? {} : config,
          status: bad === 'estado' ? 'FINALIZED' : 'CREATED', createTime: bad === 'fecha' ? '' : created,
          createUser: { email: bad === 'autor' ? 'otro' : 'ixbalam-hosting@' + site + '.iam.gserviceaccount.com' } });
      }
      if (url === base + draft + '/files?pageSize=100') {
        if (!files) return Response.json(bad === 'ocupado' ? { files: [{}] } : bad === 'otra página' ? { nextPageToken: 'x' } : {});
        return Response.json({ files: Object.entries(files).map(([path, hash]) => ({ path, hash: bad === 'hash' ? 'x' : hash })) });
      }
      if (url === base + draft + ':populateFiles') {
        files = JSON.parse(options.body).files;
        return Response.json({});
      }
      if (url === base + draft + '?updateMask=status') return Response.json({ name: draft, status: 'FINALIZED', config });
      assert.equal(url, base + 'sites/' + site + '/releases?versionName=' + encodeURIComponent(draft));
      releases++;
      return Response.json({ version: { name: draft } });
    }
    const run = () => publish({ ...identity, resume, transport });
    if (!bad) assert.equal(await run(), draft);
    else if (bad === '403') await assert.rejects(run(), e => e.message.includes('PERMISSION_DENIED') && !e.message.includes('privado'));
    else await assert.rejects(run());
    assert.equal(releases, bad ? 0 : 1);
  }
});

test('Un recibo de reanudación ajeno o mal formado no llega a la red', async () => {
  const { seen, run } = simulation();
  for (const resume of ['otro', [commit, input.fingerprint, '../redirect', '2026-01-01'].join('|'),
    ['b'.repeat(40), input.fingerprint, 'a'.repeat(16), '2026-01-01'].join('|'),
    [commit, '0'.repeat(64), 'a'.repeat(16), '2026-01-01'].join('|')]) await assert.rejects(run({ resume }));
  assert.equal(seen.length, 0);
});

test('Una carga fallida o una versión incompleta nunca llegan al canal público', async () => {
  for (const mode of [{ failUpload: true }, { incomplete: true }]) {
    const { run, seen } = simulation(mode);
    await assert.rejects(run());
    assert.ok(seen.every(url => !url.includes('/releases?')));
  }
});

test('Si la rama avanza o GitHub no responde, la versión finalizada no llega a live', async () => {
  const verify = (sha, status = 200) => candidate => checkHead(candidate, 'simulated-github', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/AldemaroCruz/ixbalam-studio/git/ref/heads/main');
    assert.equal(options.headers.authorization, 'Bearer simulated-github');
    assert.equal(options.redirect, 'error');
    return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha } }, { status });
  });
  await verify(commit)(commit);
  for (const verifyHead of [verify('b'.repeat(40)), verify(commit, 403)]) {
    const { run, seen } = simulation({ cached: true });
    await assert.rejects(run({ verifyHead }), /main/);
    assert.ok(seen.at(-1).endsWith('?updateMask=status'));
    assert.ok(seen.every(url => !url.includes('/releases?')));
  }
});

test('Comprobación posterior sin credenciales, con rechazo de cabeceras faltantes y contenido anterior', async () => {
  const checked = new Set();
  const check = mode => smoke(site, input, async (url, options) => {
    assert.ok(!options.headers);
    assert.equal(options.redirect, 'error');
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://' + site + '.web.app');
    const key = pathname === '/' ? '/index.html' : pathname;
    checked.add(key);
    const headers = { ...input.config.headers[0].headers };
    serve({ method: 'HEAD', url: key }, {
      writeHead(status, values) { headers['content-type'] = values['Content-Type']; },
      end() {}
    });
    if (mode === 'missing') delete headers['x-content-type-options'];
    if (mode === 'mime' && key.endsWith('.js')) headers['content-type'] = 'text/html';
    if (mode === 'hsts') headers['strict-transport-security'] += '; preload';
    if (mode === 'web.app') headers['strict-transport-security'] = 'max-age=31556926; includeSubDomains; preload';
    if (mode === 'short') headers['strict-transport-security'] = 'max-age=3600; includeSubDomains; preload';
    if (mode === 'cache') headers['cache-control'] = 'private';
    return new Response(mode === 'old' ? 'obsoleto' : input.files.get(key), { headers });
  });
  assert.equal(await check('ok'), 'https://' + site + '.web.app');
  assert.deepEqual(checked, new Set(input.files.keys()));
  checked.clear();
  assert.equal(await check('web.app'), 'https://' + site + '.web.app');
  assert.deepEqual(checked, new Set(input.files.keys()));
  await assert.rejects(check('missing'));
  await assert.rejects(check('old'));
  await assert.rejects(check('mime'));
  await assert.rejects(check('hsts'));
  await assert.rejects(check('short'));
  await assert.rejects(check('cache'));
});
