import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { digits } from './github.mjs';
import { labels, projectSnapshot } from './bootstrap.mjs';

const maxBytes = 32 * 1024 * 1024;
const scope = 'https://www.googleapis.com/auth/cloud-platform';

async function http(fetcher, url, options = {}) {
  const response = await fetcher(url, {
    ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000)
  });
  assert(response.status === 200);
  return response;
}

// Solo este proceso recibe los tokens de corta duración. No escribirlos en archivos de salida.
export async function exchange(env, cfg, fetcher = fetch) {
  const endpoint = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  assert(endpoint.protocol === 'https:' && endpoint.hostname.endsWith('.actions.githubusercontent.com'));
  assert(env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  const audience = '//iam.googleapis.com/' + cfg.provider;
  endpoint.searchParams.set('audience', 'https:' + audience);
  const oidc = await (await http(fetcher, endpoint, {
    headers: { authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN }
  })).json();
  assert(typeof oidc.value === 'string' && oidc.value);
  async function post(url, payload, headers = {}) {
    return (await http(fetcher, url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload)
    })).json();
  }
  const sts = await post('https://sts.googleapis.com/v1/token', {
    audience, scope, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
    requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
    subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: oidc.value
  });
  assert(typeof sts.access_token === 'string' && sts.access_token);
  // La confianza inicial es un principal WIF directo sin suplantación.
  if (cfg.direct === true) {
    assert(cfg.provider === `projects/${cfg.admin_number}/locations/global/workloadIdentityPools/ixbalam-seed/providers/github`);
    assert(!cfg.account && sts.token_type === 'Bearer' && sts.expires_in > 0 && sts.expires_in <= 3600);
    return sts.access_token;
  }
  const service = await post(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${cfg.account}:generateAccessToken`,
    { scope: [scope], lifetime: '1800s' }, { authorization: 'Bearer ' + sts.access_token });
  assert(typeof service.accessToken === 'string' && service.accessToken);
  return service.accessToken;
}

export function checkBucket(b, name, owner, plans) {
  assert(b.name === name && b.projectNumber === owner);
  assert(b.location === 'US-CENTRAL1');
  assert(b.iamConfiguration.uniformBucketLevelAccess.enabled === true);
  assert(b.iamConfiguration.publicAccessPrevention === 'enforced');
  if (!plans) return assert(b.versioning.enabled === true);
  assert(!b.versioning?.enabled && !b.retentionPolicy && !b.defaultEventBasedHold);
  assert(Number(b.softDeletePolicy?.retentionDurationSeconds ?? 0) === 0);
  const rules = b.lifecycle.rule;
  assert(rules.length === 1 && rules[0].action.type === 'Delete');
  assert.deepEqual(rules[0].condition, { age: 1 });
}

export function storage(token, cfg, req, fetcher = fetch) {
  const api = 'https://storage.googleapis.com';
  const bucket = '/storage/v1/b/' + cfg.plans_bucket;
  // Subruta del prefijo privado existente. El recibo y el job identifican la fase apex.
  const namespace = req.root === 'apex' ? 'hosting/apex' : req.root;
  const prefix = `ixbalam/v1/${namespace}/${req.planRun}/${req.attempt}/`;
  const headers = { authorization: 'Bearer ' + token };
  const get = url => http(fetcher, url, { headers });
  async function verify() {
    const { backend, stateOwner, admin_number, admin_id, plans_bucket } = cfg;
    const project = async (name, number) => {
      const p = await (await get('https://cloudresourcemanager.googleapis.com/v3/projects/' + number)).json();
      assert(p.name === 'projects/' + number && p.projectId === name && p.state === 'ACTIVE');
      return p;
    };
    await project(admin_id, admin_number);
    if (req.root === 'admin') {
      await verifyAdmin(token, cfg, fetcher);
      if (cfg.project_number) {
        await project(cfg.project_id, cfg.project_number);
        const name = 'ixbalam-tf-' + cfg.project_number;
        checkBucket(await (await get(api + '/storage/v1/b/' + name)).json(), name, cfg.project_number, false);
      }
    } else {
      const web = await project(cfg.project_id, cfg.project_number);
      if (req.root === 'bootstrap') {
        assert.equal(web.parent, 'folders/' + cfg.folder_id);
        assert.equal(web.displayName, 'Ixbalam Studio Web');
        assert.deepEqual(web.labels, labels);
        const bill = await (await get('https://cloudbilling.googleapis.com/v1/projects/' + cfg.project_id + '/billingInfo')).json();
        assert(bill.projectId === cfg.project_id && bill.billingEnabled === true);
        assert.equal(bill.billingAccountName, 'billingAccounts/' + cfg.billing_account);
      }
    }
    checkBucket(await (await get(api + bucket)).json(), plans_bucket, admin_number, true);
    const state = await (await get(api + '/storage/v1/b/' + backend.bucket)).json();
    checkBucket(state, backend.bucket, stateOwner, false);
  }

  async function bootstrapState(actions, complete = false) {
    assert(req.root === 'bootstrap' && cfg.backend.prefix === 'ixbalam/terraform/bootstrap');
    const base = api + '/storage/v1/b/' + cfg.backend.bucket + '/o';
    const key = cfg.backend.prefix + '/default.tfstate';
    const list = await (await get(base + '?fields=items(name,generation),nextPageToken')).json();
    const items = list.items ?? [];
    assert(!list.nextPageToken && items.length <= 1 && items.every(i => i.name === key && digits(i.generation)));
    const importing = actions.includes('import google_project.web');
    let resources = [];
    if (items.length) {
      const state = await (await get(base + '/' + encodeURIComponent(key) +
        '?alt=media&ifGenerationMatch=' + items[0].generation)).json();
      assert(state.version === 4 && Array.isArray(state.resources));
      resources = state.resources;
    }
    const projects = resources.filter(r => r.type === 'google_project');
    if (!complete && importing) return assert.equal(resources.length, 0);
    assert.equal(projects.length, 1);
    const [row] = projects;
    assert(!row.module && row.name === 'web' && row.mode === 'managed' && row.instances.length === 1);
    const [web] = row.instances;
    assert(!web.deposed && !web.status && web.index_key == null);
    projectSnapshot(web.attributes, cfg);
    if (complete) {
      const name = 'ixbalam-tf-' + cfg.project_number;
      checkBucket(await (await get(api + '/storage/v1/b/' + name)).json(), name, cfg.project_number, false);
      console.log('Estado remoto verificado · google_project.web y bucket web privados');
    }
  }

  function metadata(meta, name) {
    assert(meta.bucket === cfg.plans_bucket && meta.name === name && digits(meta.generation));
    assert(!meta.contentEncoding && Number(meta.size) > 0 && Number(meta.size) <= maxBytes);
    const created = Date.parse(meta.timeCreated);
    assert(Number.isSafeInteger(created));
    return { created, generation: meta.generation };
  }

  async function create(key, bytes) {
    assert(bytes.length > 0 && bytes.length <= maxBytes);
    const name = prefix + key;
    const params = new URLSearchParams({ name, uploadType: 'media', ifGenerationMatch: '0' });
    const response = await http(fetcher, `${api}/upload${bucket}/o?${params}`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream' }, body: bytes
    });
    const result = await response.json();
    assert(Number(result.size) === bytes.length);
    return metadata(result, name);
  }

  async function read(key, expected) {
    const name = prefix + key;
    const url = api + bucket + '/o/' + encodeURIComponent(name);
    const meta = await (await get(url)).json();
    const info = metadata(meta, name);
    if (expected) assert(info.generation === expected);
    const query = new URLSearchParams({ alt: 'media', generation: info.generation, ifGenerationMatch: info.generation });
    const response = await get(url + '?' + query);
    assert(response.headers.get('x-goog-generation') === info.generation);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert(bytes.length === Number(meta.size));
    return { ...info, bytes };
  }

  if (req.operation === 'plan') {
    return { verify, bootstrapState, save: bytes => create('plan.bin', bytes),
      seal: record => create('receipt.json', Buffer.from(JSON.stringify(record))) };
  }
  return {
    verify, bootstrapState,
    async load() {
      const record = JSON.parse((await read('receipt.json')).bytes.toString('utf8'));
      const binary = await read('plan.bin', req.generation);
      return { record, ...binary };
    },
    // El único intento que recibe HTTP 200 puede llegar a terraform apply.
    reserve: () => create('used', Buffer.from(req.run))
  };
}

// Consultar solo los permisos de las altas WIF verificadas. Reintentar únicamente
// la lectura durante la propagación de IAM, antes de reservar el plan.
export async function checkPoolAccess(token, cfg, actions, fetcher = fetch, wait = sleep) {
  assert(cfg.direct && digits(cfg.admin_number) && !cfg.vars.verified_web);
  const permissions = [];
  for (const [address, resource] of [
    ['infra', 'workloadIdentityPools'], ['github', 'workloadIdentityPoolProviders']
  ]) {
    const type = 'google_iam_workload_identity_pool' + (address === 'github' ? '_provider' : '');
    if (actions.some(a => a.startsWith('create ' + type + '.' + address + '['))) {
      permissions.push('iam.' + resource + '.create', 'iam.' + resource + '.get');
    }
  }
  if (!permissions.length) return;
  const url = 'https://cloudresourcemanager.googleapis.com/v3/projects/' + cfg.admin_number + ':testIamPermissions';
  for (let attempt = 0; attempt < 7; attempt++) {
    if (attempt) await wait(15_000);
    const result = await (await http(fetcher, url, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ permissions })
    })).json();
    const granted = result.permissions ?? [];
    assert(Array.isArray(granted));
    if (permissions.every(p => granted.includes(p))) return;
  }
  throw new Error('Faltan permisos de creación o lectura de la federación de infraestructura.');
}

export async function checkAccountAccess(token, cfg, fetcher = fetch, wait = sleep) {
  const project = cfg.project_id;
  assert(/^ixbalam-studio(?:-[a-z0-9-]+)?$/.test(project) && typeof cfg.vars.enable_deploy === 'boolean');
  const permissions = ['iam.serviceAccounts.get',
    cfg.vars.enable_deploy ? 'iam.serviceAccounts.enable' : 'iam.serviceAccounts.disable'];
  if (cfg.vars.enable_deploy) permissions.push('iam.serviceAccounts.getIamPolicy');
  const url = 'https://iam.googleapis.com/v1/projects/' + project +
    '/serviceAccounts/ixbalam-hosting@' + project + '.iam.gserviceaccount.com:testIamPermissions';
  for (let attempt = 0; attempt < 7; attempt++) {
    if (attempt) await wait(15_000);
    const data = await (await http(fetcher, url, {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ permissions })
    })).json();
    if (Array.isArray(data.permissions) && permissions.every(p => data.permissions.includes(p))) return;
  }
  throw new Error('No se verificó acceso a la cuenta de Hosting.');
}

async function verifyAdmin(token, cfg, fetcher) {
  const headers = { authorization: 'Bearer ' + token };
  const project = await (await http(fetcher,
    'https://cloudresourcemanager.googleapis.com/v3/projects/' + cfg.admin_number, { headers })).json();
  assert(project.name === 'projects/' + cfg.admin_number && project.projectId === cfg.admin_id && project.state === 'ACTIVE');
  const billing = await (await http(fetcher,
    'https://cloudbilling.googleapis.com/v1/projects/' + cfg.admin_id + '/billingInfo', { headers })).json();
  assert(billing.projectId === cfg.admin_id && billing.billingEnabled === true);
  assert(billing.billingAccountName === 'billingAccounts/' + cfg.billing_account);
}

// Solo el arranque explícito de los dos almacenes previos a Terraform. Sin PATCH,
// borrado, adopción de buckets ni reintentos automáticos ante una respuesta incierta.
export async function seedStorage(token, cfg, verify, fetcher = fetch) {
  assert(cfg.direct && !cfg.project_number && !cfg.project_id);
  const headers = { authorization: 'Bearer ' + token };
  const url = 'https://storage.googleapis.com/storage/v1/b';
  const names = ['ixbalam-seed-tf-' + cfg.admin_number, 'ixbalam-seed-plans-' + cfg.admin_number];
  assert.deepEqual([cfg.backend.bucket, cfg.plans_bucket], names);
  const path = name => url + '/' + name;
  await verifyAdmin(token, cfg, fetcher);
  for (const name of names) {
    const result = await fetcher(path(name), {
      headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000)
    });
    assert(result.status === 404);
  }
  for (const [index, name] of names.entries()) {
    const plans = index === 1;
    const body = {
      name, location: 'US-CENTRAL1', storageClass: 'STANDARD',
      iamConfiguration: { uniformBucketLevelAccess: { enabled: true }, publicAccessPrevention: 'enforced' },
      versioning: { enabled: !plans },
      ...(plans ? { softDeletePolicy: { retentionDurationSeconds: '0' },
        lifecycle: { rule: [{ action: { type: 'Delete' }, condition: { age: 1 } }] } } : {})
    };
    await verify();
    await verifyAdmin(token, cfg, fetcher);
    await http(fetcher, url + '?project=' + cfg.admin_id, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const bucket = await (await http(fetcher, path(name), { headers })).json();
    checkBucket(bucket, name, cfg.admin_number, plans);
  }
}
