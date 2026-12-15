import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scenario, sha } from './fixtures.mjs';
import { condition, mapping } from './activation.mjs';
import { checkAccountAccess } from './google.mjs';
import { checkApexAbsent } from './apex.mjs';
import { hostingMismatch } from './plan.mjs';

const owner = 25622607;
const user = 'AldemaroCruz';
const actor = { id: owner };
const env = {
  IXBALAM_SOLO_OWNER: String(owner), IXBALAM_ACTIVATION_ENABLED: 'true',
  GITHUB_ACTOR_ID: String(owner), GITHUB_ACTOR: user, GITHUB_TRIGGERING_ACTOR: user
};

function approval(overrides = {}) {
  return { env: { ...env, ...overrides }, event: { sender: actor }, reviews: [] };
}

function transition(p) {
  const project = p.variables.project_id.value;
  const account = 'ixbalam-hosting@' + project + '.iam.gserviceaccount.com';
  const pool = 'projects/222/locations/global/workloadIdentityPools/ixbalam-gh';
  const provider = pool + '/providers/ixbalam-live';
  const role = 'projects/' + project + '/roles/ixbalamHostingRelease';
  const service = 'projects/' + project + '/serviceAccounts/' + account;
  const list = p.resource_changes;
  p.variables.enable_deploy.value = true;
  p.planned_values.outputs.production_variables = { value: {
    GCP_DEPLOY_SERVICE_ACCOUNT: account, GCP_WORKLOAD_IDENTITY_PROVIDER: provider, FIREBASE_SITE_ID: project
  } };
  Object.assign(list[2].change.after, { name: service, email: account });
  Object.assign(list[3].change.after, { name: role, stage: 'GA' });
  list[4].change.after.name = pool;
  Object.assign(list[5].change.after, { name: provider, attribute_condition: condition, attribute_mapping: { ...mapping } });
  for (const r of list) {
    const c = r.change;
    c.before = structuredClone(c.after);
    c.actions = ['no-op'];
    if (c.after.disabled === true) {
      c.after.disabled = false;
      c.actions = ['update'];
    }
  }
  function add(address, after) {
    list.push({ address, type: address.split('.')[0], mode: 'managed',
      provider_name: 'registry.terraform.io/hashicorp/google',
      change: { actions: ['create'], before: null, after, after_unknown: { id: true, etag: true } } });
  }
  add('google_service_account_iam_member.federated[0]', { service_account_id: service,
    role: 'roles/iam.workloadIdentityUser',
    member: 'principalSet://iam.googleapis.com/' + pool + '/attribute.repository_id/1496864160' });
  add('google_project_iam_member.hosting[0]', { project, role, member: 'serviceAccount:' + account });
}

test('Activación · solo relee listas vacías del proveedor deshabilitado exacto', async () => {
  for (const bad of [false, true]) {
    const s = setup();
    s.editPlan = p => {
      transition(p);
      const row = p.resource_changes[5];
      const { before, after } = row.change;
      const id = before.name;
      for (const v of [before, after]) Object.assign(v, { id, state: 'ACTIVE', actor_providers: [] });
      const prior = { ...structuredClone(before), actor_providers: bad ? ['otro'] : null };
      p.resource_drift = [{ ...row, change: { actions: ['update'], before: prior, after: structuredClone(before) } }];
    };
    if (bad) {
      await assert.rejects(s.invoke('plan', approval()));
      assert.equal(s.objects.size, 0);
    } else {
      await s.invoke('plan', approval());
      await s.invoke('apply', approval());
      assert(s.objects.has('used'));
    }
  }
});

function disableRelease(plan) {
  const row = plan.resource_changes.find(r => r.address === 'google_service_account.release');
  const email = 'ixbalam-hosting@' + row.change.after.project + '.iam.gserviceaccount.com';
  const id = 'projects/' + row.change.after.project + '/serviceAccounts/' + email;
  Object.assign(row.change.after, { id, email, name: id });
  for (const r of plan.resource_changes) {
    r.change.before = structuredClone(r.change.after);
    r.change.actions = ['no-op'];
  }
  row.change.actions = ['update'];
  row.change.before.disabled = false;
  return row.change;
}

