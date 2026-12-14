import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { digest, github, request, verifyGitHub } from './github.mjs';
import { configuration, inspect, receipt, checkPlan } from './plan.mjs';
import { storage, exchange } from './google.mjs';
import { lockfile, workspace } from './terraform.mjs';

const live = {
  get: github, workspace, lockfile, storage, exchange, now: Date.now,
  checkout: () => execFileSync('git', ['rev-parse', 'HEAD'], { stdio: 'pipe' }).toString().trim()
};

function summary(r, actions) {
  return [
    '## Plan de infraestructura',
    `Commit ${r.sha} · raíz ${r.root} · run ${r.planRun} · intento ${r.attempt}`,
    `Generación ${r.generation} · SHA-256 ${r.sha256}`,
    `Vence ${new Date(r.expires).toISOString()}`, '',
    ...actions.map(a => '- ' + a)
  ].join('\n');
}

export async function operate(env, event, io = live) {
  const req = request(env, event, io.checkout());
  assert(digest(env.IXBALAM_TARGET_SHA256));
  const cfgLock = io.lockfile(req.root);
  const get = io.get(env.GH_TOKEN);
  const privileged = env.GITHUB_JOB !== 'preflight';
  const verify = async () => {
    assert(io.checkout() === req.sha && io.lockfile(req.root) === cfgLock);
    return verifyGitHub(get, req, privileged);
  };
  await verify();
  if (!privileged) return 'Solicitud verificada.';

  const cfg = configuration(req, env.IXBALAM_CONFIG, cfgLock, env.IXBALAM_TARGET_SHA256);
  const tf = io.workspace(req.root, env.RUNNER_TEMP);
  try {
    await tf.install();
    await verify();
    const token = await io.exchange(env, cfg);
    const store = io.storage(token, cfg, req);
    await store.verify();

    if (req.operation === 'plan') {
      tf.init(token, cfg);
      await verify();
      const bytes = tf.plan(cfg);
      const actions = inspect(tf.show(bytes), req.root, cfg);
      if (!actions.length) return 'Sin altas pendientes. No hay un plan para aplicar.';
      await verify();
      const { generation, created } = await store.save(bytes);
      const record = receipt(req, cfg, bytes, generation, created);
      await store.seal(record);
      return summary(record, actions);
    }

    const { record, bytes, created } = await store.load();
    const validate = async () => {
      const started = await verify();
      checkPlan(req, cfg, record, bytes, started, created, io.now());
    };
    await validate();
    tf.init(token, cfg);
    const actions = inspect(tf.show(bytes), req.root, cfg);
    assert(actions.length);
    await store.verify();
    await validate();
    await store.reserve();
    // Una denegación o un error posterior a la reserva no libera el plan.
    await validate();
    tf.apply(bytes);
    return `Plan de ${req.root} aplicado para ${req.sha}.`;
  } finally {
    tf.dispose();
  }
}

if (import.meta.main) {
  process.umask(0o077);
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const result = await operate(process.env, event);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n');
  } catch {
    // Los errores de Terraform, Google y las aserciones pueden contener valores privados.
    console.error('::error::Operación bloqueada. Revisá los requisitos y la evidencia privada.');
    process.exitCode = 1;
  }
}
