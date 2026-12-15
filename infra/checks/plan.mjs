import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { digits, digest } from './github.mjs';
import { adminConfiguration, inspectAdmin, providerSnapshot } from './admin.mjs';
import { activationPolicy, checkActivation, condition, mapping } from './activation.mjs';
import { inspectProject, inspectBucket } from './bootstrap.mjs';
import { apexSite, inspectApex } from './apex.mjs';

export const terraform = '1.17.3';
export const lifetime = 60 * 60 * 1000;
export const hash = data => createHash('sha256').update(data).digest('hex');

export function targetHash(config) {
  return hash(JSON.stringify(config, Object.keys(config).sort()));
}

export function configuration(req, raw, lock, approvedTarget) {
  const c = JSON.parse(raw);
  if (req.root === 'admin') {
    const target = targetHash(c);
    assert.equal(target, approvedTarget);
    return adminConfiguration(c, lock, target, req.operation);
  }
  const bootstrap = req.root === 'bootstrap';
  const fields = ['admin_id', 'admin_number', 'admin_bucket', 'plans_bucket', 'project_id',
    'project_number', ...(bootstrap ? ['billing_account', 'state_location', 'folder_id'] : [])];
  assert.deepEqual(Object.keys(c).sort(), fields.sort());
  assert(Object.values(c).every(v => typeof v === 'string' && v.length <= 63));
  const project = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  const bucket = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
  assert(project.test(c.admin_id) && project.test(c.project_id) && c.admin_id !== c.project_id);
  assert(c.admin_id.startsWith('ixbalam-admin-') && /^ixbalam-studio(?:-[a-z0-9-]+)?$/.test(c.project_id));
  assert(digits(c.admin_number) && bucket.test(c.admin_bucket) && bucket.test(c.plans_bucket));
  assert.equal(c.admin_bucket, 'ixbalam-admin-tf-' + c.admin_number);
  assert.equal(c.plans_bucket, 'ixbalam-plans-' + c.admin_number);
  assert(digits(c.project_number) && c.project_number !== c.admin_number && digest(lock));
  const vars = { project_id: c.project_id };
  if (bootstrap) {
    assert(/^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(c.billing_account));
    assert(c.state_location === 'US-CENTRAL1');
    assert(digits(c.folder_id));
    Object.assign(vars, { project_number: c.project_number, billing_account: c.billing_account,
      state_location: c.state_location, folder_id: c.folder_id });
  } else {
    vars.project_number = c.project_number;
    vars.enable_apex = req.root === 'apex';
    vars.enable_deploy = vars.enable_apex || req.root === 'activation';
    if (vars.enable_apex) assert.equal(c.project_id, apexSite);
  }
  const state = bootstrap ? c.admin_bucket : 'ixbalam-tf-' + c.project_number;
  assert(bootstrap || (state !== c.admin_bucket && state !== c.plans_bucket));
  const backend = { bucket: state, prefix: 'ixbalam/terraform/' + (bootstrap ? 'bootstrap' : 'hosting') };
  const identity = 'ixbalam-infra-' + req.operation;
  const provider = `projects/${c.admin_number}/locations/global/workloadIdentityPools/${identity}/providers/github`;
  const account = `${identity}@${c.admin_id}.iam.gserviceaccount.com`;
  const target = targetHash(c);
  assert.equal(target, approvedTarget);
  return { ...c, backend, provider, account, vars, target, lock, stateOwner: bootstrap ? c.admin_number : c.project_number };
}

function binding(req, cfg) {
  return {
    version: 2, solo: req.solo, sha: req.sha, root: req.root, planRun: req.planRun, attempt: req.attempt,
    target: cfg.target, backend: cfg.backend, lock: cfg.lock, terraform
  };
}

export function receipt(req, cfg, bytes, generation, created) {
  assert(req.operation === 'plan' && digits(generation) && bytes.length > 0);
  return { ...binding(req, cfg), generation, sha256: hash(bytes), created, expires: created + lifetime };
}

export function checkPlan(req, cfg, record, bytes, started, created, now) {
  assert(req.operation === 'apply' && bytes.length && digest(req.sha256) && digits(req.generation));
  assert(Number.isSafeInteger(started) && Number.isSafeInteger(created) && started <= created);
  assert(created <= now && now < created + lifetime);
  assert.equal(hash(bytes), req.sha256);
  assert.deepEqual(record, { ...binding(req, cfg), generation: req.generation,
    sha256: req.sha256, created, expires: created + lifetime });
}

const initial = ['cloudresourcemanager', 'serviceusage', 'storage'];
const web = ['iam', 'iamcredentials', 'sts', 'firebase', 'firebasehosting'];
const permissions = ['firebasehosting.sites.get', 'firebasehosting.sites.update'];