test('Hosting · desactiva únicamente la cuenta recién creada sin conceder acceso', async () => {
  const s = setup('hosting');
  s.editPlan = disableRelease;
  const result = await s.invoke('plan', approval());
  assert.deepEqual(JSON.parse(result.split('IXBALAM_PLAN_REF=')[1]).actions, ['update google_service_account.release']);
  await s.invoke('apply', approval());
  assert(s.objects.has('used'));
});

test('Hosting · impide mezclar la desactivación con cambios, delegación o identidades ajenas', async () => {
  for (const edit of [
    c => { c.before.disabled = true; }, c => { c.after.disabled = false; },
    c => { c.after.display_name = 'otro'; }, c => { c.after_unknown.email = true; },
    c => { c.before.email = c.after.email = 'otro'; }, c => { c.before.id = c.after.id = 'otro'; },
    (_, rows) => { rows[0].change.actions = ['create']; rows[0].change.before = null; },
    (_, rows) => { rows[4].change.before.project = rows[4].change.after.project = '111'; },
    (_, rows) => { rows[5].change.before.actor_providers = rows[5].change.after.actor_providers = ['otro']; },
    (_, rows) => { rows[5].change.before.attribute_condition = rows[5].change.after.attribute_condition = 'true'; }
  ]) {
    const s = setup('hosting');
    s.editPlan = p => edit(disableRelease(p), p.resource_changes);
    await assert.rejects(s.invoke('plan', approval()));
    assert.equal(s.objects.size, 0);
  }
});

test('Hosting · corrige la misma cuenta tras un fallo y rechaza cualquier otra diferencia', async () => {
  for (const extra of [false, true]) {
    const s = setup('hosting');
    s.editPlan = p => {
      const c = disableRelease(p);
      const row = p.resource_changes.find(r => r.change === c);
      const before = structuredClone(c.after);
      if (extra) before.unapproved = 'sensible';
      p.resource_drift = [{ ...row, change: { actions: ['update'], before, after: structuredClone(c.before) } }];
      if (extra) assert.doesNotMatch(hostingMismatch(p, s.data, 'hosting'), /sensible|unapproved/);
    };
    if (extra) {
      await assert.rejects(s.invoke('plan', approval()));
      assert.equal(s.objects.size, 0);
    } else {
      await s.invoke('plan', approval());
      await s.invoke('apply', approval());
      assert(s.objects.has('used'));
    }
  }
});

test('Hosting · comprueba permisos en la cuenta concreta antes de reservar', async () => {
  for (const enable of [false, true]) {
    const s = setup(enable ? 'activation' : 'hosting');
    if (!enable) s.editPlan = disableRelease;
    const cfg = { ...s.data, vars: { enable_deploy: enable } };
    let calls = 0;
    await checkAccountAccess('', cfg, async (url, options) => {
      assert.equal(url, 'https://iam.googleapis.com/v1/projects/ixbalam-studio-example/serviceAccounts/' +
        'ixbalam-hosting@ixbalam-studio-example.iam.gserviceaccount.com:testIamPermissions');
      const { permissions } = JSON.parse(options.body);
      assert.deepEqual(permissions, ['iam.serviceAccounts.get', ...(enable ?
        ['iam.serviceAccounts.enable', 'iam.serviceAccounts.getIamPolicy'] : ['iam.serviceAccounts.disable'])]);
      return Response.json({ permissions: calls++ ? permissions : [] });
    }, async () => {});
    assert.equal(calls, 2);
    await assert.rejects(checkAccountAccess('', cfg, async () => Response.json({}), async () => {}));
    await s.invoke('plan', approval());
    s.onPermissions = () => { throw new Error('denegado'); };
    await assert.rejects(s.invoke('apply', approval()));
    assert(s.trace.includes('account') && !s.objects.has('used') && !s.trace.includes('apply'));
  }
});

