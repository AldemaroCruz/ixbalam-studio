import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { digits, digest } from './github.mjs';
import { adminConfiguration, inspectAdmin } from './admin.mjs';
import { activationPolicy, checkActivation } from './activation.mjs';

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
    ...(bootstrap ? ['billing_account', 'state_location', 'folder_id'] : ['project_number'])];
  assert.deepEqual(Object.keys(c).sort(), fields.sort());
  assert(Object.values(c).every(v => typeof v === 'string' && v.length <= 63));
  const project = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
  const bucket = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
  assert(project.test(c.admin_id) && project.test(c.project_id) && c.admin_id !== c.project_id);
  assert(c.admin_id.startsWith('ixbalam-admin-') && /^ixbalam-studio(?:-[a-z0-9-]+)?$/.test(c.project_id));
  assert(digits(c.admin_number) && bucket.test(c.admin_bucket) && bucket.test(c.plans_bucket));
  assert(c.admin_bucket !== c.plans_bucket && digest(lock));
  const vars = { project_id: c.project_id };
  if (bootstrap) {
    assert(/^[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(c.billing_account));
    assert(c.state_location === 'US-CENTRAL1');
    assert(c.folder_id === '' || digits(c.folder_id));
    Object.assign(vars, { billing_account: c.billing_account, state_location: c.state_location, folder_id: c.folder_id || null });
  } else {
    assert(digits(c.project_number) && c.project_number !== c.admin_number);
    vars.enable_deploy = req.root === 'activation';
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
    version: 2, ...(req.repair ? { repair: 'pools-49444082195' } : {}),
    solo: req.solo, sha: req.sha, root: req.root, planRun: req.planRun, attempt: req.attempt,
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
    resources.set('google_project.web', a => {
      assert(a.project_id === c.project_id && a.billing_account === c.billing_account);
      assert((a.folder_id ?? '') === c.folder_id && a.auto_create_network === false && a.deletion_policy === 'PREVENT');
    });
    resources.set('google_storage_bucket.state', (a, change) => {
      assert(a.project === c.project_id && a.location === c.state_location);
      // El número del proyecto solo se conoce después de crearlo.
      if (change.actions[0] === 'create') assert(change.after_unknown.name === true);
      else assert(/^ixbalam-tf-[1-9][0-9]+$/.test(a.name));
      assert(a.public_access_prevention === 'enforced' && a.uniform_bucket_level_access === true);
      assert(a.versioning.length === 1 && a.versioning[0].enabled === true);
      assert(a.force_destroy === false && a.deletion_policy === 'PREVENT');
    });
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
      assert(a.project === c.project_id && a.disabled === disabled && a.workload_identity_pool_id === 'ixbalam-gh'));
    resources.set('google_iam_workload_identity_pool_provider.github', a => {
      assert(a.project === c.project_id && a.disabled === disabled && a.workload_identity_pool_id === 'ixbalam-gh');
      assert(a.workload_identity_pool_provider_id === 'ixbalam-live' && a.oidc.length === 1);
      assert(a.oidc[0].issuer_uri === 'https://token.actions.githubusercontent.com');
      assert([null, undefined, ''].includes(a.oidc[0].discovery_uri) && !a.oidc[0].jwks_json);
      assert(!a.aws?.length && !a.saml?.length && !a.x509?.length);
    });
  }
  return resources;
}

// Nunca publicar valores del plan, direcciones libres ni mensajes de los proveedores.
export function inspect(plan, root, cfg) {
  assert(plan.terraform_version === terraform && plan.format_version === '1.2');
  assert(plan.complete === true && plan.errored === false && typeof plan.applyable === 'boolean');
  for (const key of ['resource_drift', 'deferred_changes', 'action_invocations', 'deferred_action_invocations']) {
    if (key === 'resource_drift' && root === 'admin' && key in plan) {
      // inspectAdmin exige equivalencia exacta y no-op del recurso en el plan.
      assert(Array.isArray(plan[key]));
    } else if (key in plan) assert.deepEqual(plan[key], []);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(plan.variables).map(([k, v]) => [k, v.value])), cfg.vars);
  if (root === 'admin') return inspectAdmin(plan, cfg);
  if (root === 'hosting') {
    assert(plan.variables.enable_deploy.value === false);
    const publication = plan.planned_values.outputs?.production_variables;
    if (publication !== undefined) assert(publication.value === null);
  }
  const expected = allowed(root, cfg);
  const activate = root === 'activation';
  if (activate) activationPolicy(expected, cfg);
  const summary = [];
  for (const resource of plan.resource_changes) {
    const { address, type, change, provider_name } = resource;
    assert(expected.has(address) && resource.mode === 'managed' && type === address.split('.')[0]);
    assert(!resource.module_address && !resource.deposed && !resource.previous_address && !change.importing);
    const beta = type.startsWith('google_firebase_');
    assert.equal(provider_name, 'registry.terraform.io/hashicorp/' + (beta ? 'google-beta' : 'google'));
    if (activate) {
      // Ninguna operación ordinaria obtiene permiso para actualizar o crear IAM.
      if (change.actions[0] !== 'no-op') summary.push(change.actions[0] + ' ' + address);
    } else {
      assert(change.actions.length === 1 && ['create', 'no-op'].includes(change.actions[0]));
    }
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
