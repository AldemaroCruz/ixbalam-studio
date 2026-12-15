// Contrato independiente del proveedor Terraform. Solo altas conocidas y sin deriva.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { digits, digest, repo } from './github.mjs';

export function adminConfiguration(c, lock, target, operation) {
  assert.deepEqual(Object.keys(c).sort(), ['admin_id', 'admin_number', 'billing_account', 'project_id', 'project_number']);
  assert(Object.values(c).every(v => typeof v === 'string' && v.length <= 30));
  assert(/^ixbalam-admin-[a-z0-9-]*[a-z0-9]$/.test(c.admin_id) && digits(c.admin_number));
  assert(/^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(c.billing_account));
  assert(digest(lock) && digest(target));
  const { admin_id, admin_number, project_id, project_number } = c;
  let verified_web = null;
  if (project_id || project_number) {
    assert(operation !== 'seed' && /^ixbalam-studio(?:-[a-z0-9-]*[a-z0-9])?$/.test(project_id));
    assert(digits(project_number) && project_number !== admin_number);
    verified_web = { id: project_id, number: project_number };
  }
  return {
    ...c, lock, target, vars: { admin_id, admin_number, verified_web }, stateOwner: admin_number,
    backend: { bucket: 'ixbalam-seed-tf-' + admin_number, prefix: 'ixbalam/terraform/admin' },
    plans_bucket: 'ixbalam-seed-plans-' + admin_number, direct: true,
    provider: `projects/${admin_number}/locations/global/workloadIdentityPools/ixbalam-seed/providers/github`
  };
}

const operations = ['plan', 'apply'];
const role = (project, id) => `projects/${project}/roles/${id}`;
const base = bucket => `projects/_/buckets/${bucket}/objects/ixbalam/`;
const email = (id, op) => `ixbalam-infra-${op}@${id}.iam.gserviceaccount.com`;
const member = (id, op) => 'serviceAccount:' + email(id, op);
const capital = s => s[0].toUpperCase() + s.slice(1);

function stateResources(add, admin, project, root, bucket) {
  const module = root === 'bootstrap' ? 'module.bootstrap_access.' : 'module.hosting_access[0].';
  const local = (addr, values) => add(module + addr, values);
  const id = key => 'ixbalamState' + capital(key);
  for (const [key, permissions] of Object.entries({
    project: ['resourcemanager.projects.get'],
    metadata: ['storage.buckets.get', 'storage.objects.list'],
    initial: ['storage.objects.get', 'storage.objects.create'],
    write: ['storage.objects.get', 'storage.objects.create', 'storage.objects.delete']
  })) {
    local(`google_project_iam_custom_role.state["${key}"]`, { project, role_id: id(key), permissions });
  }
  for (const op of operations) {
    for (const [name, target, key] of [
      ['google_project_iam_member.project', { project }, 'project'],
      ['google_storage_bucket_iam_member.metadata', { bucket }, 'metadata']
    ]) {
      local(`${name}["${op}"]`, { ...target, role: role(project, id(key)), member: member(admin, op), condition: [] });
    }
    for (const kind of ['state', 'lock']) {
      const key = op === 'plan' && kind === 'state' ? 'initial' : 'write';
      const file = base(bucket) + `terraform/${root}/default.tf${kind}`;
      local(`google_storage_bucket_iam_member.state["${op}_${kind}"]`, {
        bucket, role: role(project, id(key)), member: member(admin, op),
        condition: [{ title: `ixbalam_${root}_${op}_${kind}`, expression: `resource.name == '${file}'` }]
      });
    }
  }
}