function setup(root = 'activation') {
  const s = scenario(root);
  const prod = '/environments/production';
  const suffix = '/deployment-branch-policies';
  s.gh[prod] = { ...s.gh['/environments/infra-plan'], name: 'production', id: 500 };
  s.gh[prod + suffix] = structuredClone(s.gh['/environments/infra-plan' + suffix]);
  s.gh['/environments/infra-apply'].protection_rules = [];
  Object.assign(s.gh['/actions/runs/20'], { actor, triggering_actor: actor });
  if (root === 'activation') s.editPlan = transition;
  return s;
}

for (const root of ['bootstrap', 'hosting', 'activation']) {
  test('Propietario · dos solicitudes y uso único para ' + root, async () => {
    const s = setup(root);
    const result = await s.invoke('plan', approval());
    const line = result.split('\n').find(l => l.startsWith('IXBALAM_PLAN_REF='));
    const ref = JSON.parse(line.slice('IXBALAM_PLAN_REF='.length));
    assert.deepEqual(Object.keys(ref).sort(), ['actions', 'expires', 'generation', 'plan_attempt',
      'plan_run', 'root', 'sha', 'sha256']);
    assert(ref.root === root && ref.plan_run === '20' && ref.generation === '100');
    assert(!result.includes('example') && !result.includes('000000-000000'));
    if (root === 'activation') {
      assert.equal(result.match(/^- update /gm).length, 3);
      assert.equal(result.match(/^- create /gm).length, 2);
    }
    assert(!s.trace.includes('apply'));
    await s.invoke('apply', approval());
    assert.equal(s.trace.filter(t => t === 'apply').length, 1);
    assert(!s.trace.some(t => t.endsWith('/approvals')));
    await assert.rejects(s.invoke('apply', { ...approval(), run: '31' }));
    assert.equal(s.trace.filter(t => t === 'apply').length, 1);
  });
}

for (const [name, overrides] of [
  ['actor ajeno', { GITHUB_ACTOR_ID: '1' }],
  ['otro disparador', { GITHUB_TRIGGERING_ACTOR: 'otro' }],
  ['reintento', { GITHUB_RUN_ATTEMPT: '2' }],
  ['configuración inválida', { IXBALAM_SOLO_OWNER: 'true' }],
  ['sin activación', { IXBALAM_ACTIVATION_ENABLED: undefined }]
]) {
  test('Antes de OIDC · ' + name, async () => {
    const s = setup();
    await assert.rejects(s.invoke('plan', approval(overrides)));
    assert(!s.trace.includes('exchange'));
  });
}

test('Propietario · el evento debe pertenecer al dueño y production solo acepta main', async () => {
  for (const edit of [
    (s, input) => input.event.sender = { id: 100 },
    s => delete s.gh['/environments/production'],
    s => { s.gh['/environments/production'].can_admins_bypass = true; },
    s => s.gh['/environments/production/deployment-branch-policies'].branch_policies[0].type = 'tag',
    s => s.gh['/environments/production/deployment-branch-policies'].branch_policies[0].name = '*'
  ]) {
    const s = setup();
    const input = approval();
    edit(s, input);
    await assert.rejects(s.invoke('plan', input));
    assert(!s.trace.includes('exchange'));
  }
});

test('Propietario · preserva reglas existentes y procedencia del plan', async () => {
  for (const edit of [
    s => s.gh['/actions/runs/20'].actor = { id: 7 },
    s => s.gh['/actions/runs/20'].triggering_actor = { id: 7 },
    s => s.gh['/environments/infra-apply'].protection_rules = [{ type: 'required_reviewers' }]
  ]) {
    const s = setup();
    await s.invoke('plan', approval());
    s.trace.length = 0;
    edit(s);
    await assert.rejects(s.invoke('apply', approval()));
    assert(!s.trace.includes('exchange'));
  }
});

test('Propietario · no puede consumir un plan creado bajo otra política', async () => {
  const s = setup('hosting');
  await s.invoke('plan');
  await assert.rejects(s.invoke('apply', approval()));
  assert(!s.objects.has('used'));
});

