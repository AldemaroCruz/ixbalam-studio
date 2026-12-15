// Datos para pruebas sin red. Los comandos de Terraform y el intercambio de identidad son dobles.
import assert from 'node:assert/strict';
import { repo, github } from './github.mjs';
import { storage } from './google.mjs';
import { hash, targetHash, terraform } from './plan.mjs';
import { lockfile } from './terraform.mjs';
import { operate } from './operate.mjs';
import { condition, mapping } from './activation.mjs';

export const sha = 'b'.repeat(40);
const ref = 'refs/heads/main';
const ciPath = '.github/workflows/ixbalam.yml';
const infraPath = '.github/workflows/infra.yml';
const now = Date.UTC(2026, 0, 1);
const repository = { id: 1496864160, full_name: repo, owner: { id: 25622607 }, default_branch: 'main', fork: false };
const config = {
  admin_id: 'ixbalam-admin-example', admin_number: '111', admin_bucket: 'ixbalam-admin-tf-111',
  plans_bucket: 'ixbalam-plans-111', project_id: 'ixbalam-studio-example'
};
const identity = {
  GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: String(repository.id), GITHUB_ACTOR_ID: '13',
  GITHUB_REPOSITORY_OWNER_ID: String(repository.owner.id), GITHUB_REF_TYPE: 'branch',
  GITHUB_REF: ref, GITHUB_WORKFLOW_REF: `${repo}/${infraPath}@${ref}`, GITHUB_WORKFLOW_SHA: sha,
  GITHUB_SHA: sha, IXBALAM_INFRA_ENABLED: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GH_TOKEN: 'mock'
};

function run(id, name, path, event, run_attempt) {
  return {
    id, name, path, event, run_attempt, run_number: id, workflow_id: id, check_suite_id: 89,
    repository, head_repository: repository, head_branch: 'main', head_sha: sha,
    status: 'completed', conclusion: 'success', created_at: new Date(now - 1000).toISOString()
  };
}
function jobs(run, names, count) {
  return names.map((name, i) => ({
    id: run.id + i, name, run_id: run.id, run_attempt: run.run_attempt, head_branch: 'main',
    head_sha: sha, workflow_name: run.name, status: 'completed', steps: i < count ? [{ conclusion: 'success' }] : [], conclusion: i < count ? 'success' : 'skipped',
    check_run_url: `https://api.github.com/repos/${repo}/check-runs/${run.id + i}`
  }));
}

function gitData(root) {
  const push = run(10, 'Ixbalam Studio', ciPath, 'push', 2);
  const planRun = run(20, 'Ixbalam Terraform', infraPath, 'workflow_dispatch', 1);
  const rule = { ruleset_id: 29520048, ruleset_source: repo, ruleset_source_type: 'Repository' };
  const protection = [{ type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { id: 14 } }] }];
  const env = name => ({
    name, id: 7, can_admins_bypass: false, deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    protection_rules: protection
  });
  const policies = { total_count: 1, branch_policies: [{ id: 99, name: 'main', type: 'branch' }] };
  return structuredClone({
    '': repository,
    '/environments/infra-plan': env('infra-plan'), '/environments/infra-apply': env('infra-apply'),
    '/environments/infra-plan/deployment-branch-policies': policies,
    '/environments/infra-apply/deployment-branch-policies': policies,
    '/actions/workflows/ixbalam.yml/runs': { total_count: 1, workflow_runs: [push] },
    '/actions/runs/10': push,
    '/actions/runs/10/attempts/2/jobs': { total_count: 5, jobs: jobs(push, [
      'Validar el sitio', 'Secretos y seguridad del workflow', 'Security Gate',
      'Verificar restricciones de production', 'Publicar el commit verificado'
    ], 3) },
    '/check-runs/12': {
      id: 12, name: 'Security Gate', app: { id: 15368 }, head_sha: sha,
      check_suite: { id: 89 }, details_url: `https://github.com/${repo}/actions/runs/10/job/12`,
      status: 'completed', conclusion: 'success'
    },
    '/branches/main': { name: 'main', protected: true, commit: { sha } },
    '/rules/branches/main': [
      { ...rule, type: 'pull_request' }, { ...rule, type: 'required_status_checks', parameters: {
        strict_required_status_checks_policy: true, required_status_checks: [{ context: 'Security Gate', integration_id: 15368 }]
      } }
    ],
    '/actions/runs/20': planRun,
    '/actions/workflows/infra.yml': { id: 20, path: infraPath, state: 'active' },
    '/actions/runs/20/attempts/1/jobs': { total_count: 3, jobs: jobs(planRun, ['Preflight', `Plan ${root}`, `Apply ${root}`], 2) }
  });
}

