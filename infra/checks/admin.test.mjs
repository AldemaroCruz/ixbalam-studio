import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminMismatch, adminResources } from './admin.mjs';
import { scenario } from './fixtures.mjs';
import { configuration, targetHash, terraform } from './plan.mjs';
import { lockfile } from './terraform.mjs';
import { exchange, seedStorage, checkPoolAccess } from './google.mjs';
import { repo } from './github.mjs';
import { inspectState, prepareRecovery } from './recover-pools.mjs';

const admin = '.github/workflows/admin.yml';
const actor = { id: 25622607 };
function auth(overrides = {}) {
  return { env: {
    GITHUB_ACTOR_ID: String(actor.id), GITHUB_ACTOR: 'AldemaroCruz', GITHUB_TRIGGERING_ACTOR: 'AldemaroCruz',
    GITHUB_WORKFLOW_REF: `${repo}/${admin}@refs/heads/main`, IXBALAM_SOLO_OWNER: String(actor.id),
    IXBALAM_ADMIN_ENABLED: 'true', IXBALAM_INFRA_ENABLED: '', ...overrides
  }, event: { sender: actor }, reviews: [] };
}
const seed = () => auth({ GITHUB_JOB: 'apply', IXBALAM_SEED_ENABLED: 'true' });

test('Admin · conciliación aislada con dos decisiones, reserva única y sin terraform apply', async () => {
  const inputs = { repair: 'pools-49444082195' };
  const opts = { ...auth(), inputs };
  const s = setup();
  await s.invoke('plan', opts);
  await assert.rejects(s.invoke('apply', auth()));
  assert(!s.objects.has('used'));
  await s.invoke('apply', opts);
  assert(s.trace.indexOf('recover') > s.trace.indexOf('create:used'));
  assert(!s.trace.includes('plan') && !s.trace.includes('apply'));
  await assert.rejects(s.invoke('apply', opts));
  await assert.rejects(setup(true).invoke('plan', opts));
  await assert.rejects(setup().invoke('seed', { ...seed(), inputs }));
  await assert.rejects(setup().invoke('plan', { ...auth(), inputs: { repair: 'otro' } }));
  const normal = setup();
  await normal.invoke('plan', auth());
  await assert.rejects(normal.invoke('apply', opts));
  assert(!normal.objects.has('used'));
});

test('Admin · solo dos marcas del estado, sin dirección arbitraria ni otra generación', async () => {
  const cfg = config(setup().data);
  const instances = ['plan', 'apply'].map(index_key => ({
    index_key, status: 'tainted', attributes: {
      ...adminResources(cfg).get(`google_iam_workload_identity_pool.infra["${index_key}"]`),
      id: 'projects/111/locations/global/workloadIdentityPools/ixbalam-infra-' + index_key
    }
  }));
  const state = { version: 4, terraform_version: terraform, serial: 1, lineage: 'm', resources: [{
    mode: 'managed', name: 'infra', type: 'google_iam_workload_identity_pool',
    provider: 'provider["registry.terraform.io/hashicorp/google"]', instances
  }] };
  inspectState(state, cfg, 0);
  for (const edit of [
    i => { i[0].index_key = 'release'; }, i => { i[0].attributes.disabled = true; },
    i => { i[0].attributes.id += 'x'; }, i => { i[0].deposed = '1'; }, i => { i.pop(); },
    i => { delete i[0].status; }
  ]) {
    const copy = structuredClone(state);
    edit(copy.resources[0].instances);
    assert.throws(() => inspectState(copy, cfg, 0));
  }
  delete instances[1].status;
  inspectState(state, cfg, 1);
  delete instances[0].status;
  inspectState(state, cfg, 2);
  let metadata = false;
  await assert.rejects(prepareRecovery('mock', cfg, async url => {
    if (url.endsWith('?fields=generation')) {
      metadata = true;
      return Response.json({ generation: '100' });
    }
    return Response.json(/infra-(plan|apply)$/.test(url) ?
      { name: url.split('/v1/')[1], state: 'ACTIVE' } : {});
  }));
  assert(metadata);
});
function config(data) {
  return configuration({ operation: 'plan', root: 'admin' }, JSON.stringify(data), lockfile('admin'), targetHash(data));
}