test('Propietario · regiones y proyectos ajenos se rechazan antes de Terraform', async () => {
  for (const alteration of [
    { state_location: 'EU' }, { admin_id: 'another-admin' }, { project_id: 'another-project' }
  ]) {
    const s = setup('bootstrap');
    Object.assign(s.data, alteration);
    await assert.rejects(s.invoke('plan', approval()));
    assert(!s.trace.includes('exchange'));
  }
  const wrongBucket = setup();
  wrongBucket.bucketOverrides = { location: 'EU' };
  await assert.rejects(wrongBucket.invoke('plan', approval()));
  assert(!wrongBucket.trace.includes('init'));
});

test('Activación · una identidad ya activa solo se acepta con equivalencia completa', async () => {
  const s = setup();
  s.editPlan = p => {
    transition(p);
    p.applyable = false;
    for (const { change } of p.resource_changes) {
      change.actions = ['no-op'];
      change.before = structuredClone(change.after);
      change.after_unknown = {};
    }
  };
  assert.match(await s.invoke('plan', approval()), /No hay un plan/);
  assert.equal(s.objects.size, 0);
  const equivalent = s.editPlan;
  s.editPlan = p => {
    equivalent(p);
    p.planned_values.outputs.production_variables.value.FIREBASE_SITE_ID = 'otro';
  };
  await assert.rejects(s.invoke('plan', approval()));
  assert.equal(s.objects.size, 0);
});

for (const [name, edit] of [
  ['rol amplio', l => l.at(-1).change.after.role = 'roles/owner'],
  ['otro principal', l => l.at(-2).change.after.member += '9'],
  ['destino ajeno', l => l[1].change.after.site_id = 'other'],
  ['documento de descubrimiento alternativo', l => l[5].change.after.oidc[0].discovery_uri = 'https://example.invalid'],
  ['otro emisor', l => l[5].change.after.oidc[0].issuer_uri = 'https://example.invalid'],
  ['condición relajada', l => l[5].change.after.attribute_condition = 'true'],
  ['mapeo cambiado', l => l[5].change.after.attribute_mapping['google.subject'] = 'assertion.sub'],
  ['cambio extra', l => l[2].change.after.display_name = 'changed'],
  ['valor desconocido', l => l[2].change.after_unknown.account_id = true],
  ['activación parcial', l => l.pop()],
  ['reemplazo', l => l[0].change.actions = ['delete', 'create']],
  ['baja', l => l[3].change.actions = ['delete']]
]) {
  test('Activación · bloquea ' + name, async () => {
    const s = setup();
    await s.invoke('plan', approval());
    s.editPlan = p => { transition(p); edit(p.resource_changes); };
    await assert.rejects(s.invoke('apply', approval()));
    assert(!s.trace.includes('apply') && !s.objects.has('used'));
  });
}

function apexApproval(overrides) {
  return approval({ IXBALAM_ACTIVATION_ENABLED: '', IXBALAM_APEX_SHA: sha, ...overrides });
}

test('Dominio · solo el 404 específico de Firebase permite reservar el plan', async () => {
  const cfg = { project_id: 'ixbalam-studio-1496864160', project_number: '222' };
  const error = { code: 404, status: 'NOT_FOUND', details: [{ reason: 'CD_NOT_FOUND' }] };
  await checkApexAbsent('', cfg, async (url, opts) => {
    assert.equal(url, 'https://firebasehosting.googleapis.com/v1beta1/projects/222/sites/ixbalam-studio-1496864160/customDomains/ixbalam.studio');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers['x-goog-user-project'], cfg.project_id);
    return Response.json({ error }, { status: 404 });
  });
  for (const status of [200, 403, 404, 500]) {
    await assert.rejects(checkApexAbsent('', cfg, async () =>
      Response.json({ error: { ...error, details: [] } }, { status })));
  }
  const s = apexScenario();
  s.onApexRead = () => { throw new Error('Alta no autorizada'); };
  await s.invoke('plan', apexApproval());
  await assert.rejects(s.invoke('apply', apexApproval()));
  assert(!s.objects.has('used') && !s.trace.includes('apply'));
});

