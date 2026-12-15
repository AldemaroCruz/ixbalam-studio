import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { bundle, checkMime, siteId } from './site.mjs';

// web.app impone HSTS en el borde. Solo esta política exacta es equivalente
// al mínimo local con plazo mayor, cobertura de subdominios y precarga.
const webAppHsts = 'max-age=31556926; includeSubDomains; preload';

// Este paso no recibe ni envía credenciales de Google.
export async function smoke(site, input, transport = fetch) {
  const origin = 'https://' + siteId(site) + '.web.app';
  for (const [file, expected] of input.files) {
    const path = file === '/index.html' ? '/' : file;
    const response = await transport(origin + path, { redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' });
    assert.equal(response.status, 200, path);
    const actual = Buffer.from(await response.arrayBuffer());
    assert.ok(actual.equals(expected), 'Contenido distinto en ' + path);
    checkMime(file, response.headers.get('content-type'));
    for (const [key, value] of Object.entries(input.config.headers[0].headers)) {
      const actualHeader = response.headers.get(key);
      if (key === 'strict-transport-security' && value === 'max-age=31536000' &&
          actualHeader === webAppHsts) continue;
      assert.equal(actualHeader, value, path + ' · ' + key);
    }
  }
  return origin;
}

if (import.meta.main) {
  const input = bundle();
  assert.equal(input.fingerprint, process.env.EXPECTED);
  for (let i = 0; i < 5; i++) {
    try {
      console.log('Comprobación correcta', await smoke(process.env.SITE_ID, input));
      break;
    } catch (error) {
      if (i === 4) throw error;
      await delay(6000);
    }
  }
}
