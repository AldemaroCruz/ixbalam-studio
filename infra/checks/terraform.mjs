import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hash, terraform } from './plan.mjs';

const checksum = 'c020da3e2b9e6ab1484119034bfe4233aa2b1669fc10e2455edded020ccd0510';
const locks = {
  admin: 'eed49f8986ec77bed909ea4f64304bb38e66168f62d259d316699d2dfc852390',
  bootstrap: 'eed49f8986ec77bed909ea4f64304bb38e66168f62d259d316699d2dfc852390',
  hosting: '2e14413bbceba4119c113fcce15acfe7bac962a56986474974fe0a53d490e5ba'
};

export function lockfile(root) {
  const actual = hash(readFileSync(`infra/${root}/.terraform.lock.hcl`));
  assert.equal(actual, locks[root]);
  assert.equal(readFileSync('infra/.terraform-version', 'utf8').trim(), terraform);
  return actual;
}

export function workspace(root, temp) {
  const dir = mkdtempSync(join(temp, 'ixbalam-'));
  const cwd = resolve('infra', root);
  const binary = join(dir, 'terraform');
  const planFile = join(dir, 'approved.tfplan');
  const archive = join(dir, 'terraform.zip');
  const env = {
    HOME: dir, PATH: '/usr/bin:/bin', TMPDIR: dir, CHECKPOINT_DISABLE: '1',
    TF_DATA_DIR: join(dir, 'data'), TF_IN_AUTOMATION: '1', TF_INPUT: '0'
  };
  // Nunca heredar TF_CLI_ARGS, ADC, variables de GitHub ni permisos de OIDC.
  function tf(...args) {
    return execFileSync(binary, args, {
      cwd, env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60 * 1000
    });
  }
  return {
    async install() {
      assert(process.platform === 'linux' && process.arch === 'x64');
      assert(!readdirSync(cwd).some(n => /(^\.terraform$|\.tfstate|\.tfvars|override\.tf)/.test(n)));
      const url = `https://releases.hashicorp.com/terraform/${terraform}/terraform_${terraform}_linux_amd64.zip`;
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
      assert(response.status === 200);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(hash(bytes), checksum);
      writeFileSync(archive, bytes, { flag: 'wx', mode: 0o600 });
      execFileSync('/usr/bin/unzip', ['-q', archive, 'terraform', '-d', dir], { env, stdio: 'pipe' });
      assert.equal(JSON.parse(tf('version', '-json')).terraform_version, terraform);
    },
    init(token, cfg) {
      env.GOOGLE_OAUTH_ACCESS_TOKEN = token;
      const { bucket, prefix } = cfg.backend;
      tf('init', '-input=false', '-lockfile=readonly', '-no-color',
        '-backend-config=bucket=' + bucket, '-backend-config=prefix=' + prefix);
      const { backend } = JSON.parse(readFileSync(join(env.TF_DATA_DIR, 'terraform.tfstate')));
      assert(backend.type === 'gcs' && backend.config.bucket === bucket && backend.config.prefix === prefix);
      assert(!backend.config.storage_custom_endpoint && !backend.config.impersonate_service_account);
      assert.equal(lockfile(root), cfg.lock);
      assert.equal(tf('workspace', 'show').toString().trim(), 'default');
    },
    plan(cfg) {
      const vars = join(dir, 'request.tfvars.json');
      writeFileSync(vars, JSON.stringify(cfg.vars), { flag: 'wx', mode: 0o600 });
      tf('plan', '-no-color', '-input=false', '-lock=true', '-var-file=' + vars, '-out=' + planFile);
      return readFileSync(planFile);
    },
    show(bytes) {
      if (!existsSync(planFile)) writeFileSync(planFile, bytes, { flag: 'wx', mode: 0o600 });
      assert(readFileSync(planFile).equals(bytes));
      return JSON.parse(tf('show', '-json', planFile));
    },
    apply(bytes) {
      assert(readFileSync(planFile).equals(bytes));
      tf('apply', '-no-color', '-input=false', '-lock=true', planFile);
    },
    untaintPool(key) {
      assert(root === 'admin' && ['apply', 'plan'].includes(key) && !existsSync(planFile));
      tf('untaint', '-no-color', '-lock=true', `google_iam_workload_identity_pool.infra["${key}"]`);
    },
    dispose() {
      delete env.GOOGLE_OAUTH_ACCESS_TOKEN;
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