test('Dominio · solo se admite refrescar el etag de los dos miembros IAM sin cambios', async () => {
  const readback = edit => apexScenario((_, p) => {
    p.resource_drift = ['google_project_iam_member.hosting[0]', 'google_service_account_iam_member.federated[0]'].map(address => {
      const row = p.resource_changes.find(r => r.address === address);
      row.change.before.etag = row.change.after.etag = 'v2';
      const after = structuredClone(row.change.before);
      return { ...row, change: { actions: ['update'], before: { ...after, etag: 'v1' }, after } };
    });
    edit(p.resource_drift[0], p);
  });
  const s = readback(() => {});
  await s.invoke('plan', apexApproval());
  await s.invoke('apply', apexApproval());
  for (const edit of [
    r => { r.change.before.member = 'otro'; }, r => { delete r.change.before.etag; },
    r => { r.change.after.role = 'otro'; }, r => { r.previous_address = 'otro'; },
    (_, p) => { p.resource_drift.push(p.resource_drift[0]); },
    (_, p) => { delete p.output_changes.production_variables; }
  ]) {
    const bad = readback(edit);
    await assert.rejects(bad.invoke('plan', apexApproval()));
    assert(!bad.objects.size);
  }
});

function apexScenario(mutate = () => {}) {
  const s = setup('apex');
  const project = 'ixbalam-studio-1496864160';
  s.data.project_id = project;
  s.editPlan = plan => {
    // El estado de partida ya tiene activos el publicador y los dos enlaces.
    transition(plan);
    for (const { change: c } of plan.resource_changes) {
      Object.assign(c, { actions: ['no-op'], before: structuredClone(c.after), after_unknown: {} });
    }
    const production = plan.planned_values.outputs.production_variables.value;
    plan.output_changes = { production_variables: {
      actions: ['no-op'], before: structuredClone(production), after: structuredClone(production), after_unknown: {}
    } };
    const domain = {
      address: 'google_firebase_hosting_custom_domain.apex[0]', name: 'apex', index: 0,
      mode: 'managed', type: 'google_firebase_hosting_custom_domain',
      provider_name: 'registry.terraform.io/hashicorp/google-beta',
      change: { actions: ['create'], before: null,
        after: { project, site_id: project, custom_domain: 'ixbalam.studio', deletion_policy: 'PREVENT',
          wait_dns_verification: false, redirect_target: null },
        after_unknown: { id: true, cert: true, cert_preference: true, required_dns_updates: true } }
    };
    plan.resource_changes.push(domain);
    mutate(domain, plan);
  };
  return s;
}

test('Dominio · alta única con el estado activo y la autorización del mismo SHA', async () => {
  const s = apexScenario();
  const text = await s.invoke('plan', apexApproval());
  const record = JSON.parse(text.split('IXBALAM_PLAN_REF=')[1]);
  assert.equal(record.root, 'apex');
  assert.deepEqual(record.actions, ['create google_firebase_hosting_custom_domain.apex[0]']);
  assert.doesNotMatch(text, /required_dns_updates|firebasehosting|ixbalam\.studio/);
  await s.invoke('apply', apexApproval());
  assert(s.objects.has('used'));
  await assert.rejects(s.invoke('apply', { ...apexApproval(), run: '31' }));
  assert.equal(s.trace.filter(t => t === 'apply').length, 1);
});

test('Dominio · un recurso gestionado sin cambios no se vuelve a aplicar', async () => {
  const s = apexScenario(({ change: c }, plan) => {
    const a = c.after;
    a.id = 'projects/' + a.project + '/sites/' + a.site_id + '/customDomains/ixbalam.studio';
    a.required_dns_updates = [{ desired: ['privado'] }];
    Object.assign(c, { actions: ['no-op'], before: structuredClone(a), after_unknown: {} });
    plan.applyable = false;
  });
  const result = await s.invoke('plan', apexApproval());
  assert.match(result, /Sin altas/);
  assert(!result.includes('privado') && !s.objects.size);
});

