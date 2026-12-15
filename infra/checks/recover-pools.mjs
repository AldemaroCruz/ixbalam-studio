import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { hash, terraform } from './plan.mjs';
import { adminResources, checkPoolSnapshot } from './admin.mjs';

const versions = [
  '35922d83a95411e0915f9398d5a71a56ee1626d68cf29d051a3b86345ff8eddb',
  '235aa68d4f5af6aa45a975c7aaf5fb7618c5578c4a9a7b936b6cd95faa79c2ce',
  '91611f0cebf7287766f218275b49045f9ae2f7b176c7d8910198dde56eeda0c8'
];

function ordered(state) {
  // El orden de las entradas indexadas y de sus referencias no es semántico.
  // No ordenar atributos, valores de recursos ni listas de configuración.
  const copy = structuredClone(state);
  const by = f => (a, b) => f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0;
  copy.resources.sort(by(r => JSON.stringify([r.module, r.mode, r.type, r.name])));
  for (const r of copy.resources) {
    r.instances.sort(by(i => JSON.stringify([i.index_key, i.deposed])));
    for (const i of r.instances) i.dependencies?.sort();
  }
  copy.check_results?.sort(by(r => r.config_addr));
  for (const r of copy.check_results ?? []) r.objects?.sort(by(o => o.object_addr));
  return copy;
}

export function checkHistory(states, cfg) {
  assert.equal(states.length, 3);
  const expected = adminResources(cfg);
  let reordered = false;
  for (const [index, key] of ['apply', 'plan'].entries()) {
    const before = structuredClone(states[index]);
    const next = states[index + 1];
    assert(before.version === 4 && before.terraform_version === terraform && before.lineage);
    assert(Number.isSafeInteger(before.serial) && before.serial > 0);
    const pools = before.resources.filter(r => r.type === 'google_iam_workload_identity_pool');
    assert.equal(pools.length, 1);
    const [pool] = pools;
    assert(!pool.module && pool.mode === 'managed' && pool.name === 'infra' && pool.instances.length === 2);
    assert.equal(pool.provider, 'provider["registry.terraform.io/hashicorp/google"]');
    const row = pool.instances.find(i => i.index_key === key);
    assert(row && !row.deposed && row.status === 'tainted');
    checkPoolSnapshot(row.attributes, expected.get(`google_iam_workload_identity_pool.infra["${key}"]`), true);
    delete row.status;
    before.serial++;
    if (!isDeepStrictEqual(next, before)) reordered = true;
    const a = ordered(before);
    const b = ordered(next);
    assert.equal(a.serial, b.serial);
    assert.deepEqual(a.check_results, b.check_results);
    assert.deepEqual(a.resources, b.resources);
    assert.deepEqual(a, b);
  }
  return reordered;
}

// Solo lecturas de las tres generaciones específicas que delimitan 49446790872.
export async function verifyRecovery(token, cfg, fetcher = fetch) {
  assert(cfg.direct && !cfg.vars.verified_web);
  const url = 'https://storage.googleapis.com/storage/v1/b/' + cfg.backend.bucket + '/o';
  const name = 'ixbalam/terraform/admin/default.tfstate';
  const key = encodeURIComponent(name);
  async function read(query) {
    const response = await fetcher(url + query, { headers: { authorization: 'Bearer ' + token },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200);
    return response.json();
  }
  const list = await read('?prefix=' + key + '&versions=true&fields=items(name,generation),nextPageToken');
  assert(!list.nextPageToken);
  const items = list.items.filter(i => i.name === name).slice(-3);
  assert.deepEqual(items.map(i => hash(i.generation)), versions);
  const states = [];
  for (const { generation } of items) {
    assert(/^[1-9][0-9]+$/.test(generation));
    states.push(await read('/' + key + '?alt=media&generation=' + generation));
  }
  const reordered = checkHistory(states, cfg);
  const current = await read('/' + key + '?fields=generation');
  assert.equal(current.generation, items[2].generation);
  console.log('Estado verificado · dos marcas y dos incrementos de serie · orden diferente=' + reordered);
}
