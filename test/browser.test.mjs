import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeServer } from '../server.mjs';

const executable = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'
].find(existsSync);

// DevTools por tuberías del proceso hijo, sin puerto de depuración ni perfil personal.
async function openBrowser(t) {
  const profile = mkdtempSync(join(tmpdir(), 'ixbalam-test-'));
  // En Linux sin pantalla, Xvfb le da a Chrome un dispositivo de escritorio.
  const display = process.env.IXBALAM_XVFB === '1'
    ? ['--ozone-platform=x11', '--window-size=1520,1020']
    : ['--headless'];
  const browser = spawn(executable, [
    ...display, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', '--disable-sync',
    '--user-data-dir=' + profile
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const closed = once(browser, 'close');
  t.after(async () => {
    if (browser.exitCode === null) browser.stdio[3].end();
    await closed;
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  });

  const messages = new EventEmitter();
  const errors = [];
  let buffer = '';
  // Cada mensaje de DevTools termina en NUL y puede llegar en varios fragmentos.
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    const parts = (buffer + chunk).split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const entry = JSON.parse(part);
      if (entry.method === 'Runtime.exceptionThrown') errors.push(entry.params.exceptionDetails.text);
      if (entry.method === 'Log.entryAdded' && entry.params.entry.level === 'error') {
        errors.push(entry.params.entry.text);
      }
      messages.emit(String(entry.id ?? entry.method), entry);
    }
  });
  let serial = 0;
  let sessionId;
  const receive = key => once(messages, key, { signal: t.signal });
  async function send(method, params = {}) {
    const id = ++serial;
    const response = receive(String(id));
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    const [entry] = await response;
    assert.ifError(entry.error);
    return entry.result;
  }

  await once(browser, 'spawn');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  await send('Target.activateTarget', { targetId });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });

  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true
    });
    assert.ifError(exceptionDetails);
    return result.value;
  }

  async function navigate(url, width, height, { scripts = true } = {}) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const loaded = receive('Page.loadEventFired');
    await send('Page.navigate', { url });
    await loaded;
    await evaluate('document.fonts.ready.then(() => true)');
    // La ventana de Xvfb puede recibir el foco después de que termine la carga.
    if (scripts) await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.ok(await evaluate('document.hasFocus()'), 'Chrome debe recibir el teclado');
  }

  async function key(key) {
    const code = { Tab: 9, Enter: 13, ' ': 32, Escape: 27 }[key];
    const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : '';
    const event = { key, windowsVirtualKeyCode: code };
    await send('Input.dispatchKeyEvent', { ...event, type: text ? 'keyDown' : 'rawKeyDown', text });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }

  return { send, evaluate, navigate, key, errors };
}