function planResources(add, project, bucket) {
  const id = key => 'ixbalamPlans' + capital(key);
  for (const [key, permission] of Object.entries({
    create: 'storage.objects.create', read: 'storage.objects.get', metadata: 'storage.buckets.get'
  })) {
    add(`google_project_iam_custom_role.plans["${key}"]`, { project, role_id: id(key), permissions: [permission] });
  }
  for (const op of operations) {
    add(`google_storage_bucket_iam_member.metadata["${op}"]`, {
      bucket, role: role(project, id('metadata')), member: member(project, op), condition: []
    });
  }
  const paths = ['bootstrap', 'hosting', 'activation']
    .map(root => `resource.name.startsWith('${base(bucket)}v1/${root}/')`).join(' || ');
  for (const [key, op, action] of [
    ['plan_write', 'plan', 'create'], ['apply_read', 'apply', 'read'], ['consume', 'apply', 'create']
  ]) {
    const files = (key === 'consume' ? ['used'] : ['plan.bin', 'receipt.json'])
      .map(file => `resource.name.endsWith('/1/${file}')`).join(' || ');
    add(`google_storage_bucket_iam_member.objects["${key}"]`, {
      bucket, role: role(project, id(action)), member: member(project, op),
      condition: [{ title: 'ixbalam_' + key, expression: `(${paths}) && (${files})` }]
    });
  }
}

export function adminResources(cfg) {
  const { admin_id: project, admin_number: number } = cfg;
  const resources = new Map();
  const add = (address, fields) => resources.set(address, fields);
  for (const service of ['iam', 'iamcredentials', 'sts', 'storage', 'cloudresourcemanager', 'cloudbilling']) {
    const api = service + '.googleapis.com';
    add(`google_project_service.admin["${api}"]`, { project, service: api, disable_on_destroy: false });
  }
  const state = 'ixbalam-admin-tf-' + number;
  const plans = 'ixbalam-plans-' + number;
  for (const [key, name] of [['state', state], ['plans', plans]]) {
    add('google_storage_bucket.' + key, {
      project, name, location: 'US-CENTRAL1', force_destroy: false, deletion_policy: 'PREVENT',
      public_access_prevention: 'enforced', uniform_bucket_level_access: true, versioning: [{ enabled: key === 'state' }]
    });
  }
  for (const op of operations) {
    const pool = 'ixbalam-infra-' + op;
    const path = `projects/${number}/locations/global/workloadIdentityPools/${pool}`;
    const audience = `https://iam.googleapis.com/${path}/providers/github`;
    add(`google_service_account.infra["${op}"]`, { project, account_id: pool, disabled: false });
    add(`google_iam_workload_identity_pool.infra["${op}"]`, { project: number, workload_identity_pool_id: pool, disabled: false });
    add(`google_iam_workload_identity_pool_provider.github["${op}"]`, {
      project: number, workload_identity_pool_id: pool, workload_identity_pool_provider_id: 'github', disabled: false,
      attribute_mapping: {
        'google.subject': "assertion.repository_id + ':' + assertion.environment",
        'attribute.repository_id': 'assertion.repository_id', 'attribute.actor_id': 'assertion.actor_id'
      },
      attribute_condition: [
        "assertion.repository_owner_id == '25622607'", "assertion.repository_id == '1496864160'",
        `assertion.repository == '${repo}'`, "assertion.actor_id == '25622607'", "assertion.run_attempt == '1'",
        "assertion.event_name == 'workflow_dispatch'", "assertion.ref == 'refs/heads/main'", "assertion.ref_type == 'branch'",
        `assertion.workflow_ref == '${repo}/.github/workflows/infra.yml@refs/heads/main'`,
        'assertion.workflow_sha == assertion.sha', `assertion.environment == 'infra-${op}'`,
        "assertion.runner_environment == 'github-hosted'", `assertion.aud == '${audience}'`
      ].join(' && '),
      oidc: [{ issuer_uri: 'https://token.actions.githubusercontent.com', allowed_audiences: [audience] }]
    });
    add(`google_service_account_iam_member.federated["${op}"]`, {
      service_account_id: `projects/${project}/serviceAccounts/${email(project, op)}`,
      role: 'roles/iam.workloadIdentityUser', condition: [],
      member: `principal://iam.googleapis.com/${path}/subject/1496864160:infra-${op}`
    });
  }
  planResources(add, project, plans);
  stateResources(add, project, project, 'bootstrap', state);
  if (cfg.vars.verified_web) stateResources(add, project, cfg.project_id, 'hosting', 'ixbalam-tf-' + cfg.project_number);
  return resources;
}

