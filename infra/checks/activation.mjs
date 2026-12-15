// Única transición autorizada de un hosting ya creado a una identidad de publicación activa.
import assert from 'node:assert/strict';

const service = 'google_service_account.release';
const pool = 'google_iam_workload_identity_pool.github';
const provider = 'google_iam_workload_identity_pool_provider.github';
const federated = 'google_service_account_iam_member.federated[0]';
const assignment = 'google_project_iam_member.hosting[0]';

export const condition = [
  "assertion.repository_owner_id == '25622607'",
  "assertion.repository_id == '1496864160'",
  "assertion.repository == 'AldemaroCruz/ixbalam-studio'",
  "assertion.actor_id == '25622607'",
  "assertion.run_attempt == '1'",
  "assertion.ref_type == 'branch'",
  "assertion.ref == 'refs/heads/main'",
  "assertion.environment == 'production'",
  "assertion.event_name == 'workflow_dispatch'",
  "assertion.workflow_ref == 'AldemaroCruz/ixbalam-studio/.github/workflows/ixbalam.yml@refs/heads/main'",
  'assertion.workflow_sha == assertion.sha',
  "assertion.runner_environment == 'github-hosted'"
].join(' && ');

export const mapping = Object.freeze({
  'google.subject': 'assertion.repository_id',
  'attribute.repository_id': 'assertion.repository_id',
  'attribute.owner_id': 'assertion.repository_owner_id',
  'attribute.ref': 'assertion.ref',
  'attribute.environment': 'assertion.environment',
  'attribute.event': 'assertion.event_name',
  'attribute.workflow': 'assertion.workflow_ref',
  'attribute.runner': 'assertion.runner_environment'
});

function release(cfg) {
  const email = 'ixbalam-hosting@' + cfg.project_id + '.iam.gserviceaccount.com';
  const poolName = 'projects/' + cfg.project_number + '/locations/global/workloadIdentityPools/ixbalam-gh';
  return { email, poolName, identity: 'projects/' + cfg.project_id + '/serviceAccounts/' + email,
    role: 'projects/' + cfg.project_id + '/roles/ixbalamHostingRelease' };
}

export function activationPolicy(expected, cfg) {
  const { identity, email, poolName, role } = release(cfg);
  expected.set(federated, a => {
    assert(a.service_account_id === identity && a.role === 'roles/iam.workloadIdentityUser');
    assert(a.member === 'principalSet://iam.googleapis.com/' + poolName + '/attribute.repository_id/1496864160');
    assert.deepEqual(a.condition ?? [], []);
  });
  expected.set(assignment, a => {
    assert(a.project === cfg.project_id && a.role === role && a.member === 'serviceAccount:' + email);
    assert.deepEqual(a.condition ?? [], []);
  });
}

function hasUnknown(value) {
  if (value && typeof value === 'object') return Object.values(value).some(hasUnknown);
  return value !== false;
}

export function checkActivation(plan, cfg) {
  const { email, poolName, identity, role } = release(cfg);
  assert(cfg.vars.enable_deploy === true && plan.variables.enable_deploy.value === true);
  const byName = new Map(plan.resource_changes.map(r => [r.address, r.change]));
  const oidc = byName.get(provider).after;
  assert.deepEqual(oidc.attribute_mapping, mapping);
  assert.equal(oidc.attribute_condition, condition);
  assert.deepEqual(oidc.oidc[0].allowed_audiences ?? [], []);
  assert([null, undefined, ''].includes(oidc.oidc[0].discovery_uri));
  assert(!oidc.oidc[0].jwks_json && !oidc.aws?.length && !oidc.saml?.length && !oidc.x509?.length);
  assert.equal(oidc.name, poolName + '/providers/ixbalam-live');
  assert.equal(byName.get(pool).after.name, poolName);
  const account = byName.get(service).after;
  assert(account.email === email && account.name === identity);
  const custom = byName.get('google_project_iam_custom_role.release').after;
  assert(custom.name === role && custom.stage === 'GA' && !custom.deleted);
  assert.deepEqual(plan.planned_values.outputs.production_variables.value, {
    GCP_DEPLOY_SERVICE_ACCOUNT: email,
    GCP_WORKLOAD_IDENTITY_PROVIDER: oidc.name,
    FIREBASE_SITE_ID: cfg.project_id
  });
  // Permitir un plan completamente vacío para comprobar una activación previa.
  const empty = [...byName.values()].every(c => c.actions.length === 1 && c.actions[0] === 'no-op');
  for (const [address, change] of byName) {
    const update = [service, pool, provider].includes(address);
    const create = [federated, assignment].includes(address);
    const op = empty ? 'no-op' : update ? 'update' : create ? 'create' : 'no-op';
    assert.deepEqual(change.actions, [op]);
    assert(!change.replace_paths?.length);
    if (op === 'update') {
      assert(change.before.disabled === true && change.after.disabled === false);
      assert.deepEqual({ ...change.before, disabled: false }, change.after);
      assert(!hasUnknown(change.after_unknown ?? {}));
    } else if (op === 'create') {
      assert.equal(change.before, null);
      for (const [field, unknown] of Object.entries(change.after_unknown ?? {})) {
        if (field === 'id' || field === 'etag') continue;
        assert(!hasUnknown(unknown));
      }
    } else {
      assert.deepEqual(change.before, change.after);
      assert(!hasUnknown(change.after_unknown ?? {}));
    }
  }
}
