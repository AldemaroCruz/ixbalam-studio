import assert from 'node:assert/strict';

export const repo = 'AldemaroCruz/ixbalam-studio';
const endpoint = `https://api.github.com/repos/${repo}`;
const workflow = '.github/workflows/infra.yml';
const adminWorkflow = '.github/workflows/admin.yml';
const ci = '.github/workflows/ixbalam.yml';
const ref = 'refs/heads/main';
const gate = 'Security Gate';
const ownerId = 25622607;
const repoId = 1496864160;
const id = n => Number.isSafeInteger(n) && n > 0;
export const digits = s => typeof s === 'string' && /^[1-9][0-9]{0,18}$/.test(s);
export const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

function repository(r) {
  assert(r.id === repoId && r.full_name === repo && r.owner.id === ownerId && r.fork === false);
}

export function request(env, event, checkout) {
  assert(env.GITHUB_ACTIONS === 'true');
  assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1');
  assert(env.RUNNER_ENVIRONMENT === 'github-hosted' && env.GITHUB_REPOSITORY === repo);
  assert(env.GITHUB_REPOSITORY_ID === String(repoId) && env.GITHUB_REPOSITORY_OWNER_ID === String(ownerId));
  assert(env.GITHUB_REF === ref && env.GITHUB_REF_TYPE === 'branch' && [ref, 'main'].includes(event.ref));
  repository(event.repository);
  assert(event.repository.default_branch === 'main' && digits(env.GITHUB_RUN_ID));
  const input = event.inputs;
  assert(Object.keys(input).every(k => ['operation', 'root', 'sha', 'plan_run', 'plan_attempt', 'generation', 'sha256'].includes(k)));
  assert(Object.values(input).every(v => typeof v === 'string' && v.length <= 64));
  const { operation, root, sha, plan_run = '', plan_attempt = '', generation = '', sha256 = '' } = input;
  const admin = root === 'admin';
  const seed = operation === 'seed';
  assert(env.GITHUB_WORKFLOW_REF === `${repo}/${admin ? adminWorkflow : workflow}@${ref}`);
  assert(['plan', 'apply'].includes(operation) || (admin && seed));
  if (admin) {
    assert(env.IXBALAM_ADMIN_ENABLED === 'true' && env.IXBALAM_SOLO_OWNER === String(ownerId));
    assert(env.IXBALAM_INFRA_ENABLED !== 'true' && env.IXBALAM_ACTIVATION_ENABLED !== 'true');
    assert((env.IXBALAM_SEED_ENABLED === 'true') === seed);
  } else {
    assert(env.IXBALAM_INFRA_ENABLED === 'true' && env.IXBALAM_ADMIN_ENABLED !== 'true');
    assert(['bootstrap', 'hosting', 'activation', 'apex'].includes(root));
  }
  assert(/^[a-f0-9]{40}$/.test(sha) && sha === env.GITHUB_SHA && sha === env.GITHUB_WORKFLOW_SHA && sha === checkout);
  if (operation !== 'apply') assert([plan_run, plan_attempt, generation, sha256].every(v => v === ''));
  else {
    assert(digits(plan_run) && id(Number(plan_run)) && plan_run !== env.GITHUB_RUN_ID);
    assert(plan_attempt === '1' && digits(generation) && digest(sha256));
  }
  assert(env.GITHUB_JOB === 'preflight' || env.GITHUB_JOB === (seed ? 'apply' : operation));
  const solo = env.IXBALAM_SOLO_OWNER || '';
  assert(solo === '' || solo === String(ownerId));
  if (solo) {
    assert(env.GITHUB_ACTOR_ID === solo && event.sender?.id === ownerId);
    assert(env.GITHUB_ACTOR === 'AldemaroCruz' && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR);
  }
  if (root === 'activation') assert(env.IXBALAM_ACTIVATION_ENABLED === 'true');
  // La ventana del dominio está ligada al commit y excluye las demás fases de infraestructura.
  if (root === 'apex') {
    assert(solo === String(ownerId) && env.IXBALAM_APEX_SHA === sha);
    assert(env.IXBALAM_ACTIVATION_ENABLED !== 'true');
  } else if (!admin) assert(!env.IXBALAM_APEX_SHA);
  return { operation, root, solo, sha, generation, sha256, run: env.GITHUB_RUN_ID,
    planRun: plan_run || env.GITHUB_RUN_ID, attempt: '1', actor: env.GITHUB_ACTOR_ID };
}