test('Dominio · bloquea SHA, identidad, sitio o entorno incorrectos antes del intercambio', async () => {
  for (const change of [{ IXBALAM_APEX_SHA: '' }, { IXBALAM_APEX_SHA: 'd'.repeat(40) },
    { IXBALAM_SOLO_OWNER: '' }, { GITHUB_ACTOR_ID: '100' }, { IXBALAM_ACTIVATION_ENABLED: 'true' }]) {
    const s = apexScenario();
    await assert.rejects(s.invoke('plan', apexApproval(change)));
    assert(!s.trace.includes('exchange'));
  }
  for (const edit of [
    s => { s.data.project_id = 'ixbalam-studio-other'; },
    s => { s.gh['/environments/production'].can_admins_bypass = true; }
  ]) {
    const s = apexScenario();
    edit(s);
    await assert.rejects(s.invoke('plan', apexApproval()));
    assert(!s.trace.includes('exchange'));
  }
  for (const root of ['bootstrap', 'hosting', 'activation']) {
    const s = setup(root);
    await assert.rejects(s.invoke('plan', approval({ IXBALAM_APEX_SHA: sha })));
    assert(!s.trace.includes('exchange'));
  }
});

test('Dominio · rechaza redirecciones, altas adicionales y cualquier cambio en la publicación', async () => {
  for (const change of [
    r => { r.change.after.custom_domain = 'www.ixbalam.studio'; },
    r => { r.change.after.site_id = 'otro'; }, r => { r.change.after.project = 'otro'; },
    r => { r.change.after.redirect_target = 'otro.test'; }, r => { r.change.after_unknown.redirect_target = true; },
    r => { r.change.after_unknown.site_id = true; }, r => { r.change.after.cert_preference = 'DEDICATED'; },
    r => { r.change.after.wait_dns_verification = true; }, r => { r.change.after.deletion_policy = 'DELETE'; },
    r => { r.change.importing = { id: 'otro' }; }, r => { r.change.actions = ['delete', 'create']; },
    r => { r.change.actions = ['update']; }, r => { r.provider_name = 'registry.terraform.io/hashicorp/google'; },
    (r, p) => { p.resource_changes.push(structuredClone(r)); },
    (_, p) => { p.resource_changes[2].change.actions = ['update']; },
    (_, p) => { p.resource_changes[4].change.after.disabled = true; },
    (_, p) => { p.resource_changes[5].change.after.attribute_condition = 'true'; },
    (_, p) => { p.resource_changes.at(-2).change.actions = ['delete']; },
    (_, p) => { p.variables.enable_deploy.value = false; },
    (_, p) => { p.resource_drift = [{}]; },
    (_, p) => { p.output_changes.production_variables.actions = ['update']; },
    (_, p) => { p.planned_values.outputs.other = { value: 'otro' }; }
  ]) {
    const s = apexScenario(change);
    await assert.rejects(s.invoke('plan', apexApproval()));
    assert.equal(s.objects.size, 0);
  }
});

test('Dominio · una fase distinta o un cambio durante la segunda revisión nunca consume el plan', async () => {
  for (const tamper of [true, false]) {
    const s = apexScenario();
    await s.invoke('plan', apexApproval());
    if (tamper) {
      const meta = s.objects.get('receipt.json');
      meta.bytes = Buffer.from(JSON.stringify({ ...JSON.parse(meta.bytes), root: 'activation' }));
      meta.meta.size = String(meta.bytes.length);
    } else {
      const original = s.editPlan;
      s.editPlan = plan => { original(plan); plan.resource_changes.at(-1).change.after.redirect_target = 'otro.test'; };
    }
    await assert.rejects(s.invoke('apply', apexApproval()));
    assert(!s.objects.has('used') && !s.trace.includes('apply'));
  }
});