function match(field, value, expected) {
  // StorageBucketIamUpdater.GetResourceId devuelve b/<nombre> al refrescar.
  if (field === 'bucket' && value === 'b/' + expected) return;
  if (field === 'permissions') return assert.deepEqual([...value].sort(), [...expected].sort());
  if (field === 'condition' || field === 'oidc') {
    const values = (value ?? []).map(item => {
      if (field === 'oidc') {
        // google 8.12.0 incluye discovery_uri aunque no se haya configurado.
        const { discovery_uri, jwks_json, ...rest } = item;
        assert([null, undefined, ''].includes(discovery_uri));
        assert([null, undefined, ''].includes(jwks_json));
        rest.allowed_audiences ??= [];
        return rest;
      }
      const { description, ...rest } = item;
      assert([null, undefined, ''].includes(description));
      return rest;
    });
    return assert.deepEqual(values, expected);
  }
  assert.deepEqual(value, expected);
}

function validateBucket(key, b) {
  assert(!b.retention_policy?.length && !b.default_event_based_hold && !b.cors?.length && !b.website?.length);
  if (key === 'state') return assert(!b.lifecycle_rule?.length);
  assert(b.soft_delete_policy.length === 1 && Number(b.soft_delete_policy[0].retention_duration_seconds) === 0);
  assert(b.lifecycle_rule.length === 1);
  const { action, condition } = b.lifecycle_rule[0];
  assert(action.length === 1 && action[0].type === 'Delete' && condition.length === 1 && condition[0].age === 1);
  for (const [k, v] of Object.entries(condition[0])) {
    if (k !== 'age' && k !== 'send_age_if_zero') assert(v == null || v === '' || v === 0 || v === false || v === 'ANY' || (Array.isArray(v) && !v.length));
  }
}

function normalizedMember(value, fields) {
  for (const [field, expected] of Object.entries(fields)) match(field, value[field], expected);
  const { etag, ...rest } = value;
  assert(typeof etag === 'string' && etag.length > 0);
  if (fields.bucket) rest.bucket = fields.bucket;
  return rest;
}

// La API omite listas opcionales vacías. Solo equivalen a [] si el proveedor
// sigue siendo el OIDC exacto, sin delegación, claves ni emisores alternativos.
export function providerSnapshot(value, fields, number = fields.project) {
  const suffix = '/locations/global/workloadIdentityPools/' + fields.workload_identity_pool_id +
    '/providers/' + fields.workload_identity_pool_provider_id;
  assert.equal(value.id, 'projects/' + fields.project + suffix);
  assert.equal(value.name, 'projects/' + number + suffix);
  assert.equal(value.state, 'ACTIVE');
  const normalized = { ...value };
  for (const key of ['actor_providers', 'aws', 'saml', 'x509']) {
    assert.deepEqual(value[key] ?? [], []);
    normalized[key] = [];
  }
  for (const [key, expected] of Object.entries(fields)) match(key, value[key], expected);
  normalized.oidc = fields.oidc;
  return normalized;
}

function bucketSnapshot(value, fields) {
  const { labels, updated, ...rest } = value;
  for (const [field, expected] of Object.entries(fields)) match(field, value[field], expected);
  // Ninguno de los dos buckets tiene etiquetas de usuario. El proveedor puede
  // separar su única etiqueta automática de las declaradas en la configuración.
  const automatic = { 'goog-terraform-provisioned': 'true' };
  assert(labels == null || isDeepStrictEqual(labels, {}) || isDeepStrictEqual(labels, automatic));
  assert.deepEqual(value.effective_labels, automatic);
  assert(typeof updated === 'string' && Number.isFinite(Date.parse(updated)));
  return rest;
}