function setup(web = false) {
  const s = scenario('admin');
  if (web) Object.assign(s.data, { project_id: 'ixbalam-studio-example', project_number: '222' });
  for (const op of ['plan', 'apply']) {
    const path = '/environments/admin-' + op;
    s.gh[path] = { ...s.gh['/environments/infra-' + op], name: 'admin-' + op, protection_rules: [] };
    s.gh[path + '/deployment-branch-policies'] = s.gh['/environments/infra-' + op + '/deployment-branch-policies'];
  }
  s.gh['/actions/workflows/admin.yml'] = { id: 20, path: admin, state: 'active' };
  Object.assign(s.gh['/actions/runs/20'], {
    path: admin, name: 'Ixbalam Admin', actor, triggering_actor: actor
  });
  for (const job of s.gh['/actions/runs/20/attempts/1/jobs'].jobs) job.workflow_name = 'Ixbalam Admin';
  s.adminPlan = () => {
    const cfg = config(s.data);
    const changes = Array.from(adminResources(cfg), ([address, after]) => {
      const module = address.match(/^module\.[^.]+\./)?.[0] ?? '';
      const type = address.slice(module.length).split('.')[0];
      if (type === 'google_project_iam_custom_role') after.stage = 'GA';
      if (address === 'google_storage_bucket.plans') {
        after.soft_delete_policy = [{ retention_duration_seconds: 0 }];
        after.lifecycle_rule = [{ action: [{ type: 'Delete' }], condition: [{ age: 1 }] }];
      }
      const create = !web || module === 'module.hosting_access[0].';
      return {
        address, type, module_address: module.slice(0, -1), mode: 'managed',
        provider_name: 'registry.terraform.io/hashicorp/google',
        change: { actions: [create ? 'create' : 'no-op'], before: create ? null : structuredClone(after),
          after, after_unknown: { id: true } }
      };
    });
    const plan = {
      format_version: '1.2', terraform_version: terraform, complete: true, errored: false, applyable: true,
      variables: Object.fromEntries(Object.entries(cfg.vars).map(([key, value]) => [key, { value }])),
      resource_changes: changes
    };
    s.edit?.(plan);
    return plan;
  };
  return s;
}

test('Admin · solo dispatch, permisos por job y entornos separados', () => {
  const yaml = readFileSync(admin, 'utf8');
  assert.match(yaml, /\non:\n  workflow_dispatch:\n/);
  assert.match(yaml, /options: \[admin\]/);
  assert.doesNotMatch(yaml, /production|pull_request|^\s+push:|continue-on-error|upload-artifact|actions\/cache/m);
  const [pre, plan, apply] = yaml.split(/\n  (?:plan|apply):\n/);
  assert.doesNotMatch(pre, /id-token|environment:|secrets\./);
  for (const [op, job] of [['plan', plan], ['apply', apply]]) {
    assert(job.includes('environment: admin-' + op) && job.includes('id-token: write'));
    assert(job.includes("needs.preflight.result == 'success'") && job.includes('secrets.IXBALAM_ADMIN_CONFIG'));
  }
  for (const job of [pre, plan, apply]) {
    assert(job.includes('persist-credentials: false'));
    for (const line of job.split('\n').filter(l => l.includes('uses:'))) assert.match(line, /@[a-f0-9]{40} /);
  }
});

test('Admin · preflight sin OIDC, almacenamiento explícito sin Terraform, dos solicitudes para el plan', async () => {
  const s = setup();
  await s.invoke('plan', auth({ GITHUB_JOB: 'preflight' }));
  assert(!s.trace.includes('exchange'));
  await s.invoke('seed', seed());
  assert(s.trace.includes('seed') && !s.trace.includes('install') && !s.trace.includes('plan'));
  const result = await s.invoke('plan', auth());
  const ref = JSON.parse(result.split('IXBALAM_PLAN_REF=')[1]);
  assert.equal(ref.root, 'admin');
  assert.equal(ref.actions.length, 36);
  assert(!result.includes(s.data.admin_id) && !result.includes(s.data.billing_account));
  assert(ref.actions.includes('create google_service_account_iam_member.federated["apply"]'));
  s.trace.length = 0;
  await s.invoke('apply', auth());
  assert(!s.trace.includes('plan') && s.trace.indexOf('apply') > s.trace.indexOf('create:used'));
  await assert.rejects(s.invoke('apply', auth()));
  assert.equal(s.trace.filter(x => x === 'apply').length, 1);
});