test('Página en Chromium', {
  timeout: 60000,
  skip: !executable && 'Configurá CHROME_PATH para ejecutar las pruebas de navegador.'
}, async t => {
  const server = makeServer().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const { send, evaluate, navigate, key, errors } = await openBrowser(t);
  const reduceMotion = value => send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }]
  });
  const active = selector => evaluate(`document.activeElement.matches('${selector}')`);
  async function focus(selector) {
    await evaluate(`document.querySelector('${selector}').focus()`);
    assert.ok(await active(selector), 'Falta el foco en ' + selector);
  }
  const fits = () => evaluate('document.documentElement.scrollWidth <= innerWidth');
  const pressed = () => evaluate('document.querySelector(".jaguar").ariaPressed');
  const expanded = () => evaluate('document.querySelector(".menu-toggle").ariaExpanded');

  await reduceMotion('reduce');
  for (const width of [320, 390, 785, 1440]) {
    await t.test(`Ancho de ${width} px, teclado y contacto`, async () => {
      await navigate(origin + '/?ancho=' + width, width, width === 320 ? 280 : 900);
      assert.ok(await fits());
      assert.equal(await evaluate(`(() => {
        const title = document.querySelector('h1');
        return Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight));
      })()`), 3);
      assert.equal(await evaluate('document.querySelector("picture img").naturalWidth > 0'), true);
      assert.equal(await evaluate('document.querySelector(".menu-toggle").offsetWidth > 0'), width < 785);
      const layout = await evaluate(`(() => {
        const header = document.querySelector('header').getBoundingClientRect();
        const cta = document.querySelector('.actions .cta').getBoundingClientRect();
        const jaguar = document.querySelector('.jaguar').getBoundingClientRect();
        return {
          margin: Math.round(header.left),
          width: Math.round(header.width),
          scrollbar: innerWidth - document.documentElement.clientWidth,
          stacked: jaguar.top > cta.bottom
        };
      })()`);
      assert.equal(layout.stacked, width < 785);
      if (width === 390) assert.equal(layout.margin, 22);
      if (width === 1440) assert.equal(layout.width + layout.scrollbar, 1264);

      if (width < 785) {
        await focus('.menu-toggle');
        await key('Enter');
        assert.equal(await expanded(), 'true');
        await key('Tab');
        assert.ok(await active('nav a:first-child'));
        await key('Escape');
        assert.equal(await expanded(), 'false');
        assert.ok(await active('.menu-toggle'));
        await key(' ');
        for (let i = 0; i < 4; i++) await key('Tab');
        assert.ok(await active('nav .cta'));
        if (width === 320) assert.ok(await evaluate('document.querySelector("nav").scrollTop > 0'));
        assert.ok(await fits());
      } else {
        await focus('nav .cta');
      }
      await key('Enter');
      assert.equal(await evaluate('location.hash'), '#contacto');
      assert.equal(await expanded(), 'false');
      assert.ok(await evaluate('!document.querySelector("main").inert'));
      await focus('summary');
      await key('Enter');
      assert.ok(await evaluate('document.querySelector("details").open'));
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('details a'), a => a.href)`), [
        'mailto:contacto_tecnico@ixbalam.studio?subject=Proyecto%20para%20Ixbalam%20Studio',
        'https://wa.me/50376067956'
      ]);
      assert.ok(await fits());

      await focus('.jaguar');
      assert.equal(await pressed(), 'false');
      await key('Enter');
      assert.equal(await pressed(), 'true');
      assert.ok(await evaluate(`document.querySelector('.jaguar').matches(':focus-visible')`));
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.wireframe')).opacity`), '1');
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.jaguar picture')).opacity`), '0');
      await key(' ');
      assert.equal(await pressed(), 'false');

      await focus('.back-top');
      await key('Enter');
      assert.equal(await evaluate('location.hash'), '#inicio');
      await focus('.actions .cta');
      await key('Enter');
      assert.equal(await evaluate('location.hash'), '#contacto');
    });
  }

  await t.test('El puntero inclina el jaguar solo si se admite movimiento', async () => {
    await reduceMotion('no-preference');
    await navigate(origin + '/?puntero', 1440, 900);
    assert.deepEqual(await evaluate(`({
      hover: matchMedia('(hover: hover)').matches,
      fine: matchMedia('(pointer: fine)').matches,
      motion: matchMedia('(prefers-reduced-motion: no-preference)').matches,
      inside: !!document.elementFromPoint(1190, 302)?.closest('.jaguar')
    })`), { hover: true, fine: true, motion: true, inside: true });
    const tilt = () => evaluate('document.querySelector(".jaguar").style.getPropertyValue("--yaw")');
    async function move(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      // Chromium puede agrupar los movimientos hasta el siguiente fotograma.
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    }
    await move(20, 20);
    await move(1190, 302);
    assert.ok(Math.abs(parseFloat(await tilt())) > 0);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: 1190, y: 302, button: 'left', clickCount: 1 });
    }
    assert.equal(await pressed(), 'true');
    await move(20, 20);
    assert.equal(await tilt(), '');
    await reduceMotion('reduce');
    await move(1200, 300);
    assert.equal(await tilt(), '');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".jaguar")).transitionDuration'), '0s');
  });

  await t.test('El toque cambia la ilustración en móvil', async () => {
    await reduceMotion('reduce');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await navigate(origin + '/?toque', 390, 844);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 600 }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await pressed(), 'true');
    assert.ok(await evaluate('document.querySelector(".wireframe").naturalWidth > 0'));
  });

  await t.test('Sin JavaScript se puede navegar y abrir el contacto', async () => {
    await send('Emulation.setScriptExecutionDisabled', { value: true });
    await navigate(origin + '/?sin-js', 390, 844, { scripts: false });
    assert.ok(await evaluate('document.querySelector(".menu-toggle").hidden'));
    assert.ok(await evaluate('document.querySelector("nav").offsetHeight > 0'));
    assert.ok(await evaluate('document.querySelector("picture img").naturalWidth > 0'));
    assert.ok(await fits());
    await focus('nav .cta');
    await key('Enter');
    assert.equal(await evaluate('location.hash'), '#contacto');
    await focus('summary');
    await key(' ');
    assert.ok(await evaluate('document.querySelector("details").open'));
  });

  assert.deepEqual(errors, []);
});
