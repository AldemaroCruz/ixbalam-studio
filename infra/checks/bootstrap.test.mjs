import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenario } from './fixtures.mjs';
import { lifetime } from './plan.mjs';

function noop(c) {
  c.actions = ['no-op'];
  c.before = structuredClone(c.after);
}

test('Bootstrap · el recibo recoge la importación incluso con no-op', async () => {
  const s = scenario('bootstrap');
  s.editPlan = p => noop(p.resource_changes[0].change);
  assert.match(await s.invoke(), /import google_project.web/);
  await s.invoke('apply');
  await assert.rejects(s.invoke('apply'));
  assert.equal(s.trace.filter(x => x === 'apply').length, 1);
});

test('Bootstrap · reanudación sin cambios requiere el proyecto en el estado correcto', async () => {
  const s = scenario('bootstrap');
  s.editPlan = p => {
    for (const r of p.resource_changes) noop(r.change);
    const c = p.resource_changes[0].change;
    delete c.importing;
    p.applyable = false;
    if (s.exists) s.state = c.after;
  };
  await assert.rejects(s.invoke());
  s.exists = true;
  assert.match(await s.invoke(), /Sin altas/);
  assert.equal(s.objects.size, 0);
});

test('Bootstrap · solo configuración completa, números distintos y buckets derivados', async () => {
  for (const change of [{ folder_id: '' }, { project_number: 222 }, { project_number: '111' }, { folder_id: '0' },
    { project_number: '' }, { plans_bucket: 'otro' }, { admin_bucket: 'otro' }]) {
    const s = scenario('bootstrap');
    Object.assign(s.data, change);
    await assert.rejects(s.invoke());
    assert(!s.trace.includes('exchange'));
  }
});

test('Bootstrap · rechaza importación ajena, red, movimiento, actualizaciones y destino incorrecto', async () => {
  for (const edit of [
    c => { c.actions = ['create']; c.before = null; }, c => { delete c.importing; },
    c => { c.importing.id = 'otro'; }, c => { c.before.folder_id = '444'; }, c => { c.after.id = 'otro'; },
    c => { c.after.number = '111'; }, c => { c.before.billing_account = 'otra'; },
    c => { c.after.auto_create_network = true; }, c => { c.after.name = 'otro'; },
    c => { c.before.effective_labels = {}; }, c => { c.after_unknown.billing_account = true; },
    c => { c.actions = ['delete', 'create']; }, c => { c.replace_paths = [['project_id']]; },
    (_, b) => { b.importing = { id: 'otro' }; }, (_, b) => { b.after.name = 'ixbalam-tf-111'; },
    (_, b) => { b.after_unknown.name = true; }, (_, b) => { b.after.location = 'EU'; },
    (_, b) => { b.after.force_destroy = true; }, (_, b) => { b.after.versioning = []; },
    (_, b) => { b.after.public_access_prevention = 'inherited'; },
    (_, b, p) => { p.resource_drift = [{}]; }, (_, b, p) => { p.resource_changes[0].previous_address = 'otro'; }
  ]) {
    const s = scenario('bootstrap');
    s.editPlan = p => edit(p.resource_changes[0].change, p.resource_changes[1].change, p);
    await assert.rejects(s.invoke());
    assert.equal(s.objects.size, 0);
  }
});

test('Bootstrap · contrasta los datos reales antes del plan y de la reserva', async () => {
  for (const mismatch of [{ web: { parent: 'folders/444' } }, { web: { name: 'projects/555' } },
    { web: { projectId: 'otro' } }, { web: { state: 'DELETE_REQUESTED' } },
    { billing: { billingEnabled: false } }, { billing: { billingAccountName: 'otra' } }, { state: {} }]) {
    const s = scenario('bootstrap');
    Object.assign(s, mismatch);
    await assert.rejects(s.invoke());
    const second = scenario('bootstrap');
    await second.invoke();
    second.afterInit = () => Object.assign(second, mismatch);
    await assert.rejects(second.invoke('apply'));
    assert(!second.objects.has('used'));
  }
  const expired = scenario('bootstrap');
  await expired.invoke();
  expired.time += lifetime;
  await assert.rejects(expired.invoke('apply'));
  assert(!expired.objects.has('used'));
});
