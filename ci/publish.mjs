import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { bundle, siteId } from './site.mjs';
import { checkHead } from './check-head.mjs';

const base = 'https://firebasehosting.googleapis.com/v1beta1/';
const uploadOrigin = 'https://upload-firebasehosting.googleapis.com';

// Evita el uso accidental fuera del job. La autorización real la imponen WIF e IAM.
export function checkReleaseJob(env) {
  assert.ok(env.GITHUB_ACTIONS === 'true' && env.GITHUB_JOB === 'deploy' &&
    env.GITHUB_ACTOR_ID === '25622607' && env.GITHUB_TRIGGERING_ACTOR === 'AldemaroCruz' &&
    env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_REPOSITORY_ID === '1496864160' && env.GITHUB_REPOSITORY_OWNER_ID === '25622607' &&
    env.GITHUB_WORKFLOW_REF === 'AldemaroCruz/ixbalam-studio/.github/workflows/ixbalam.yml@refs/heads/main',
  'La publicación requiere el job deploy de GitHub Actions en main');
}

// Las pruebas siempre inyectan un transporte simulado.
export async function publish({ site, token, commit, expected, input, verifyHead, transport, resume }) {
  if (!transport) {
    checkReleaseJob(process.env);
    transport = fetch;
  }
  const parent = 'sites/' + siteId(site);
  assert.ok(token && !/\s/.test(token), 'Falta el token de Hosting');
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.equal(typeof verifyHead, 'function', 'Falta la comprobación de main');
  assert.ok(expected && input.fingerprint === expected, 'El contenido difiere del commit validado');

  async function request(url, body, method = 'POST', binary = false) {
    const response = await transport(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: { authorization: 'Bearer ' + token, 'content-type': binary ? 'application/octet-stream' : 'application/json' },
      body: binary ? body : JSON.stringify(body)
    });
    if (!response.ok) {
      // Solo códigos conocidos. Los cuerpos pueden contener datos privados.
      const error = (await response.json().catch(() => ({})))?.error;
      const details = JSON.stringify(error ?? {});
      const codes = ['PERMISSION_DENIED', 'IAM_PERMISSION_DENIED', 'SERVICE_DISABLED',
        'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'USER_PROJECT_DENIED', 'RESOURCE_EXHAUSTED',
        'INVALID_ARGUMENT', 'FAILED_PRECONDITION', 'NOT_FOUND', 'ALREADY_EXISTS',
        'firebasehosting.sites.get', 'firebasehosting.sites.update', 'firebase.projects.get',
        'serviceusage.services.use', 'resourcemanager.projects.get'].filter(code => details.includes(code));
      throw new Error('Firebase Hosting devolvió HTTP ' + response.status + ' en ' +
        method + ' ' + new URL(url).pathname + ' ' + codes.join(', '));
    }
    if (binary) { await response.arrayBuffer(); return; }
    return response.json();
  }

  const files = Object.create(null);
  const parts = new Map();
  for (const [path, content] of input.files) {
    const compressed = gzipSync(content, { level: 9 });
    const hash = createHash('sha256').update(compressed).digest('hex');
    files[path] = hash;
    parts.set(hash, compressed);
  }
  assert.ok(input.files.size > 0 && input.files.size <= 1000);
  // Una creación puede persistir en Firebase aunque se pierda su respuesta.
  // Reabrir solo un borrador vacío verificado para este sitio, contenido y SHA.
  let version;
  if (resume) {
    const parts = resume.split('|');
    const [sha, fingerprint, id, created] = parts;
    assert(parts.length === 4 && sha === commit && fingerprint === expected);
    assert(/^[a-f0-9]{16}$/.test(id) && Number.isFinite(Date.parse(created)));
    const name = parent + '/versions/' + id;
    version = await request(base + name, undefined, 'GET');
    assert(version.name === name && version.status === 'CREATED' && version.createTime === created);
    assert(version.createUser?.email === 'ixbalam-hosting@' + site + '.iam.gserviceaccount.com');
    assert(isDeepStrictEqual(version.config, JSON.parse(JSON.stringify(input.config))));
    const initial = await request(base + name + '/files?pageSize=100', undefined, 'GET');
    assert(!initial.nextPageToken && (initial.files === undefined ||
      (Array.isArray(initial.files) && initial.files.length === 0)));
  } else {
    version = await request(base + parent + '/versions', { config: input.config });
  }
  assert.equal(version.status, 'CREATED');
  assert.ok(version.name.startsWith(parent + '/versions/') && /^sites\/[a-z0-9-]+\/versions\/[\w-]+$/.test(version.name));
  const batch = await request(base + version.name + ':populateFiles', { files });
  const required = batch.uploadRequiredHashes ?? [];
  assert.ok(Array.isArray(required));
  if (required.length) {
    const target = new URL(batch.uploadUrl);
    assert.equal(target.origin, uploadOrigin, 'Destino de carga inesperado');
    assert.equal(target.pathname, '/upload/' + version.name + '/files');
    assert.ok(!target.username && !target.password && !target.search && !target.hash);
    for (const hash of required) {
      assert.ok(parts.has(hash), 'Se solicitó un archivo no validado');
      await request(target.href + '/' + hash, parts.get(hash), 'POST', true);
    }
  }

  const done = await request(base + version.name + '?updateMask=status', { status: 'FINALIZED' }, 'PATCH');
  assert.equal(done.name, version.name);
  assert.equal(done.status, 'FINALIZED');
  if (resume) {
    const list = await request(base + version.name + '/files?pageSize=100', undefined, 'GET');
    assert(!list.nextPageToken && list.files?.length === input.files.size);
    assert.deepEqual(Object.fromEntries(list.files.map(f => [f.path, f.hash])), { ...files });
    assert(isDeepStrictEqual(done.config, JSON.parse(JSON.stringify(input.config))));
  }
  // Si hubo otro push durante la carga, la versión queda finalizada, fuera de live.
  await verifyHead(commit);
  const release = await request(base + parent + '/releases?versionName=' + encodeURIComponent(version.name),
    { message: 'Ixbalam Studio · ' + commit });
  assert.equal(release.version?.name, version.name);
  return version.name;
}

if (import.meta.main) {
  const result = await publish({
    site: process.env.SITE_ID, token: process.env.HOSTING_TOKEN, commit: process.env.GITHUB_SHA,
    expected: process.env.EXPECTED, input: bundle(), resume: process.env.RESUME_DRAFT,
    verifyHead: commit => checkHead(commit, process.env.GH_TOKEN)
  });
  console.log('Versión publicada', result);
}
