import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scenario, sha } from './fixtures.mjs';
import { lifetime, hash } from './plan.mjs';

async function deny(s, forbidden, operation = 'plan', options) {
  s.trace.length = 0;
  await assert.rejects(s.invoke(operation, options));
  assert(!s.trace.includes(forbidden), `No debía llegar a ${forbidden}`);
}

test('Infra · único disparador manual, dos entornos literales y sin OIDC en preflight', () => {
  const yaml = readFileSync('.github/workflows/infra.yml', 'utf8');
  assert.match(yaml, /\non:\n  workflow_dispatch:\n/);
  assert.doesNotMatch(yaml, /pull_request|^\s+push:|continue-on-error|actions\/(?:cache|upload-artifact)|Security Gate/m);
  assert.match(yaml, /permissions: \{\}/);
  assert.match(yaml, /cancel-in-progress: false/);
  assert.match(yaml, /vars\.IXBALAM_INFRA_ENABLED/);
  const [pre, plan, apply] = yaml.split(/\n  (?:plan|apply):\n/);
  assert.doesNotMatch(pre, /id-token|environment:|secrets\[/);
  assert(pre.indexOf('== true') < pre.indexOf('actions/checkout@'));
  for (const [job, op] of [[plan, 'plan'], [apply, 'apply']]) {
    assert(job.includes("needs.preflight.result == 'success'"));
    assert(job.includes('environment: infra-' + op));
    assert(job.includes('id-token: write'));
  }
  for (const job of [pre, plan, apply]) {
    assert.match(job, /ref: \$\{\{ github.sha \}\}/);
    assert.match(job, /persist-credentials: false/);
    assert.match(job, /run: node infra\/checks\/operate.mjs/);
    for (const line of job.split('\n').filter(l => l.includes('uses:'))) assert.match(line, /@[a-f0-9]{40} /);
  }
});

test('Infra · preflight válido verifica el entorno y termina sin instalar ni autenticar', async () => {
  const s = scenario();
  await s.invoke('plan', { env: { GITHUB_JOB: 'preflight', IXBALAM_CONFIG: undefined } });
  assert(s.trace.includes('/environments/infra-plan/deployment-branch-policies'));
  assert(!s.trace.includes('exchange') && !s.trace.includes('install'));
});

for (const root of ['bootstrap', 'hosting']) {
  test(`Infra · ${root} permite dos solicitudes independientes y solo el binario aprobado`, async () => {
    const s = scenario(root);
    const text = await s.invoke();
    assert(text.includes(sha) && text.includes(root) && text.includes(hash(s.bytes)) && text.includes('Generación 100'));
    assert(!text.includes(s.data.project_id) && !text.includes(s.data.plans_bucket));
    assert.deepEqual([...s.objects.keys()], ['plan.bin', 'receipt.json']);
    assert(!s.trace.includes('apply'));
    s.trace.length = 0;
    await s.invoke('apply');
    assert(!s.trace.includes('plan'));
    assert(s.trace.indexOf('create:used') < s.trace.indexOf('apply'));
    assert.equal(s.trace.at(-1), 'dispose');
    assert.equal(s.trace.filter(x => x === 'apply').length, 1);
  });
}

test('Infra · configuración desactivada, contexto incorrecto o reintento bloquean antes de la API', async () => {
  for (const env of [
    { IXBALAM_INFRA_ENABLED: undefined }, { IXBALAM_INFRA_ENABLED: 'True' }, { IXBALAM_INFRA_ENABLED: 'false' },
    { GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REF_TYPE: 'tag' }, { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REF: 'refs/heads/other' }, { GITHUB_WORKFLOW_SHA: '0'.repeat(40) }, { GITHUB_SHA: '' },
    { GITHUB_REPOSITORY_OWNER_ID: '1' }, { GITHUB_REPOSITORY_ID: '2' }, { GITHUB_REPOSITORY: 'otro/repo' },
    { RUNNER_ENVIRONMENT: 'self-hosted' }, { GITHUB_WORKFLOW_REF: 'otro' }, { GITHUB_JOB: 'apply' }
  ]) {
    const s = scenario();
    await deny(s, 'exchange', 'plan', { env });
    assert.equal(s.trace.length, 0);
  }
  const s = scenario();
  s.checkout = 'a'.repeat(40);
  await deny(s, 'exchange');
  assert.equal(s.trace.length, 0);
});

test('Infra · inputs cerrados y tipados sin rutas, argumentos ni referencias parciales', async () => {
  for (const inputs of [
    { operation: 'destroy' }, { root: '../bootstrap' }, { sha: sha.slice(0, 8) },
    { sha: 123 }, { path: 'otro' }, { backend: {} }, { plan_run: '1' }, { args: '-destroy' }
  ]) await deny(scenario(), '', 'plan', { inputs });
  for (const inputs of [
    { plan_run: '30' }, { plan_run: '-1' }, { plan_run: '1e3' }, { plan_attempt: '2' },
    { generation: '0' }, { generation: '1'.repeat(30) }, { sha256: '0'.repeat(65) }, { sha256: '' }
  ]) await deny(scenario(), '', 'apply', { inputs });
});

test('Infra · una respuesta 403 o 404 de GitHub detiene la operación antes de OIDC', async () => {
  for (const status of [403, 404]) {
    for (const path of ['/environments/infra-plan', '/actions/runs/10', '/check-runs/12', '/rules/branches/main']) {
      const s = scenario();
      s.status = status;
      s.deny = path;
      await deny(s, 'exchange');
    }
  }
});

const runs = '/actions/workflows/ixbalam.yml/runs';
const jobs = '/actions/runs/10/attempts/2/jobs';
const check = '/check-runs/12';
const policies = '/environments/infra-plan/deployment-branch-policies';
const rules = '/rules/branches/main';
test('Infra · el último push o intento fallido prevalece sobre el anterior verde', async () => {
  const s = scenario();
  const collection = s.gh[runs];
  collection.workflow_runs.push({ ...collection.workflow_runs[0], id: 9, run_number: 9 });
  collection.total_count++;
  collection.workflow_runs.reverse();
  s.gh['/actions/runs/10'].conclusion = 'failure';
  await deny(s, 'exchange');
  assert(s.trace.includes('/actions/runs/10'));
  const attempt = scenario();
  attempt.gh[jobs].jobs[1].conclusion = 'failure';
  attempt.gh['/actions/runs/10/attempts/1/jobs'] = { jobs: [], total_count: 0 };
  await deny(attempt, 'exchange');
  assert(attempt.trace.includes(jobs) && !attempt.trace.includes('/actions/runs/10/attempts/1/jobs'));
});

test('Infra · evidencia parcial, gate homónimo, otra suite o reglas debilitadas bloquean OIDC', async () => {
  for (const alter of [
    g => { g[''].fork = true; }, g => { g[''].default_branch = 'otro'; },
    g => { g[runs].total_count++; }, g => { g[jobs].jobs.pop(); },
    g => { g[jobs].jobs[0].run_attempt = 1; }, g => { g[jobs].jobs[1].name = 'Security Gate'; },
    g => { g[jobs].jobs[0].conclusion = 'skipped'; }, g => { g[jobs].jobs[1].conclusion = 'cancelled'; },
    g => { g[check].id++; }, g => { g[check].check_suite.id++; },
    g => { g[check].app.id = 42; }, g => { g[check].head_sha = ''; }, g => { g[check].details_url = ''; },
    g => { g[rules][1].parameters.strict_required_status_checks_policy = false; },
    g => { g[rules][1].parameters.required_status_checks[0].integration_id = 0; },
    g => { g['/branches/main'].protected = false; }, g => { g['/branches/main'].commit.sha = 'otro'; }
  ]) {
    const s = scenario();
    alter(s.gh);
    await deny(s, 'exchange');
  }
});

test('Infra · sin protección, con comodines, tags o más de una política no se obtiene identidad', async () => {
  for (const alter of [
    g => { g['/environments/infra-plan'].deployment_branch_policy = null; },
    g => { g[policies].branch_policies[0].type = 'tag'; }, g => { g[policies].branch_policies[0].name = '*'; },
    g => { g[policies].branch_policies.push({ id: 90, type: 'branch', name: 'dev' }); g[policies].total_count++; }
  ]) {
    const s = scenario();
    alter(s.gh);
    await deny(s, 'exchange');
  }
});

test('Infra · configuración ausente o destino ambiguo no llegan a intercambio de identidad', async () => {
  await deny(scenario(), 'exchange', 'plan', { env: { IXBALAM_TARGET_SHA256: '0'.repeat(64) } });
  await deny(scenario(), '', 'plan', { env: { IXBALAM_TARGET_SHA256: undefined, GITHUB_JOB: 'preflight' } });
  for (const value of [undefined, '{}', '[]', 'null', 'otro']) {
    await deny(scenario(), 'exchange', 'plan', { env: { IXBALAM_CONFIG: value } });
  }
  for (const data of [{ project_id: 'example-admin' }, { plans_bucket: 'example-admin-state' },
    { admin_number: '222' }, { project_number: '' }, { plans_bucket: 'bucket/ruta' }, { enable_deploy: true }]) {
    const s = scenario();
    Object.assign(s.data, data);
    await deny(s, 'exchange');
  }
});

test('Infra · credenciales solo después de revalidar y sin plan si cambia main tras init', async () => {
  const s = scenario();
  s.afterInstall = () => { s.gh['/branches/main'].commit.sha = 'otro'; };
  await deny(s, 'exchange');
  const second = scenario();
  second.afterInit = () => { second.gh['/branches/main'].commit.sha = 'otro'; };
  await deny(second, 'plan');
});

test('Infra · 403, 404, bucket ajeno, público o sin caducidad impiden inicializar Terraform', async () => {
  for (const cloudError of [403, 404]) {
    const s = scenario();
    s.cloudError = cloudError;
    await deny(s, 'init');
  }
  for (const bucketOverrides of [
    { projectNumber: '999' }, { iamConfiguration: {} }, { lifecycle: { rule: [] } },
    { softDeletePolicy: { retentionDurationSeconds: '604800' } }
  ]) {
    const s = scenario();
    s.bucketOverrides = bucketOverrides;
    await deny(s, 'init');
  }
});

test('Infra · cambios destructivos, incompletos o fuera de alcance no se guardan ni se aplican', async () => {
  for (const edit of [
    p => { p.resource_changes[0].change.actions = ['update']; },
    p => { p.resource_changes[0].change.actions = ['delete']; },
    p => { p.resource_changes[0].change.actions = ['create', 'delete']; },
    p => { p.resource_changes[0].address = 'google_project_iam_member.hosting[0]'; },
    p => { p.resource_changes[0].change.after.project = 'otro'; },
    p => { p.resource_changes[2].change.after.disabled = false; },
    p => { p.resource_changes[3].change.after.permissions.push('iam.roles.create'); },
    p => { p.variables.enable_deploy.value = true; }, p => { p.complete = false; },
    p => { p.resource_drift = [{}]; }, p => { p.resource_changes.pop(); }
  ]) {
    const s = scenario();
    s.editPlan = edit;
    await deny(s, 'create:plan.bin');
    delete s.editPlan;
    await s.invoke();
    s.editPlan = edit;
    await deny(s, 'apply', 'apply');
    assert(!s.objects.has('used'));
  }
});

test('Infra · sin cambios no existe binario ni oferta de aplicación', async () => {
  const s = scenario();
  s.editPlan = p => {
    p.applyable = false;
    for (const r of p.resource_changes) {
      r.change.actions = ['no-op'];
      r.change.before = structuredClone(r.change.after);
    }
  };
  const summary = await s.invoke();
  assert.match(summary, /Sin altas/);
  assert.equal(s.objects.size, 0);
});

test('Infra · se exige origen manual de plan y aprobación independiente vinculada al hash', async () => {
  for (const edit of [
    g => { g['/actions/runs/20'].run_attempt = 2; }, g => { g['/actions/runs/20'].event = 'push'; },
    g => { g['/actions/runs/20'].conclusion = 'failure'; }, g => { g['/actions/runs/20'].path = 'otro'; },
    g => { g['/actions/runs/20/attempts/1/jobs'].jobs[1].name = 'Plan bootstrap'; },
    g => { g['/environments/infra-apply'].protection_rules = []; }
  ]) {
    const s = scenario();
    edit(s.gh);
    await deny(s, 'exchange', 'apply');
  }
  await deny(scenario(), 'exchange', 'apply', { reviews: [] });
  await deny(scenario(), 'exchange', 'apply', { env: { GITHUB_ACTOR_ID: '14' } });
  await deny(scenario(), 'exchange', 'apply', { reviews: [{ state: 'approved', user: { id: 14 },
    comment: 'otro', environments: [{ id: 7, name: 'infra-apply' }] }] });
});

test('Infra · generación, digest, caducidad, backend y recibo se verifican antes de init', async () => {
  for (const edit of [
    s => { s.time += lifetime; }, s => { s.objects.get('plan.bin').bytes[0] ^= 1; },
    s => { s.objects.get('plan.bin').meta.generation = '101'; }, s => { s.data.project_id = 'otro-sitio'; },
    s => { s.objects.delete('receipt.json'); }
  ]) {
    const s = scenario();
    await s.invoke();
    edit(s);
    await deny(s, 'init', 'apply');
  }
  for (const key of ['backend', 'sha', 'target', 'lock', 'terraform', 'expires', 'root', 'planRun', 'attempt']) {
    const s = scenario();
    await s.invoke();
    const receipt = s.objects.get('receipt.json');
    receipt.bytes = Buffer.from(JSON.stringify({ ...JSON.parse(receipt.bytes), [key]: 'otro' }));
    receipt.meta.size = String(receipt.bytes.length);
    await deny(s, 'init', 'apply');
  }
});

test('Infra · dos solicitudes concurrentes compiten por una única reserva condicional', async () => {
  const s = scenario();
  await s.invoke();
  const results = await Promise.allSettled([s.invoke('apply'), s.invoke('apply', { run: '31' })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(s.trace.filter(t => t === 'create:used').length, 2);
  assert.equal(s.trace.filter(t => t === 'apply').length, 1);
  await deny(s, 'apply', 'apply', { run: '32' });
});

test('Infra · fallo de apply consume el plan y exige una nueva decisión', async () => {
  const s = scenario();
  await s.invoke();
  s.onApply = () => { throw new Error('Fallo simulado'); };
  await assert.rejects(s.invoke('apply'), /Fallo simulado/);
  assert(s.objects.has('used'));
  delete s.onApply;
  await deny(s, 'apply', 'apply', { run: '31' });
});

test('Infra · un push más nuevo durante la consulta invalida el run anterior', async () => {
  const s = scenario();
  s.onRead = path => {
    if (path !== check) return;
    const list = s.gh[runs];
    list.total_count++;
    list.workflow_runs.unshift({ ...list.workflow_runs[0], id: 80, run_number: 80, conclusion: 'failure' });
  };
  await deny(s, 'install');
});

test('Infra · después de reservar se vuelven a comprobar main, el entorno, CI y la caducidad', async () => {
  for (const invalidate of [
    s => { s.gh['/branches/main'].commit.sha = 'otro'; },
    s => { s.gh['/environments/infra-apply'].deployment_branch_policy = null; },
    s => { s.gh[jobs].jobs[1].conclusion = 'failure'; },
    s => { s.time += lifetime; }
  ]) {
    const s = scenario();
    await s.invoke();
    s.afterReserve = () => invalidate(s);
    await deny(s, 'apply', 'apply');
    assert(s.objects.has('used'));
  }
});

test('Infra · generación o hash de la segunda solicitud distintos del recibo impiden init', async () => {
  const s = scenario();
  await s.invoke();
  await deny(s, 'init', 'apply', { inputs: { generation: '101' } });
  await deny(s, 'init', 'apply', { inputs: { sha256: 'a'.repeat(64) } });
});