// Una lectura fallida tras crear el pool puede dejar sin completar sus metadatos.
// El identificador de Terraform y la configuración deben estar presentes desde el alta.
export function checkPoolSnapshot(value, fields, partial = false) {
  const { name, state, description, display_name, mode, ...rest } = value;
  const id = `projects/${fields.project}/locations/global/workloadIdentityPools/${fields.workload_identity_pool_id}`;
  assert.equal(rest.id, id);
  for (const [field, expected] of Object.entries(fields)) assert.deepEqual(rest[field], expected);
  const empty = x => x == null || x === '';
  assert(empty(description) && empty(display_name) && (empty(mode) || mode === 'FEDERATION_ONLY'));
  assert(name === id || (partial && empty(name)));
  assert(state === 'ACTIVE' || (partial && empty(state)));
  for (const k of ['attestation_rules', 'inline_certificate_issuance_config', 'inline_trust_config']) {
    assert(rest[k] == null || (Array.isArray(rest[k]) && !rest[k].length));
  }
  return rest;
}

// Al agregar varios miembros, Google cambia el etag de la política compartida.
// Esto compara la instantánea y la lectura. No habilita actualizaciones de Terraform.
function verifyReadback(plan, expected) {
  const seen = new Set();
  for (const r of plan.resource_drift ?? []) {
    const fields = expected.get(r.address);
    const row = plan.resource_changes.find(c => c.address === r.address);
    assert(fields && row && !seen.has(r.address));
    seen.add(r.address);
    assert(r.mode === 'managed' && r.provider_name === row.provider_name && r.type === row.type);
    assert(['google_storage_bucket_iam_member', 'google_service_account_iam_member',
      'google_project_iam_member', 'google_storage_bucket', 'google_iam_workload_identity_pool',
      'google_iam_workload_identity_pool_provider'].includes(r.type));
    assert(!r.previous_address && !r.deposed && !r.change.importing && !r.change.replace_paths?.length);
    assert.deepEqual(r.change.actions, ['update']);
    assert.deepEqual(row.change.actions, ['no-op']);
    assert.deepEqual(row.change.before, r.change.after);
    if (r.type === 'google_iam_workload_identity_pool_provider') {
      assert.deepEqual(providerSnapshot(r.change.before, fields), providerSnapshot(r.change.after, fields));
    } else if (r.type === 'google_iam_workload_identity_pool') {
      assert.deepEqual(checkPoolSnapshot(r.change.before, fields, true), checkPoolSnapshot(r.change.after, fields));
    } else if (r.type === 'google_storage_bucket') {
      assert(['google_storage_bucket.state', 'google_storage_bucket.plans'].includes(r.address));
      assert.deepEqual(bucketSnapshot(r.change.before, fields), bucketSnapshot(r.change.after, fields));
      assert(Date.parse(r.change.before.updated) <= Date.parse(r.change.after.updated));
    } else {
      assert.deepEqual(normalizedMember(r.change.before, fields), normalizedMember(r.change.after, fields));
    }
  }
}