function latest(runs) {
  assert(runs.length && runs.every(r => id(r.run_number) && id(r.id)));
  assert(new Set(runs.map(r => r.run_number)).size === runs.length);
  return runs.reduce((a, b) => a.run_number > b.run_number ? a : b);
}

function origin(run, path, event, sha) {
  repository(run.repository);
  repository(run.head_repository);
  assert(id(run.id) && id(run.workflow_id) && id(run.run_attempt));
  assert(run.path === path && run.event === event && run.head_branch === 'main' && run.head_sha === sha);
}

function completed(run, jobs, results) {
  assert(run.status === 'completed' && run.conclusion === 'success');
  assert(jobs.length === results.size && new Set(jobs.map(j => j.name)).size === jobs.length);
  assert(new Set(jobs.map(j => j.id)).size === jobs.length);
  for (const job of jobs) {
    assert(id(job.id) && job.run_id === run.id && job.run_attempt === run.run_attempt);
    assert(job.head_sha === run.head_sha && job.head_branch === 'main' && job.workflow_name === run.name);
    assert(results.has(job.name) && job.status === 'completed' && job.conclusion === results.get(job.name));
  }
}

export function checkPush({ sha, runs, run, jobs, check, branch, rules }) {
  for (const candidate of [...runs, run]) {
    origin(candidate, ci, 'push', sha);
    assert(candidate.workflow_id === run.workflow_id && candidate.name === 'Ixbalam Studio');
  }
  const newest = latest(runs);
  for (const key of ['id', 'run_number', 'run_attempt', 'status', 'conclusion', 'check_suite_id']) {
    assert.equal(run[key], newest[key]);
  }
  completed(run, jobs, new Map([
    ['Validar el sitio', 'success'], ['Secretos y seguridad del workflow', 'success'], [gate, 'success'],
    ['Verificar restricciones de production', 'skipped'], ['Publicar el commit verificado', 'skipped']
  ]));
  const job = jobs.find(j => j.name === gate);
  assert(job.check_run_url === `${endpoint}/check-runs/${job.id}`);
  assert(check.id === job.id && check.name === gate && check.head_sha === sha && check.app.id === 15368);
  assert(check.status === 'completed' && check.conclusion === 'success');
  assert(id(run.check_suite_id) && check.check_suite.id === run.check_suite_id);
  assert(check.details_url === `https://github.com/${repo}/actions/runs/${run.id}/job/${job.id}`);
  assert(branch.name === 'main' && branch.protected === true && branch.commit.sha === sha);
  const source = rules.filter(r => r.ruleset_id === 29520048 && r.ruleset_source === repo && r.ruleset_source_type === 'Repository');
  assert(source.some(r => r.type === 'pull_request'));
  const checks = source.filter(r => r.type === 'required_status_checks');
  assert(checks.length === 1 && checks[0].parameters.strict_required_status_checks_policy === true);
  assert(checks[0].parameters.required_status_checks.some(c => c.context === gate && c.integration_id === 15368));
}

export function checkEnvironment(name, env, policies, solo = '') {
  assert(['production', 'infra-plan', 'infra-apply', 'admin-plan', 'admin-apply'].includes(name) && env.name === name && id(env.id));
  assert(env.can_admins_bypass === false);
  assert(env.deployment_branch_policy.custom_branch_policies === true);
  assert(env.deployment_branch_policy.protected_branches === false);
  assert(policies.length === 1 && policies[0].type === 'branch' && policies[0].name === 'main');
  if (name.startsWith('admin-')) {
    assert(solo === String(ownerId) && !env.protection_rules.some(r => r.type === 'required_reviewers'));
    return [];
  }
  if (name === 'infra-apply') {
    const required = env.protection_rules.filter(r => r.type === 'required_reviewers');
    if (solo) {
      // Un entorno con revisores conserva su política. No se simula una aprobación.
      assert(solo === String(ownerId) && required.length === 0);
      return [];
    }
    assert(required.length === 1 && required[0].prevent_self_review === true);
    const users = required[0].reviewers.filter(r => r.type === 'User').map(r => r.reviewer.id);
    assert(users.length && users.every(id));
    return users;
  }
}

function checkApproval(req, reviews, env, users) {
  assert(reviews.length === 1 && reviews[0].state === 'approved');
  const review = reviews[0];
  assert(review.environments.some(e => e.id === env.id && e.name === 'infra-apply'));
  assert(digits(req.actor) && users.includes(review.user.id) && String(review.user.id) !== req.actor);
  assert(review.comment === `sha256=${req.sha256}`);
}

