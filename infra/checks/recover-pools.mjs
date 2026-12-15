import assert from 'node:assert/strict';
import { hash, terraform } from './plan.mjs';
import { adminResources, checkPoolSnapshot } from './admin.mjs';

// Solo la generación que dejó 49444082195. Ninguna ruta acepta direcciones del operador.
const expected = '35922d83a95411e0915f9398d5a71a56ee1626d68cf29d051a3b86345ff8eddb';
const keys = ['apply', 'plan'];
const address = k => `google_iam_workload_identity_pool.infra["${k}"]`;
const actions = keys.map(k => 'untaint ' + address(k));

export function inspectState(state, cfg, done) {
  assert(state.version === 4 && state.terraform_version === terraform && state.lineage);
  assert(Number.isSafeInteger(state.serial) && state.serial > 0);
  const pools = state.resources.filter(r => r.type === 'google_iam_workload_identity_pool');
  assert.equal(pools.length, 1);
  const [pool] = pools;
  assert(!pool.module && pool.mode === 'managed' && pool.name === 'infra');
  assert.equal(pool.provider, 'provider["registry.terraform.io/hashicorp/google"]');
  assert.equal(pool.instances.length, 2);
  const resources = adminResources(cfg);
  for (const [i, key] of keys.entries()) {
    const instance = pool.instances.find(x => x.index_key === key);
    assert(instance && !instance.deposed);
    assert.equal(instance.status, i < done ? undefined : 'tainted');
    checkPoolSnapshot(instance.attributes, resources.get(address(key)), true);
  }
  for (const resource of state.resources) {
    if (resource !== pool) assert(resource.instances.every(i => !i.status && !i.deposed));
  }
}

// Se verifica el estado en la memoria del runner. El plan de conciliación solo
// incluye huellas y las dos acciones fijas. Nunca se genera un plan de reemplazo.
export async function prepareRecovery(token, cfg, fetcher = fetch) {
  assert(cfg.direct && !cfg.vars.verified_web && !cfg.project_number && !cfg.project_id);
  const url = 'https://storage.googleapis.com/storage/v1/b/' + cfg.backend.bucket + '/o/' +
    encodeURIComponent('ixbalam/terraform/admin/default.tfstate');
  async function read(uri) {
    const result = await fetcher(uri, { headers: { authorization: 'Bearer ' + token },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    assert.equal(result.status, 200);
    return result.json();
  }
  async function snapshot(done) {
    const { generation } = await read(url + '?fields=generation');
    assert(/^[1-9][0-9]+$/.test(generation));
    if (!done) assert.equal(hash(generation), expected);
    const state = await read(url + '?alt=media&ifGenerationMatch=' + generation);
    inspectState(state, cfg, done);
    return { generation, state };
  }
  async function live(key) {
    const name = `projects/${cfg.admin_number}/locations/global/workloadIdentityPools/ixbalam-infra-${key}`;
    const pool = 'https://iam.googleapis.com/v1/' + name;
    assert.deepEqual(await read(pool), { name, state: 'ACTIVE' });
    assert.deepEqual(await read(pool + ':listAttestationRules'), {});
    assert.deepEqual(await read(pool + '/providers'), {});
  }
  for (const k of keys) await live(k);
  const start = await snapshot(0);
  const bytes = Buffer.from(JSON.stringify({ recovery: 49444082195, generation: expected,
    state: hash(JSON.stringify(start.state)), actions }));
  async function execute(approved, tf, verify) {
    assert(bytes.equals(approved));
    let before = start;
    for (const [i, key] of keys.entries()) {
      await verify();
      await live(key);
      assert.deepEqual(await snapshot(i), before);
      tf.untaintPool(key);
      const after = await snapshot(i + 1);
      assert.notEqual(after.generation, before.generation);
      const copy = structuredClone(before.state);
      copy.serial++;
      const pool = copy.resources.find(r => r.type === 'google_iam_workload_identity_pool');
      delete pool.instances.find(x => x.index_key === key).status;
      assert.deepEqual(after.state, copy);
      before = after;
    }
  }
  return { bytes, actions, execute };
}