export function inspectAdmin(plan, cfg) {
  const expected = adminResources(cfg);
  verifyReadback(plan, expected);
  const created = [];
  for (const r of plan.resource_changes) {
    const { address, type, change: c } = r;
    const fields = expected.get(address);
    assert(fields && r.mode === 'managed' && r.provider_name === 'registry.terraform.io/hashicorp/google');
    const prefix = address.match(/^module\.(bootstrap_access|hosting_access\[0\])\./)?.[0] ?? '';
    assert((r.module_address ?? '') === prefix.slice(0, -1) && type === address.slice(prefix.length).split('.')[0]);
    assert(!r.deposed && !r.previous_address && !c.importing && !c.replace_paths?.length);
    assert(c.actions.length === 1 && ['create', 'no-op'].includes(c.actions[0]));
    if (c.actions[0] === 'create') {
      assert.equal(c.before, null);
      if (cfg.vars.verified_web) assert(prefix === 'module.hosting_access[0].');
      created.push('create ' + address);
    } else assert.deepEqual(c.before, c.after);
    const known = value => value === false || (value && typeof value === 'object' && Object.values(value).every(known));
    for (const [field, value] of Object.entries(fields)) {
      assert(known(c.after_unknown?.[field] ?? false));
      match(field, c.after[field], value);
    }
    if (type === 'google_storage_bucket') validateBucket(address.split('.')[1], c.after);
    if (type === 'google_iam_workload_identity_pool_provider') {
      assert(!c.after.aws?.length && !c.after.saml?.length && !c.after.x509?.length && !c.after.actor_providers?.length);
    }
    if (type === 'google_project_iam_custom_role') assert(c.after.stage === 'GA' && !c.after.deleted);
    expected.delete(address);
  }
  assert(!expected.size && (!created.length || plan.applyable));
  return created.sort();
}

// La salida se construye únicamente con claves del contrato revisado. Nunca
// copiar direcciones, valores de Terraform, errores del proveedor ni entradas.
export function adminMismatch(plan, cfg) {
  const issues = new Set();
  const resources = adminResources(cfg);
  const rows = Array.isArray(plan.resource_changes) ? plan.resource_changes : [];
  for (const drift of plan.resource_drift ?? []) {
    const address = drift.address;
    if (!resources.has(address)) { issues.add('deriva fuera del contrato'); continue; }
    const before = drift.change?.before ?? {};
    const after = drift.change?.after ?? {};
    const allowed = ['etag', 'bucket', 'name', 'id', 'versioning', 'role', 'member', 'condition', 'project', 'service',
      'metageneration', 'generation', 'enabled', 'labels', 'effective_labels', 'updated', 'time_created',
      'soft_delete_policy', 'lifecycle_rule', 'deletion_policy', 'state', 'disabled', 'description',
      'mode', 'display_name', 'attestation_rules', 'inline_certificate_issuance_config', 'inline_trust_config',
      'actor_providers', 'oidc', 'aws', 'saml', 'x509', 'attribute_mapping', 'attribute_condition'];
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(k => !isDeepStrictEqual(before[k], after[k])).map(k => allowed.includes(k) ? k : 'otro');
    issues.add('relectura ' + address.split('[')[0] + ' ' + keys.join('/'));
  }
  const known = value => value === false || (value && typeof value === 'object' && Object.values(value).every(known));
  if (rows.some(row => !resources.has(row.address))) issues.add('recurso fuera de contrato');
  for (const [address, fields] of resources) {
    const matches = rows.filter(row => row.address === address);
    if (matches.length !== 1) {
      issues.add('inventario incompleto o repetido');
      continue;
    }
    const c = matches[0].change;
    const kind = address.replace(/^module\.[^.]+\./, '').split('.')[0];
    if (kind === 'google_iam_workload_identity_pool' && matches[0].action_reason === 'replace_because_tainted') {
      issues.add(address + ' marcado para reemplazo por alta incompleta');
    }
    if (!['no-op', 'create'].includes(c.actions?.[0]) || c.actions?.length !== 1) {
      issues.add(kind + ' operación bloqueada');
    }
    for (const [key, expected] of Object.entries(fields)) {
      if (!known(c.after_unknown?.[key] ?? false)) issues.add(kind + '.' + key + ' desconocido');
      try { match(key, c.after?.[key], expected); }
      catch { issues.add(kind + '.' + key + (c.after?.[key] == null ? ' ausente' : ' distinto')); }
    }
    if (kind === 'google_storage_bucket') {
      try { validateBucket(address.split('.')[1], c.after); }
      catch { issues.add(address + ' retención o ciclo de vida'); }
    }
    if (kind === 'google_project_iam_custom_role' && (c.after?.stage !== 'GA' || c.after?.deleted)) {
      issues.add(kind + ' estado');
    }
  }
  return [...issues].join(', ');
}
