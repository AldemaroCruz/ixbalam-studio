import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { digest, github, request, verifyGitHub } from './github.mjs';
import { configuration, inspect, receipt, checkPlan, hostingMismatch } from './plan.mjs';
import { storage, exchange, seedStorage, checkPoolAccess, checkAccountAccess } from './google.mjs';
import { adminMismatch } from './admin.mjs';
import { checkApexAbsent } from './apex.mjs';
import { lockfile, workspace } from './terraform.mjs';

const live = {
  get: github, workspace, lockfile, storage, exchange, seedStorage, checkPoolAccess, checkAccountAccess, checkApexAbsent, now: Date.now,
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
  // El dominio y la activación operan sobre el estado de hosting ya existente.
  const directory = ['activation', 'apex'].includes(req.root) ? 'hosting' : req.root;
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
  function review(bytes) {
    const plan = tf.show(bytes);
    try {
      return inspect(plan, req.root, cfg);
    } catch (error) {
      if (req.root === 'admin') {
        const issues = adminMismatch(plan, cfg);
        if (issues) stage('política administrativa · ' + issues);
      } else if (directory === 'hosting') {
        const issues = hostingMismatch(plan, cfg, req.root);
        if (issues) stage('política de hosting · ' + issues);
      }
      throw error;
    }
  }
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
      const actions = review(bytes);
      if (req.root === 'bootstrap') await store.bootstrapState(actions, !actions.length);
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
    const actions = review(bytes);
    assert(actions.length);
    if (req.root === 'admin' && !cfg.vars.verified_web) {
      stage('permisos de federación de infraestructura');
      await io.checkPoolAccess(token, cfg, actions);
    }
    if (directory === 'hosting' && actions.includes('update google_service_account.release')) {
      stage('permisos efectivos de la cuenta de publicación');
      await io.checkAccountAccess(token, cfg);
    }
    await store.verify();
    await validate();
    if (req.root === 'bootstrap') await store.bootstrapState(actions);
    if (req.root === 'apex') {
      stage('verificación de la ausencia del dominio raíz');
      await io.checkApexAbsent(token, cfg);
    }
    stage('reserva de uso único');
    await store.reserve();
    // Una denegación o un error posterior a la reserva no libera el plan.
    await validate();
    if (req.root === 'bootstrap') await store.verify();
    stage('aplicación del binario reservado');
    tf.apply(bytes);
    if (req.root === 'bootstrap') {
      stage('comprobación del proyecto incorporado y el estado remoto');
      await store.verify();
      await store.bootstrapState(actions, true);
    }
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
  } catch (error) {
    // Solo nombres conocidos y líneas del código revisado. No imprimir stderr.
    const frame = String(error.stack ?? '').match(/at [^\n]*\/infra\/checks\/(admin|activation|apex|bootstrap|plan|github|google|operate|terraform)\.mjs:(\d+):\d+/);
    const where = frame ? ' (' + frame[1] + '.mjs L' + frame[2] + ')' : '';
    const stderr = error.stderr?.toString() ?? '';
    const denied = [
      'storage.objects.create', 'storage.objects.get', 'storage.objects.delete', 'storage.objects.list',
      'storage.buckets.get', 'storage.buckets.create', 'storage.buckets.getIamPolicy', 'storage.buckets.setIamPolicy',
      'resourcemanager.projects.get', 'resourcemanager.projects.getIamPolicy', 'resourcemanager.projects.setIamPolicy',
      'serviceusage.services.enable', 'serviceusage.services.use', 'serviceusage.services.list', 'serviceusage.services.get',
      'firebase.projects.update', 'firebase.projects.get', 'firebasehosting.sites.create', 'firebasehosting.sites.get',
      'resourcemanager.projects.update', 'iam.serviceAccounts.get', 'iam.serviceAccounts.enable',
      'iam.workloadIdentityPools.update', 'iam.workloadIdentityPoolProviders.update',
      'iam.roles.get', 'iam.roles.create', 'iam.serviceAccounts.getIamPolicy', 'iam.serviceAccounts.setIamPolicy',
      'iam.serviceAccounts.create', 'iam.workloadIdentityPools.create', 'iam.workloadIdentityPoolProviders.create',
      'iam.workloadIdentityPools.get', 'iam.workloadIdentityPools.getAttestationRules', 'iam.workloadIdentityPoolProviders.get'
    ].filter(permission => stderr.includes(permission));
    const hint = denied.length ? ' · Revisar ' + denied.join(', ') : '';
    const codes = ['ALREADY_EXISTS', 'PERMISSION_DENIED', 'SERVICE_DISABLED', 'TERMS_OF_SERVICE',
      'FAILED_PRECONDITION', 'INVALID_ARGUMENT', 'NOT_FOUND', 'does not exist', 'already exists',
      'Error acquiring the state lock', 'Error importing', 'Error creating', 'Error updating',
      'Error 403', 'Error 404', 'Error 400', 'Error 409'].filter(x => stderr.includes(x));
    if (codes.length) console.error('Diagnóstico del proveedor · ' + codes.join(', '));
    console.error(`::error::Operación bloqueada en la etapa de ${stage}${where}${hint}. Revisá la evidencia privada.`);
    process.exitCode = 1;
  }
}