function allowed(root, c) {
  const bootstrap = root === 'bootstrap';
  const disabled = root !== 'activation';
  const resources = new Map();
  for (const service of bootstrap ? initial : web) {
    const api = service + '.googleapis.com';
    const key = bootstrap ? 'initial' : 'web';
    resources.set(`google_project_service.${key}["${api}"]`, a =>
      assert(a.project === c.project_id && a.service === api && a.disable_on_destroy === false));
  }
  if (bootstrap) {
    resources.set('google_project.web', (_, change) => inspectProject(change, c));
    resources.set('google_storage_bucket.state', (_, change) => inspectBucket(change, c));
  } else {
    resources.set('google_firebase_project.web', a => assert(a.project === c.project_id));
    resources.set('google_firebase_hosting_site.landing', a =>
      assert(a.project === c.project_id && a.site_id === c.project_id && a.deletion_policy === 'PREVENT'));
    resources.set('google_service_account.release', a =>
      assert(a.project === c.project_id && a.account_id === 'ixbalam-hosting' && a.disabled === disabled));
    resources.set('google_project_iam_custom_role.release', a => {
      assert(a.project === c.project_id && a.role_id === 'ixbalamHostingRelease');
      assert.deepEqual([...a.permissions].sort(), permissions);
    });
    resources.set('google_iam_workload_identity_pool.github', a =>
      assert(a.project === c.project_number && a.disabled === disabled && a.workload_identity_pool_id === 'ixbalam-gh'));
    resources.set('google_iam_workload_identity_pool_provider.github', a => {
      assert(a.project === c.project_number && a.disabled === disabled && a.workload_identity_pool_id === 'ixbalam-gh');
      assert(a.workload_identity_pool_provider_id === 'ixbalam-live' && a.oidc.length === 1);
      assert(a.oidc[0].issuer_uri === 'https://token.actions.githubusercontent.com');
      assert.deepEqual(a.oidc[0].allowed_audiences ?? [], []);
      assert.deepEqual(a.attribute_mapping, mapping);
      assert.equal(a.attribute_condition, condition);
      assert([null, undefined, ''].includes(a.oidc[0].discovery_uri) && !a.oidc[0].jwks_json);
      assert(!a.aws?.length && !a.saml?.length && !a.x509?.length && !a.actor_providers?.length);
    });
  }
  return resources;
}

function checkHostingReadback(plan, cfg, root) {
  assert(Array.isArray(plan.resource_drift) && plan.resource_drift.length === 1);
  const [r] = plan.resource_drift;
  const account = root === 'hosting' && r.address === 'google_service_account.release';
  const address = account ? 'google_service_account.release' : 'google_iam_workload_identity_pool_provider.github';
  const row = plan.resource_changes.find(c => c.address === address);
  assert(r.address === address && r.mode === 'managed' && !r.module_address && r.type === row.type);
  assert(r.provider_name === row.provider_name && !r.previous_address && !r.deposed);
  assert(!r.change.importing && !r.change.replace_paths?.length);
  assert.deepEqual(r.change.actions, ['update']);
  assert.deepEqual(row.change.before, r.change.after);
  if (account) {
    // Un intento de desactivación interrumpido puede guardar el valor solicitado.
    // Exigir que la corrección aislada restablezca exactamente esa instantánea.
    assert.deepEqual(row.change.actions, ['update']);
    assert(r.change.before.disabled === true && r.change.after.disabled === false);
    assert.deepEqual(r.change.before, row.change.after);
    return;
  }
  const fields = {
    project: cfg.project_number, workload_identity_pool_id: 'ixbalam-gh',
    workload_identity_pool_provider_id: 'ixbalam-live', disabled: true,
    attribute_mapping: mapping, attribute_condition: condition,
    oidc: [{ issuer_uri: 'https://token.actions.githubusercontent.com', allowed_audiences: [] }]
  };
  const snapshot = value => providerSnapshot(value, fields, cfg.project_number);
  assert.deepEqual(snapshot(r.change.before), snapshot(r.change.after));
  // checkActivation verifica por separado la única transición de disabled.
  if (root === 'hosting') {
    assert.deepEqual(row.change.actions, ['no-op']);
    assert.deepEqual(row.change.before, row.change.after);
  }
}