export function model(root, vars) {
  const changes = [];
  const project = vars.project_id;
  function add(address, after, after_unknown = {}) {
    const type = address.split('.')[0];
    const beta = type.startsWith('google_firebase_');
    changes.push({ address, type, mode: 'managed',
      provider_name: 'registry.terraform.io/hashicorp/' + (beta ? 'google-beta' : 'google'),
      change: { actions: ['create'], before: null, after, after_unknown } });
  }
  const bootstrap = root === 'bootstrap';
  if (bootstrap) {
    const labels = { firebase: 'enabled', workload: 'ixbalam-web' };
    const view = { id: 'projects/' + project, name: 'Ixbalam Studio Web', project_id: project, number: vars.project_number,
      folder_id: vars.folder_id, billing_account: vars.billing_account, labels, effective_labels: labels, terraform_labels: labels,
      auto_create_network: false, deletion_policy: 'PREVENT' };
    add('google_project.web', view);
    Object.assign(changes[0].change, { actions: ['update'], importing: { id: project },
      before: { ...structuredClone(view), auto_create_network: true, labels: null, terraform_labels: {} } });
    add('google_storage_bucket.state', { project, location: vars.state_location, public_access_prevention: 'enforced',
      uniform_bucket_level_access: true, versioning: [{ enabled: true }], force_destroy: false, deletion_policy: 'PREVENT'
    });
    changes[1].change.after.name = 'ixbalam-tf-' + vars.project_number;
  } else {
    add('google_firebase_project.web', { project });
    add('google_firebase_hosting_site.landing', { project, site_id: project, deletion_policy: 'PREVENT' });
    add('google_service_account.release', { project, account_id: 'ixbalam-hosting', disabled: true });
    add('google_project_iam_custom_role.release', { project, role_id: 'ixbalamHostingRelease',
      permissions: ['firebasehosting.sites.get', 'firebasehosting.sites.update'] });
    const pool = { project: vars.project_number, disabled: true, workload_identity_pool_id: 'ixbalam-gh' };
    add('google_iam_workload_identity_pool.github', pool);
    add('google_iam_workload_identity_pool_provider.github', { ...pool,
      attribute_condition: condition, attribute_mapping: { ...mapping },
      workload_identity_pool_provider_id: 'ixbalam-live', oidc: [{ issuer_uri: 'https://token.actions.githubusercontent.com' }] });
  }
  const apis = bootstrap ? ['cloudresourcemanager', 'serviceusage', 'storage']
    : ['iam', 'iamcredentials', 'sts', 'firebase', 'firebasehosting'];
  for (const api of apis) {
    const service = api + '.googleapis.com';
    add(`google_project_service.${bootstrap ? 'initial' : 'web'}["${service}"]`, { project, service, disable_on_destroy: false });
  }
  return {
    format_version: '1.2', terraform_version: terraform, complete: true, errored: false, applyable: true,
    variables: Object.fromEntries(Object.entries(vars).map(([k, value]) => [k, { value }])),
    resource_changes: changes, planned_values: { outputs: {} }
  };
}

