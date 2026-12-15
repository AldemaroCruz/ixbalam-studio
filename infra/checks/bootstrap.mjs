import assert from 'node:assert/strict';

export const labels = Object.freeze({ firebase: 'enabled', workload: 'ixbalam-web' });
const known = v => v === false || (v && typeof v === 'object' && Object.values(v).every(known));

export function projectSnapshot(a, c, importing = false) {
  assert.equal(a.id, 'projects/' + c.project_id);
  assert.equal(a.project_id, c.project_id);
  assert.equal(a.number, c.project_number);
  assert.equal(a.name, 'Ixbalam Studio Web');
  assert.equal(a.billing_account, c.billing_account);
  assert.equal(a.folder_id, c.folder_id);
  assert(!a.org_id && !a.tags?.length);
  assert.equal(a.deletion_policy, 'PREVENT');
  assert(a.auto_create_network === false || (importing && a.auto_create_network === true));
  assert.deepEqual(a.effective_labels, labels);
  for (const item of [a.labels, a.terraform_labels]) {
    if (importing && (item == null || (Object.getPrototypeOf(item) === Object.prototype && !Object.keys(item).length))) continue;
    assert.deepEqual(item, labels);
  }
}

export function inspectProject(change, cfg) {
  const { before, after, importing, actions } = change;
  assert(known(change.after_unknown ?? {}));
  assert(actions.length === 1 && (actions[0] === 'no-op' || (importing && actions[0] === 'update')));
  if (importing) assert.deepEqual(importing, { id: cfg.project_id });
  projectSnapshot(before, cfg, Boolean(importing));
  projectSnapshot(after, cfg);
  if (actions[0] === 'no-op') return assert.deepEqual(before, after);
  // google 8.12.0 inicializa el indicador en true durante la importación.
  // Su ruta de actualización no toca redes. Las etiquetas efectivas deben coincidir.
  assert.equal(before.auto_create_network, true);
  assert.deepEqual({ ...before, auto_create_network: false, labels, terraform_labels: labels }, after);
}

export function inspectBucket(change, c) {
  const a = change.after;
  for (const key of ['name', 'project', 'location', 'public_access_prevention', 'uniform_bucket_level_access',
    'versioning', 'force_destroy', 'deletion_policy']) assert(known(change.after_unknown?.[key] ?? false));
  assert.equal(a.name, 'ixbalam-tf-' + c.project_number);
  assert(a.project === c.project_id && a.location === 'US-CENTRAL1');
  assert(a.public_access_prevention === 'enforced' && a.uniform_bucket_level_access === true);
  assert.deepEqual(a.versioning, [{ enabled: true }]);
  assert(a.force_destroy === false && a.deletion_policy === 'PREVENT');
  assert(!a.website?.length && !a.cors?.length && !a.lifecycle_rule?.length);
}