// Nunca publicar valores del plan, direcciones libres ni mensajes de los proveedores.
export function inspect(plan, root, cfg) {
  assert(plan.terraform_version === terraform && plan.format_version === '1.2');
  assert(plan.complete === true && plan.errored === false && typeof plan.applyable === 'boolean');
  for (const key of ['resource_drift', 'deferred_changes', 'action_invocations', 'deferred_action_invocations']) {
    if (key === 'resource_drift' && ['admin', 'apex'].includes(root) && key in plan) {
      // inspectAdmin e inspectApex verifican la relectura y el no-op del recurso.
      assert(Array.isArray(plan[key]));
    } else if (key === 'resource_drift' && ['hosting', 'activation'].includes(root) && plan[key]?.length) {
      checkHostingReadback(plan, cfg, root);
    } else if (key in plan) assert.deepEqual(plan[key], []);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(plan.variables).map(([k, v]) => [k, v.value])), cfg.vars);
  if (root === 'admin') return inspectAdmin(plan, cfg);
  if (root === 'hosting') {
    assert(plan.variables.enable_deploy.value === false);
    const publication = plan.planned_values.outputs?.production_variables;
    if (publication !== undefined) assert(publication.value === null);
  }
  if (root === 'apex') {
    // Comprobar la infraestructura activa con la política completa de activación.
    // inspectApex exige primero que cada recurso previo sea exactamente no-op.
    const { hosting, actions } = inspectApex(plan, cfg);
    assert.deepEqual(inspect(hosting, 'activation', cfg), []);
    return actions;
  }
  const expected = allowed(root, cfg);
  const activate = root === 'activation';
  if (activate) activationPolicy(expected, cfg);
  const summary = [];
  for (const resource of plan.resource_changes) {
    const { address, type, change, provider_name } = resource;
    assert(expected.has(address) && resource.mode === 'managed' && type === address.split('.')[0]);
    const project = root === 'bootstrap' && address === 'google_project.web';
    assert(!resource.module_address && !resource.deposed && !resource.previous_address);
    assert((project || !change.importing) && !change.replace_paths?.length);
    const beta = type.startsWith('google_firebase_');
    assert.equal(provider_name, 'registry.terraform.io/hashicorp/' + (beta ? 'google-beta' : 'google'));
    if (project) {
      if (change.importing) summary.push('import google_project.web');
    } else if (activate) {
      // La concesión de acceso a publicación se revisa solo en activación.
      if (change.actions[0] !== 'no-op') summary.push(change.actions[0] + ' ' + address);
    } else if (root === 'hosting' && address === 'google_service_account.release' && change.actions[0] === 'update') {
      // google 8.12.0 crea la cuenta con el valor inicial de IAM. Corregir
      // solo disabled en un plan independiente, antes de autorizar vínculos.
      const email = 'ixbalam-hosting@' + cfg.project_id + '.iam.gserviceaccount.com';
      const identity = 'projects/' + cfg.project_id + '/serviceAccounts/' + email;
      assert.deepEqual(change.actions, ['update']);
      assert(change.before.disabled === false && change.after.disabled === true);
      assert.equal(change.before.name, identity);
      assert.equal(change.before.email, email);
      assert.equal(change.before.id, identity);
      assert.deepEqual(change.after, { ...change.before, disabled: true });
      assert(Object.values(change.after_unknown ?? {}).every(x => x === false));
      assert(plan.resource_changes.every(r => r === resource ||
        (r.change.actions.length === 1 && r.change.actions[0] === 'no-op')));
      summary.push('update ' + address);
    } else {
      assert(change.actions.length === 1 && ['create', 'no-op'].includes(change.actions[0]));
    }
    if (change.actions[0] === 'no-op') assert.deepEqual(change.before, change.after);
    if (change.actions[0] === 'create') {
      assert(change.before === null);
      if (!activate) summary.push(`create ${address}`);
    }
    expected.get(address)(change.after, change);
    expected.delete(address);
  }
  assert(expected.size === 0);
  if (activate) checkActivation(plan, cfg);
  if (summary.length) assert(plan.applyable);
  return summary.sort();
}

// Diagnóstico de campos conocidos sin imprimir direcciones libres ni valores.
export function hostingMismatch(plan, cfg, root) {
  const expected = allowed(root, cfg);
  if (['activation', 'apex'].includes(root)) activationPolicy(expected, cfg);
  const safe = ['disabled', 'project', 'id', 'name', 'unique_id', 'email', 'member', 'role',
    'description', 'state', 'attribute_condition', 'attribute_mapping', 'actor_providers',
    'display_name', 'etag', 'oidc', 'labels', 'resources', 'timeouts', 'deletion_policy'];
  const messages = new Set();
  for (const row of [...(plan.resource_drift ?? []), ...(plan.resource_changes ?? [])]) {
    if (!expected.has(row.address)) continue;
    const { before, after } = row.change ?? {};
    if (!before || !after || row.change.actions?.[0] === 'no-op') continue;
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(k => !isDeepStrictEqual(before[k], after[k])).map(k => safe.includes(k) ? k : 'otro');
    messages.add(row.address.split('[')[0] + ' ' + keys.join('/'));
  }
  return [...messages].join(', ');
}
