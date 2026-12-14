import assert from 'node:assert/strict';

// Solo se consulta la referencia de rama. Una etiqueta llamada main no sirve como base.
export async function checkHead(commit, token, transport = fetch) {
  assert.match(commit, /^[a-f0-9]{40}$/);
  assert.ok(token, 'Falta acceso de lectura a GitHub');
  const response = await transport(
    'https://api.github.com/repos/AldemaroCruz/ixbalam-studio/git/ref/heads/main',
    {
      headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000)
    }
  );
  assert.equal(response.status, 200, 'No se pudo verificar main');
  const { ref, object } = await response.json();
  assert.equal(ref, 'refs/heads/main');
  assert.equal(object?.type, 'commit');
  assert.equal(object.sha, commit, 'main cambió. Volvé a validar su último commit.');
}

if (import.meta.main) await checkHead(process.env.GITHUB_SHA, process.env.GH_TOKEN);