test('Admin · WIF usa el número verificado y bloquea una sustitución de destino', async () => {
  for (const type of ['google_iam_workload_identity_pool', 'google_iam_workload_identity_pool_provider']) {
    const s = setup();
    const row = s.adminPlan().resource_changes.find(r => r.type === type);
    assert.equal(row.change.after.project, s.data.admin_number);
    s.edit = plan => { plan.resource_changes.find(r => r.type === type).change.after.project = s.data.admin_id; };
    await assert.rejects(s.invoke('plan', auth()));
    assert(!s.objects.size);
  }
});

test('Admin · sin permisos de federación no reserva el plan ni aplica', async () => {
  const s = setup();
  await s.invoke('plan', auth());
  assert(!s.trace.includes('permissions'));
  s.onPermissions = () => { throw new Error('denegado'); };
  await assert.rejects(s.invoke('apply', auth()), /denegado/);
  assert(!s.objects.has('used') && !s.trace.includes('apply'));
});

test('Admin · la espera de IAM solo repite consultas y tiene límite', async () => {
  const cfg = config(setup().data);
  const actions = [...adminResources(cfg).keys()].map(k => 'create ' + k);
  const expected = ['iam.workloadIdentityPools.create', 'iam.workloadIdentityPools.get',
    'iam.workloadIdentityPoolProviders.create', 'iam.workloadIdentityPoolProviders.get'];
  let reads = 0;
  const read = async (url, o) => {
    assert.equal(url, 'https://cloudresourcemanager.googleapis.com/v3/projects/111:testIamPermissions');
    assert.equal(o.method, 'POST');
    assert.deepEqual(JSON.parse(o.body), { permissions: expected });
    return Response.json({ permissions: ++reads === 2 ? expected : expected.slice(1) });
  };
  const wait = async delay => assert.equal(delay, 15000);
  await checkPoolAccess('mock', cfg, [], read, wait);
  assert.equal(reads, 0);
  await checkPoolAccess('mock', cfg, actions, read, wait);
  assert.equal(reads, 2);
  await assert.rejects(checkPoolAccess('mock', cfg, actions, read, wait), /Faltan permisos/);
  assert.equal(reads, 9);
});

test('Admin · tras bootstrap solo se permite el acceso exacto al segundo estado', async () => {
  const s = setup(true);
  const text = await s.invoke('plan', auth());
  const ref = JSON.parse(text.split('IXBALAM_PLAN_REF=')[1]);
  assert.equal(ref.actions.length, 12);
  assert(ref.actions.every(a => a.startsWith('create module.hosting_access[0].')));
  s.edit = p => { p.resource_changes[0].change.actions = ['create']; p.resource_changes[0].change.before = null; };
  await assert.rejects(s.invoke('apply', auth()));
  assert(!s.objects.has('used'));
});