export function github(token, transport = fetch) {
  assert(token);
  return async path => {
    const response = await transport(endpoint + path, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000), cache: 'no-store'
    });
    assert(response.status === 200);
    return response.json();
  };
}

// No aceptar una página truncada ni una colección que cambió durante la lectura.
async function pages(get, path, key) {
  const all = [];
  let total;
  for (let page = 1; page <= 10; page++) {
    const result = await get(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    total ??= result.total_count;
    assert(Number.isSafeInteger(total) && total >= 0 && total <= 1000 && result.total_count === total);
    const items = result[key];
    assert(Array.isArray(items) && items.length === Math.min(100, total - all.length));
    all.push(...items);
    if (all.length === total) {
      assert(new Set(all.map(i => i.id)).size === total);
      return all;
    }
  }
  assert.fail();
}

async function planOrigin(get, req) {
  const path = `/actions/runs/${req.planRun}`;
  const run = await get(path);
  const admin = req.root === 'admin';
  const source = admin ? adminWorkflow : workflow;
  const definition = await get('/actions/workflows/' + source.split('/').at(-1));
  origin(run, source, 'workflow_dispatch', req.sha);
  assert(definition.id === run.workflow_id && definition.path === source && definition.state === 'active');
  assert(String(run.id) === req.planRun && run.run_attempt === 1 && run.name === (admin ? 'Ixbalam Admin' : 'Ixbalam Terraform'));
  if (req.solo) {
    assert(req.solo === String(ownerId) && req.actor === req.solo);
    assert(run.actor?.id === ownerId && run.triggering_actor?.id === ownerId);
  }
  const jobs = await pages(get, path + '/attempts/1/jobs', 'jobs');
  // GitHub puede conservar la expresión del nombre cuando omite un job.
  // Solo se admite la expresión exacta del workflow y sin pasos ejecutados.
  const template = admin
    ? "${{ (((inputs.operation == 'seed') && 'Seed') || 'Apply') }} admin"
    : 'Apply ${{ inputs.root }}';
  const skipped = jobs.filter(job => job.conclusion === 'skipped');
  assert(skipped.length === 1 && Array.isArray(skipped[0].steps) && skipped[0].steps.length === 0);
  const applyName = skipped[0].name === template ? template : `Apply ${req.root}`;
  completed(run, jobs, new Map([
    ['Preflight', 'success'], [`Plan ${req.root}`, 'success'], [applyName, 'skipped']
  ]));
  const started = Date.parse(run.created_at);
  assert(Number.isFinite(started));
  return started;
}

export async function verifyGitHub(get, req, privileged) {
  const live = await get('');
  repository(live);
  assert(live.default_branch === 'main');
  const name = (req.root === 'admin' ? 'admin-' : 'infra-') + (req.operation === 'seed' ? 'apply' : req.operation);
  const envPath = '/environments/' + name;
  const env = await get(envPath);
  const policies = await pages(get, envPath + '/deployment-branch-policies', 'branch_policies');
  const users = checkEnvironment(name, env, policies, req.solo);
  if (req.root === 'activation' || req.root === 'apex') {
    const production = '/environments/production';
    checkEnvironment('production', await get(production),
      await pages(get, production + '/deployment-branch-policies', 'branch_policies'));
  }
  let started;
  if (req.operation === 'apply') {
    started = await planOrigin(get, req);
    if (privileged && !req.solo) checkApproval(req, await get(`/actions/runs/${req.run}/approvals`), env, users);
  }
  const path = `/actions/workflows/ixbalam.yml/runs?branch=main&event=push&head_sha=${req.sha}`;
  const runs = await pages(get, path, 'workflow_runs');
  const url = '/actions/runs/' + latest(runs).id;
  const run = await get(url);
  assert(id(run.run_attempt));
  const jobs = await pages(get, `${url}/attempts/${run.run_attempt}/jobs`, 'jobs');
  const job = jobs.find(j => j.name === gate);
  assert(id(job?.id));
  const check = await get('/check-runs/' + job.id);
  const rules = await get('/rules/branches/main?per_page=100');
  assert(Array.isArray(rules) && rules.length < 100);
  const fresh = await get(url);
  assert(run.id === fresh.id && run.run_attempt === fresh.run_attempt);
  const current = await pages(get, path, 'workflow_runs');
  assert(current.length === runs.length && latest(current).id === run.id);
  const branch = await get('/branches/main');
  checkPush({ sha: req.sha, runs: current, run: fresh, jobs, check, branch, rules });
  return started;
}
