import assert from 'node:assert/strict';

export const apexSite = 'ixbalam-studio-1496864160';
const address = 'google_firebase_hosting_custom_domain.apex[0]';
const provider = 'registry.terraform.io/hashicorp/google-beta';
const domain = 'ixbalam.studio';

// Se permiten campos generados por Firebase, nunca destinos o políticas desconocidos.
function known(value) {
  return value === false || (value !== null && typeof value === 'object' && Object.values(value).every(known));
}

// El etag identifica la política compartida. Las concesiones temporales y su
// retirada lo renuevan aunque el miembro del publicador permanezca idéntico.
function checkPolicyReadback(plan) {
  const remaining = new Set(['google_project_iam_member.hosting[0]', 'google_service_account_iam_member.federated[0]']);
  for (const r of plan.resource_drift ?? []) {
    assert(remaining.delete(r.address));
    const row = plan.resource_changes.find(item => item.address === r.address);
    assert(r.mode === 'managed' && r.type === row.type && r.provider_name === row.provider_name);
    assert(!r.module_address && !r.previous_address && !r.deposed);
    assert(!r.change.importing && !r.change.replace_paths?.length);
    assert.deepEqual(r.change.actions, ['update']);
    assert.deepEqual(row.change.actions, ['no-op']);
    assert.deepEqual(r.change.after, row.change.before);
    const { before, after } = r.change;
    for (const x of [before, after]) assert(typeof x.etag === 'string' && x.etag.length > 0);
    assert.notEqual(before.etag, after.etag);
    assert.deepEqual({ ...before, etag: after.etag }, after);
  }
}

// Revalidar justo antes de reservar el plan. Ningún fallo de acceso ni un
// 404 genérico acredita que la asociación esté libre.
export async function checkApexAbsent(token, cfg, fetcher = fetch) {
  assert(cfg.project_id === apexSite && /^[1-9][0-9]*$/.test(cfg.project_number));
  const path = 'projects/' + cfg.project_number + '/sites/' + apexSite + '/customDomains/' + domain;
  const res = await fetcher('https://firebasehosting.googleapis.com/v1beta1/' + path, {
    method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { authorization: 'Bearer ' + token, 'x-goog-user-project': apexSite }
  });
  assert.equal(res.status, 404);
  const { error } = await res.json();
  assert(error.code === 404 && error.status === 'NOT_FOUND' &&
    error.details?.some(d => d.reason === 'CD_NOT_FOUND'));
}

export function inspectApex(plan, cfg) {
  checkPolicyReadback(plan);
  assert.equal(cfg.project_id, apexSite);
  assert(cfg.vars.enable_apex === true && cfg.vars.enable_deploy === true);
  assert.equal(cfg.backend.prefix, 'ixbalam/terraform/hosting');
  assert.equal(cfg.backend.bucket, 'ixbalam-tf-' + cfg.project_number);
  const rows = plan.resource_changes;
  const matches = rows.filter(r => r.address === address);
  assert.equal(matches.length, 1);
  const [row] = matches;
  assert(row.mode === 'managed' && row.type === 'google_firebase_hosting_custom_domain');
  assert(row.name === 'apex' && row.index === 0 && row.provider_name === provider);
  assert(!row.module_address && !row.previous_address && !row.deposed);
  const c = row.change;
  assert(!c.importing && !c.replace_paths?.length);
  const creating = c.actions[0] === 'create';
  assert.deepEqual(c.actions, [creating ? 'create' : 'no-op']);
  const a = c.after;
  assert.equal(a.custom_domain, domain);
  assert(a.project === apexSite && a.site_id === apexSite);
  assert(a.deletion_policy === 'PREVENT' && a.wait_dns_verification === false);
  assert([undefined, null, ''].includes(a.redirect_target));
  for (const key of ['custom_domain', 'site_id', 'project', 'deletion_policy', 'wait_dns_verification', 'redirect_target']) {
    assert(known(c.after_unknown?.[key] ?? false));
  }
  if (creating) {
    assert.equal(c.before, null);
    assert(plan.applyable === true && [undefined, null, ''].includes(a.cert_preference));
  } else {
    assert.deepEqual(c.before, a);
    assert(known(c.after_unknown ?? {}));
    assert.equal(a.id, 'projects/' + apexSite + '/sites/' + apexSite + '/customDomains/' + domain);
  }
  const others = rows.filter(r => r.address !== address);
  for (const r of others) assert.deepEqual(r.change.actions, ['no-op']);
  assert.deepEqual(Object.keys(plan.planned_values.outputs), ['production_variables']);
  assert.deepEqual(Object.keys(plan.output_changes), ['production_variables']);
  for (const [name, change] of Object.entries(plan.output_changes)) {
    assert.equal(name, 'production_variables');
    assert.deepEqual(change.actions, ['no-op']);
    assert.deepEqual(change.before, change.after);
    assert.deepEqual(change.after, plan.planned_values.outputs.production_variables.value);
    assert(known(change.after_unknown ?? false));
  }
  return { hosting: { ...plan, resource_drift: [], resource_changes: others }, actions: creating ? ['create ' + address] : [] };
}
