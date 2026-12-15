import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { digest, github, request, verifyGitHub } from './github.mjs';
import { configuration, inspect, receipt, checkPlan } from './plan.mjs';
import { storage, exchange, seedStorage } from './google.mjs';
import { lockfile, workspace } from './terraform.mjs';

const live = {
  get: github, workspace, lockfile, storage, exchange, seedStorage, now: Date.now,
  checkout: () => execFileSync('git', ['rev-parse', 'HEAD'], { stdio: 'pipe' }).toString().trim()
};

function summary(r, actions) {
  return [
    '## Plan de infraestructura',
    `Commit ${r.sha} · raíz ${r.root} · run ${r.planRun} · intento ${r.attempt}`,
    `Generación ${r.generation} · SHA-256 ${r.sha256}`,
    `Vence ${new Date(r.expires).toISOString()}`, '',
    ...actions.map(a => '- ' + a), '',
    'IXBALAM_PLAN_REF=' + JSON.stringify({ sha: r.sha, root: r.root, plan_run: r.planRun,
      plan_attempt: r.attempt, generation: r.generation, sha256: r.sha256, expires: r.expires, actions })
  ].join('\n');
}

export async function operate(env, event, io = live, stage = () => {}) {
  stage('origen y configuración');
  const req = request(env, event, io.checkout());
  assert(digest(env.IXBALAM_TARGET_SHA256));
  // Activar es una transición del estado de hosting. Nunca usar una raíz vacía.
  const directory = req.root === 'activation' ? 'hosting' : req.root;
  const cfgLock = io.lockfile(directory);
  const get = io.get(env.GH_TOKEN);
  const privileged = env.GITHUB_JOB !== 'preflight';
  const verify = async () => {
    stage('SHA, CI y entorno');
    assert(io.checkout() === req.sha && io.lockfile(directory) === cfgLock);
    return verifyGitHub(get, req, privileged);
  };
  await verify();
  if (!privileged) return 'Solicitud verificada.';

  stage('destino aprobado');
  const cfg = configuration(req, env.IXBALAM_CONFIG, cfgLock, env.IXBALAM_TARGET_SHA256);
  if (req.operation === 'seed') {
    assert(req.root === 'admin' && env.GITHUB_JOB === 'apply' && cfg.direct);
    await verify();
    stage('identidad inicial');
    const token = await io.exchange(env, cfg);
    stage('almacenamiento previo de administración');
    await io.seedStorage(token, cfg, verify);
    return 'Almacenamiento inicial verificado. Cerrar la habilitación seed antes del plan.';
  }
  const tf = io.workspace(directory, env.RUNNER_TEMP);
  try {
    stage('instalación verificada');
    await tf.install();
    await verify();
    stage('identidad temporal');
    const token = await io.exchange(env, cfg);
    stage('proyectos y buckets');
    const store = io.storage(token, cfg, req);
    await store.verify();

    if (req.operation === 'plan') {
      stage('backend de plan');
      tf.init(token, cfg);
      await verify();
      stage('generación del plan');
      const bytes = tf.plan(cfg);
      stage('política de cambios');
      const actions = inspect(tf.show(bytes), req.root, cfg);
      if (!actions.length) return 'Sin altas pendientes. No hay un plan para aplicar.';
      await verify();
      stage('almacenamiento privado');
      const { generation, created } = await store.save(bytes);
      const record = receipt(req, cfg, bytes, generation, created);
      await store.seal(record);
      return summary(record, actions);
    }

    stage('lectura del plan');
    const { record, bytes, created } = await store.load();
    const validate = async () => {
      const started = await verify();
      stage('procedencia, huella y vigencia');
      checkPlan(req, cfg, record, bytes, started, created, io.now());
    };
    await validate();
    stage('backend de aplicación');
    tf.init(token, cfg);
    stage('segunda revisión del plan');
    const actions = inspect(tf.show(bytes), req.root, cfg);
    assert(actions.length);
    await store.verify();
    await validate();
    stage('reserva de uso único');
    await store.reserve();
    // Una denegación o un error posterior a la reserva no libera el plan.
    await validate();
    stage('aplicación del binario reservado');
    tf.apply(bytes);
    return `Plan de ${req.root} aplicado para ${req.sha}.`;
  } finally {
    tf.dispose();
  }
}

if (import.meta.main) {
  process.umask(0o077);
  let stage = 'solicitud';
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const result = await operate(process.env, event, live, name => { stage = name; });
    stage = 'resumen';
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result + '\n');
    // Exponer solo el recibo público ya validado. Nunca imprimir el objeto cfg.
    const reference = result.split('\n').find(line => line.startsWith('IXBALAM_PLAN_REF='));
    if (reference) console.log(reference);
  } catch {
    // Los errores de Terraform, Google y las aserciones pueden contener valores privados.
    console.error(`::error::Operación bloqueada en la etapa de ${stage}. Revisá la evidencia privada.`);
    process.exitCode = 1;
  }
}