test('Admin · rechaza workflows cruzados, fases simultáneas, otro propietario y bypass antes de OIDC', async () => {
  for (const override of [
    { IXBALAM_SOLO_OWNER: '' }, { GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/infra.yml@refs/heads/main` },
    { GITHUB_ACTOR_ID: '1' }, { IXBALAM_INFRA_ENABLED: 'true' }, { IXBALAM_ACTIVATION_ENABLED: 'true' },
    { IXBALAM_SEED_ENABLED: 'true' }, { IXBALAM_ADMIN_ENABLED: '' }, { GITHUB_RUN_ATTEMPT: '2' }
  ]) {
    const s = setup();
    await assert.rejects(s.invoke('plan', auth(override)));
    assert(!s.trace.includes('exchange'));
  }
  const s = setup();
  s.gh['/environments/admin-plan'].can_admins_bypass = true;
  await assert.rejects(s.invoke('plan', auth()));
  await assert.rejects(s.invoke('seed', auth({ GITHUB_JOB: 'apply' })));
  await assert.rejects(s.invoke('seed', { ...seed(), inputs: { plan_run: '20' } }));
  assert(!s.trace.includes('exchange'));
});

test('Admin · el plan debe proceder del workflow administrativo y del propietario', async () => {
  const s = setup();
  await s.invoke('plan', auth());
  s.gh['/actions/runs/20'].path = '.github/workflows/infra.yml';
  await assert.rejects(s.invoke('apply', auth()));
  assert(!s.objects.has('used'));
});

for (const [reason, mutate] of [
  ['reemplazo', map => { map.get('google_storage_bucket.state').actions = ['delete', 'create']; }],
  ['cambio en sitio', map => { map.get('google_storage_bucket.state').actions = ['update']; }],
  ['rol amplio', map => { map.get('google_service_account_iam_member.federated["plan"]').after.role = 'roles/owner'; }],
  ['permisos extra', map => { map.get('google_project_iam_custom_role.plans["read"]').after.permissions.push('storage.objects.delete'); }],
  ['confianza relajada', map => { map.get('google_iam_workload_identity_pool_provider.github["plan"]').after.attribute_condition = 'true'; }],
  ['destino ajeno', map => { map.get('google_storage_bucket.state').after.project = 'otro'; }],
  ['otro emisor', map => { map.get('google_iam_workload_identity_pool_provider.github["apply"]').after.oidc[0].issuer_uri = 'https://example.invalid'; }],
  ['IAM desconocido', map => { map.get('google_storage_bucket_iam_member.objects["consume"]').after_unknown.role = true; }],
  ['principal de Hosting', map => { map.get('module.bootstrap_access.google_storage_bucket_iam_member.state["plan_state"]').after.member = 'publicador'; }],
  ['retención indefinida', map => { map.get('google_storage_bucket.plans').after.lifecycle_rule = []; }],
  ['privilegios sin prefijo', map => { map.get('google_storage_bucket_iam_member.objects["apply_read"]').after.condition = []; }]
]) {
  test('Admin · bloquea ' + reason + ' antes de reservar el plan', async () => {
    const s = setup();
    await s.invoke('plan', auth());
    s.edit = p => mutate(new Map(p.resource_changes.map(r => [r.address, r.change])));
    await assert.rejects(s.invoke('apply', auth()));
    assert(!s.objects.has('used') && !s.trace.includes('apply'));
  });
}

test('Admin · STS directo sin suplantar ninguna cuenta', async () => {
  const cfg = config(setup().data);
  const calls = [];
  await exchange({ ACTIONS_ID_TOKEN_REQUEST_URL: 'https://test.actions.githubusercontent.com/oidc',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock' }, cfg, async input => {
    const url = new URL(input);
    calls.push(url.hostname);
    if (calls.length === 1) {
      assert.equal(url.searchParams.get('audience'), 'https://iam.googleapis.com/' + cfg.provider);
      return Response.json({ value: 'mock' });
    }
    return Response.json({ access_token: 'mock', token_type: 'Bearer', expires_in: 300 });
  });
  assert.deepEqual(calls, ['test.actions.githubusercontent.com', 'sts.googleapis.com']);
});

test('Admin · seed verifica dueño, facturación y ausencia antes de las dos altas. No reintenta colisiones', async () => {
  const cfg = config(setup().data);
  const buckets = new Map();
  let billing = false, conflict = true, checks = 0;
  async function cloud(input, opts) {
    const url = new URL(input);
    if (url.hostname === 'cloudresourcemanager.googleapis.com') return Response.json({
      name: 'projects/111', projectId: cfg.admin_id, state: 'ACTIVE'
    });
    if (url.hostname === 'cloudbilling.googleapis.com') return Response.json({
      projectId: cfg.admin_id, billingEnabled: billing, billingAccountName: 'billingAccounts/' + cfg.billing_account
    });
    if (opts.method === 'POST') {
      assert.equal(url.searchParams.get('project'), cfg.admin_id);
      const bucket = JSON.parse(opts.body);
      assert.equal(bucket.location, 'US-CENTRAL1');
      assert.equal(bucket.iamConfiguration.publicAccessPrevention, 'enforced');
      assert(bucket.iamConfiguration.uniformBucketLevelAccess.enabled);
      buckets.set(bucket.name, { ...bucket, projectNumber: '111' });
      return Response.json({});
    }
    const name = url.pathname.split('/').at(-1);
    if (conflict && name === cfg.plans_bucket) return new Response('', { status: 403 });
    return buckets.has(name) ? Response.json(buckets.get(name)) : new Response('', { status: 404 });
  }
  const create = () => seedStorage('mock', cfg, async () => { checks++; }, cloud);
  await assert.rejects(create());
  billing = true;
  await assert.rejects(create());
  assert.equal(buckets.size, 0);
  conflict = false;
  await create();
  assert.equal(checks, 2);
  assert.equal(buckets.size, 2);
  assert(buckets.get(cfg.backend.bucket).versioning.enabled);
  assert.equal(buckets.get(cfg.plans_bucket).lifecycle.rule[0].condition.age, 1);
  await assert.rejects(create());
  assert.equal(checks, 2);
});

test('Admin · GitHub devuelve el nombre sin evaluar solo en apply omitido sin pasos', async () => {
  const template = "${{ (((inputs.operation == 'seed') && 'Seed') || 'Apply') }} admin";
  const s = setup();
  await s.invoke('plan', auth());
  const skipped = s.gh['/actions/runs/20/attempts/1/jobs'].jobs[2];
  skipped.name = 'Apply ${{ inputs.root }}';
  await assert.rejects(s.invoke('apply', auth()));
  skipped.name = template;
  skipped.steps = [{ conclusion: 'success' }];
  await assert.rejects(s.invoke('apply', auth()));
  assert(!s.objects.has('used'));
  skipped.steps = [];
  await s.invoke('apply', auth());
  assert(s.objects.has('used'));
});

test('Admin · los diagnósticos no copian datos ni direcciones del plan', () => {
  const s = setup();
  const plan = s.adminPlan();
  const cfg = config(s.data);
  assert.equal(adminMismatch(plan, cfg), '');
  plan.resource_changes[0].change.after.project = s.data.billing_account;
  plan.resource_changes[1].address = s.data.admin_id;
  const summary = adminMismatch(plan, cfg);
  assert(summary.includes('google_project_service.project distinto'));
  assert(summary.includes('fuera de contrato'));
  assert(!summary.includes(s.data.billing_account) && !summary.includes(s.data.admin_id));
});

test('Admin · discovery_uri ausente, nulo o vacío mantiene el emisor y la audiencia exactos', async () => {
  for (const value of [null, '']) {
    const s = setup();
    s.edit = plan => {
      for (const r of plan.resource_changes.filter(r => r.type === 'google_iam_workload_identity_pool_provider')) {
        Object.assign(r.change.after.oidc[0], { discovery_uri: value, jwks_json: null });
      }
    };
    await s.invoke('plan', auth());
    await s.invoke('apply', auth());
  }
});

test('Admin · impide sustituir discovery_uri, claves o audiencia en el plan real', async () => {
  for (const field of ['discovery_uri', 'jwks_json', 'allowed_audiences']) {
    const s = setup();
    s.edit = plan => {
      const provider = plan.resource_changes.find(r => r.type === 'google_iam_workload_identity_pool_provider');
      provider.change.after.oidc[0][field] = field === 'allowed_audiences' ? [] : 'https://example.invalid';
    };
    await assert.rejects(s.invoke('plan', auth()));
    assert.equal(s.objects.size, 0);
  }
});

function readback(p) {
  const row = p.resource_changes.find(r => r.address === 'google_storage_bucket_iam_member.objects["apply_read"]');
  const after = { ...row.change.after, etag: 'v2', bucket: 'b/' + row.change.after.bucket };
  const before = { ...row.change.after, etag: 'v1' };
  row.change = { actions: ['no-op'], before: structuredClone(after), after };
  p.resource_drift = [{ ...row, change: { actions: ['update'], before, after: structuredClone(after) } }];
  return row;
}

test('Admin · b/nombre y etag de la misma política solo con no-op del mismo miembro', async () => {
  const s = setup();
  s.edit = readback;
  const ref = JSON.parse((await s.invoke('plan', auth())).split('IXBALAM_PLAN_REF=')[1]);
  assert.equal(ref.actions.length, 35);
  await s.invoke('apply', auth());
  assert(s.objects.has('used'));
});

test('Admin · rechaza cambios de recursos, permisos, importación y actualización tras la lectura', async () => {
  for (const edit of [
    d => { d.before.member = 'ajeno'; }, d => { d.before.role = 'roles/owner'; },
    d => { d.before.id = 'otra identidad'; }, d => { d.after.bucket += '-otro'; },
    d => { d.before.condition = []; }, d => { d.importing = {}; },
    (d, row) => { row.change.actions = ['update']; }, (d, row, p) => { p.resource_drift.push(p.resource_drift[0]); }
  ]) {
    const s = setup();
    s.edit = p => { const row = readback(p); edit(p.resource_drift[0].change, row, p); };
    await assert.rejects(s.invoke('plan', auth()));
    assert.equal(s.objects.size, 0);
  }
});

function bucketRefresh(plan) {
  const row = plan.resource_changes.find(r => r.address === 'google_storage_bucket.plans');
  const automatic = { 'goog-terraform-provisioned': 'true' };
  const before = { ...row.change.after, updated: '2026-01-01T12:00:00Z', labels: null, effective_labels: automatic };
  const after = { ...before, updated: '2026-01-01T12:00:25Z', labels: {} };
  row.change = { actions: ['no-op'], before: structuredClone(after), after };
  plan.resource_drift = [{ ...row, change: { actions: ['update'], before, after: structuredClone(after) } }];
  return row;
}

function poolRefresh(plan) {
  const row = plan.resource_changes.find(r => r.type === 'google_iam_workload_identity_pool');
  const pool = row.change.after;
  const id = `projects/${pool.project}/locations/global/workloadIdentityPools/${pool.workload_identity_pool_id}`;
  const before = { ...pool, id, name: null, state: null };
  const after = { ...before, name: id, state: 'ACTIVE', display_name: '', description: '', mode: 'FEDERATION_ONLY' };
  row.change = { actions: ['no-op'], before: structuredClone(after), after };
  plan.resource_drift = [{ ...row, change: { actions: ['update'], before, after: structuredClone(after) } }];
  return row;
}

test('Admin · completa metadatos vacíos solo al releer el mismo pool activo sin cambios', async () => {
  const s = setup();
  s.edit = poolRefresh;
  await s.invoke('plan', auth());
  await s.invoke('apply', auth());
  assert(s.objects.has('used'));
});

test('Admin · bloquea sustitución, taint, inactividad y configuración adicional de un pool', async () => {
  for (const edit of [
    d => { d.before.id += 'x'; }, d => { d.before.disabled = true; }, d => { d.before.mode = 'TRUST_DOMAIN'; },
    d => { d.before.display_name = 'externo'; }, d => { d.before.state = 'DELETED'; },
    d => { d.before.attestation_rules = [{}]; }, d => { d.before.project = '222'; },
    (_, row) => { row.action_reason = 'replace_because_tainted'; row.change.actions = ['delete', 'create']; }
  ]) {
    const s = setup();
    s.edit = plan => { const row = poolRefresh(plan); edit(plan.resource_drift[0].change, row); };
    await assert.rejects(s.invoke('plan', auth()));
    assert.equal(s.objects.size, 0);
  }
});

test('Admin · releer fecha de cambios IAM y etiqueta automática no permite escrituras', async () => {
  const s = setup();
  s.edit = bucketRefresh;
  const ref = JSON.parse((await s.invoke('plan', auth())).split('IXBALAM_PLAN_REF=')[1]);
  assert.equal(ref.actions.length, 35);
  assert(!ref.actions.includes('create google_storage_bucket.plans'));
  await s.invoke('apply', auth());
});

test('Admin · retención, etiquetas externas, permisos y actividad real permanecen bloqueados', async () => {
  for (const edit of [
    d => { d.before.labels = { externa: 'true' }; }, d => { d.before.effective_labels = {}; },
    d => { d.before.updated = '2027-01-01T00:00:00Z'; }, d => { d.before.public_access_prevention = 'inherited'; },
    d => { d.before.soft_delete_policy = []; }, (d, row) => { row.change.actions = ['update']; }
  ]) {
    const s = setup();
    s.edit = p => { const row = bucketRefresh(p); edit(p.resource_drift[0].change, row); };
    await assert.rejects(s.invoke('plan', auth()));
    assert.equal(s.objects.size, 0);
  }
});