export function scenario(root = 'hosting') {
  const gh = gitData(root);
  const admin = root === 'admin';
  const objects = new Map();
  const trace = [];
  const data = admin ? { admin_id: config.admin_id, admin_number: '111', project_id: '', project_number: '',
    billing_account: '000000-000000-000000' } : { ...config, ...(root === 'bootstrap' ?
    { billing_account: '000000-000000-000000', state_location: 'US-CENTRAL1', folder_id: '333', project_number: '222' } : { project_number: '222' }) };
  const bytes = Buffer.from('simulación de plan');
  const settings = { gh, trace, data, objects, time: now, checkout: sha, bytes };
  const path = `ixbalam/v1/${root === 'apex' ? 'hosting/apex' : root}/20/1/`;
  const get = github('mock', async url => {
    const key = new URL(url).pathname.slice(('/repos/' + repo).length);
    trace.push(key);
    settings.onRead?.(key);
    if (key === settings.deny) return new Response('', { status: settings.status });
    if (key === '/actions/workflows/ixbalam.yml/runs') {
      const query = new URL(url).searchParams;
      assert.equal(query.get('head_sha'), sha);
      assert.equal(query.get('event'), 'push');
      assert.equal(query.get('branch'), 'main');
      assert(!query.has('status'));
    }
    assert(key in gh);
    return Response.json(gh[key]);
  });
  async function cloud(input, opts) {
    const { pathname, searchParams: q } = new URL(input);
    if (settings.cloudError) return new Response('', { status: settings.cloudError });
    if (pathname.endsWith('/billingInfo')) return Response.json({
      projectId: admin ? config.admin_id : config.project_id, billingAccountName: 'billingAccounts/' + data.billing_account,
      billingEnabled: true, ...settings.billing });
    const plansBucket = admin ? 'ixbalam-seed-plans-111' : config.plans_bucket;
    if (pathname.startsWith('/v3/projects/')) return Response.json({
      name: pathname.slice(4), projectId: pathname.endsWith('/111') ? config.admin_id : data.project_id, state: 'ACTIVE',
      parent: 'folders/333', displayName: 'Ixbalam Studio Web', labels: { firebase: 'enabled', workload: 'ixbalam-web' },
      ...(!pathname.endsWith('/111') && settings.web)
    });
    if (pathname.startsWith('/storage/v1/b/' + config.admin_bucket + '/o')) {
      const key = 'ixbalam/terraform/bootstrap/default.tfstate';
      if (!q.has('alt')) return Response.json({ items: settings.state ? [{ name: key, generation: '99' }] : [] });
      assert.equal(q.get('ifGenerationMatch'), '99');
      return Response.json({ version: 4, resources: [{ mode: 'managed', name: 'web', type: 'google_project',
        instances: [{ attributes: settings.state }] }] });
    }
    if (opts.method === 'POST') {
      assert.equal(q.get('ifGenerationMatch'), '0');
      const name = q.get('name');
      assert(name.startsWith(path));
      const key = name.slice(path.length);
      trace.push('create:' + key);
      if (objects.has(key)) return new Response('', { status: 412 });
      const meta = { name, bucket: plansBucket, timeCreated: new Date(settings.time).toISOString(),
        generation: String(100 + objects.size), size: String(opts.body.length) };
      objects.set(key, { meta, bytes: Buffer.from(opts.body) });
      if (key === 'used') settings.afterReserve?.();
      return Response.json(meta);
    }
    if (pathname.includes('/o/')) {
      const name = decodeURIComponent(pathname.split('/o/')[1]);
      const obj = objects.get(name.slice(path.length));
      if (!obj) return new Response('', { status: 404 });
      assert.equal(obj.meta.name, name);
      if (!q.has('alt')) return Response.json(obj.meta);
      assert.equal(q.get('generation'), obj.meta.generation);
      assert.equal(q.get('ifGenerationMatch'), obj.meta.generation);
      return new Response(obj.bytes, { headers: { 'x-goog-generation': obj.meta.generation } });
    }
    const name = pathname.split('/').at(-1);
    const buckets = admin ? [plansBucket, 'ixbalam-seed-tf-111', 'ixbalam-tf-222'] :
      [plansBucket, 'ixbalam-tf-222', config.admin_bucket];
    assert(buckets.includes(name));
    return Response.json({
      name, location: 'US-CENTRAL1', projectNumber: name === 'ixbalam-tf-222' ? '222' : '111',
      iamConfiguration: { uniformBucketLevelAccess: { enabled: true }, publicAccessPrevention: 'enforced' },
      versioning: { enabled: name !== plansBucket }, lifecycle: { rule: [{ action: { type: 'Delete' }, condition: { age: 1 } }] },
      ...settings.bucketOverrides
    });
  }
  settings.invoke = (operation = 'plan', options = {}) => {
    const run = options.run ?? (operation === 'plan' ? '20' : '30');
    const env = { ...identity, GITHUB_RUN_ID: run, GITHUB_JOB: operation,
      IXBALAM_TARGET_SHA256: targetHash(data), IXBALAM_CONFIG: JSON.stringify(data), ...options.env };
    const inputs = { sha, operation, root, ...(operation === 'apply' ?
      { plan_run: '20', plan_attempt: '1', generation: '100', sha256: hash(bytes) } : {}), ...options.inputs };
    const event = { repository: structuredClone(repository), ref, inputs, ...options.event };
    gh[`/actions/runs/${run}/approvals`] = options.reviews ?? [{
      state: 'approved', user: { id: 14 }, comment: 'sha256=' + inputs.sha256, environments: [{ name: 'infra-apply', id: 7 }]
    }];
    const io = {
      get: () => get, now: () => settings.time, checkout: () => settings.checkout, lockfile,
      exchange: async (_, cfg) => {
        assert(trace.includes('/branches/main') && (operation === 'seed' ? !trace.includes('install') : trace.includes('install')));
        if (admin) assert(cfg.direct === true && !cfg.account);
        else assert(cfg.account.startsWith('ixbalam-infra-' + operation + '@'));
        trace.push('exchange');
        return 'mock';
      },
      seedStorage: async () => { trace.push('seed'); },
      checkPoolAccess: async () => { trace.push('permissions'); settings.onPermissions?.(); },
      checkAccountAccess: async () => { trace.push('account'); settings.onPermissions?.(); },
      checkApexAbsent: async () => { trace.push('check-apex'); settings.onApexRead?.(); },
      storage: (...args) => storage(...args, cloud),
      workspace: directory => ({
        install() { trace.push('install'); settings.afterInstall?.(); },
        init(token, cfg) {
          assert.equal(directory, ['activation', 'apex'].includes(root) ? 'hosting' : root);
          assert.equal(cfg.backend.prefix, 'ixbalam/terraform/' + directory);
          if (!admin && root !== 'bootstrap') assert.equal(cfg.vars.enable_deploy, ['activation', 'apex'].includes(root));
          trace.push('init'); settings.afterInit?.(); },
        show(binary) {
          trace.push('show');
          assert(binary.equals(bytes));
          if (admin) return settings.adminPlan();
          const vars = root === 'bootstrap'
            ? { project_id: data.project_id, billing_account: data.billing_account, state_location: data.state_location,
              folder_id: data.folder_id, project_number: data.project_number }
            : { project_id: data.project_id, project_number: data.project_number, enable_deploy: false, enable_apex: root === 'apex' };
          const plan = model(root, vars);
          settings.editPlan?.(plan);
          if (root === 'bootstrap') settings.project = plan.resource_changes[0].change.after;
          return plan;
        },
        plan() { trace.push('plan'); return bytes; },
        apply(binary) { trace.push('apply'); assert(binary.equals(bytes)); settings.state = settings.project; settings.onApply?.(); },
        dispose() { trace.push('dispose'); }
      })
    };
    return operate(env, event, io);
  };
  return settings;
}
