# Ixbalam Studio · GitHub Actions y Firebase Hosting

La landing estática 1.0.0 se valida en cada PR hacia `main`, en cada push a `main` y en cada ejecución manual. El valor inicial de `publicar` es `false`. CI funciona sin proyecto de Google Cloud y sin variables de despliegue.

El repositorio autorizado es [AldemaroCruz/ixbalam-studio](https://github.com/AldemaroCruz/ixbalam-studio). Su propietario tiene el ID `25622607` y el repositorio tiene el ID `1496864160`. La rama por defecto es `main`. El repositorio es público y la API de GitHub confirmó acceso a Environments. En la preparación inicial no había ningún entorno configurado. Las instrucciones de infraestructura y publicación quedan para una aprobación posterior.

## 1. Integrar y probar ahora

El kit está integrado en `.github/workflows/ixbalam.yml` y `ci/`. Usá Node.js 24 actualizado y los módulos nativos. El [README](README.md) explica cómo ejecutar las pruebas de navegador. GitHub usa un runner efímero por job. En Ubuntu se abre Chrome en la pantalla virtual Xvfb para probar el puntero de escritorio y el movimiento reducido.

```sh
node --test
node ci/site.mjs
actionlint
gitleaks git --redact=100 --ignore-gitleaks-allow --log-opts="--all" .
gitleaks dir --redact=100 --ignore-gitleaks-allow dist
```

El segundo comando imprime el SHA-256 de la configuración de Hosting y los nombres y hashes de los 24 archivos permitidos. El PR debe pasar las dos validaciones y el control que reúne sus resultados.

| Control | Bloquea el despliegue si falla |
| --- | --- |
| Validar el sitio | Pruebas de Node, cabeceras, CSP, enlaces, lista de archivos, simulación de publicación y comprobación posterior |
| Secretos y seguridad del workflow | Gitleaks sobre la historia de Git y la carpeta pública, y actionlint sobre los workflows |
| Security Gate | Exige `success` tanto en `site` como en `security`. Cualquier otro resultado bloquea el flujo. |

`Security Gate` usa `always()` para evaluar los resultados incluso si falla o se omite una dependencia. No descarga código ni necesita permisos. En el registro imprime los dos resultados y termina con código 1 ante `failure`, `cancelled`, `skipped` o cualquier valor desconocido. Si se cancela toda la corrida, GitHub también puede cancelar el propio gate. El despliegue exige el éxito explícito de ambos controles, del gate y de la verificación del entorno. Solo el job de despliegue puede solicitar un token OIDC.

El job de seguridad descarga [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) y [actionlint 1.7.12](https://github.com/rhysd/actionlint/releases/tag/v1.7.12) desde sus versiones oficiales. Comprueba los SHA-256 fijados en el workflow antes de extraer los binarios. Se descarga el historial completo y se censuran los hallazgos. Un fallo de instalación o ejecución detiene el proceso. Si se detecta un secreto real, revocalo o rotalo antes de corregir el historial. No copies el hallazgo en el PR.

Para proteger `main`, se recomienda un ruleset de rama activo sin excepciones de bypass. Exigí PR, el control obligatorio `Security Gate` con GitHub Actions como origen y la rama actualizada antes de integrar. Activá el bloqueo de force pushes y la restricción de eliminación. Estas medidas requieren configuración administrativa aparte. Un job en el workflow por sí solo no protege la rama.

Revisá especialmente los cambios en `.github/workflows/`, `ci/`, `dist/_headers` y las pruebas. Cuando haya otra persona con permisos para revisar, exigí su aprobación para estos cambios. Quien pueda editar el workflow puede alterar las condiciones del gate. GitHub puede aceptar un control obligatorio omitido o neutral. Por eso el gate debe ejecutarse ante dependencias omitidas y conservar un nombre único.

### Alcance del kit

- Se espera `dist/` versionado. El job de publicación obtiene el mismo SHA en otro runner y vuelve a calcular la huella antes de autenticarse. No instala dependencias del proyecto ni ejecuta un build con credenciales.
- El archivo `ci/public-files.txt` enumera exactamente los recursos permitidos. Agregá cada nuevo recurso de forma intencional. La política de `dist/_headers` se convierte en configuración global de Hosting y se excluye del contenido web.
- El paquete 1.0.0 no necesita dependencias de npm. Si se incorporan, la validación se detendrá hasta integrar instalación con lockfile y auditoría. Si el sitio pasa a generarse con una compilación, usá un artefacto por ejecución con hash validado, compilado antes de solicitar acceso a Google.
- Las respuestas simuladas cubren fallos de carga, cambios de contenido, cambios en la rama y errores de publicación. Los permisos reales de Google y las cabeceras de la CDN quedan pendientes de verificación.

Para revisar una corrida, usá `gh run list --branch NOMBRE_DE_RAMA`, `gh run watch ID --exit-status` y `gh pr checks NUMERO`. En un PR se omiten los dos jobs de producción.

## 2. Preparar la infraestructura una sola vez, cuando apruebes avanzar

1. Creá un proyecto exclusivo para la web en la [consola de Firebase](https://console.firebase.google.com/) o agregá Firebase a un proyecto dedicado de GCP. No lo mezcles con datos o secretos de ClipForge. Elegí **Hosting** clásico y confirmá el ID del sitio. No conectes el dominio todavía. No hace falta habilitar la integración automática de GitHub de Firebase.
2. En GitHub, creá el entorno `production`. En **Deployment branches and tags**, elegí **Selected branches and tags** y agregá una sola regla de tipo rama para `main`. Agregá revisores cuando estén disponibles. El job `production-check` comprueba el entorno y la regla por API antes de habilitar el job con OIDC. Si el entorno falta, la consulta falla o se permiten otras ramas o etiquetas, el flujo se detiene.
3. Desde el repositorio ejecutá el comando de consulta siguiente. Conservá mayúsculas y minúsculas de `full_name` y el orden de los ID.

```sh
gh api 'repos/{owner}/{repo}' --jq '[.full_name, .owner.id, .id] | @tsv'
```

4. Usá Cloud Shell o Bash con gcloud autenticado como administrador de la configuración inicial. El script necesita el ID del proyecto GCP, el nombre completo de GitHub y los dos ID numéricos. Los nombres de variables del ejemplo se sustituyen por valores reales. Sin `--apply` solo imprime el plan, sin invocar gcloud.

```sh
bash ci/prepare-gcp.sh "$PROJECT_ID" "$OWNER_REPO" "$OWNER_ID" "$REPOSITORY_ID"
```

Para una simulación con los identificadores verificados, usá `bash ci/prepare-gcp.sh ixbalam-simulacion AldemaroCruz/ixbalam-studio 25622607 1496864160`. El ID de proyecto de ese ejemplo es ficticio. Faltan el ID y número del proyecto dedicado y el ID del sitio de Hosting.

Solo cuando hayas revisado y aprobado la creación de recursos, repetí el comando con el proyecto real y agregá `--apply`. Es un script de alta inicial para recursos nuevos. Si un nombre ya existe o falla a mitad de camino, revisá los recursos creados antes de reanudar los comandos restantes. No reutilices una cuenta con permisos amplios.

El script habilita las APIs requeridas y crea una identidad de despliegue, un rol personalizado con `firebasehosting.sites.get` y `firebasehosting.sites.update`, un pool dedicado, un proveedor OIDC y los enlaces IAM. La cuenta se restringe al proyecto de la web. El proveedor verifica IDs de propietario y repositorio, evento manual, rama, ruta del workflow, entorno y runner de GitHub. Ninguna clave privada se descarga. El token solicitado dura 300 segundos y usa el alcance `firebase.hosting`. La API REST procesa los hashes gzip y recibe una versión con la política de cabeceras. No requiere instalar la CLI de Firebase.

5. Configurá estas tres **variables** del entorno `production` en GitHub. Ninguna contiene una clave.

| Variable | Valor |
| --- | --- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/NUMERO/locations/global/workloadIdentityPools/ixbalam-gh/providers/ixbalam-live` |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | `ixbalam-hosting@ID_PROYECTO.iam.gserviceaccount.com` |
| `FIREBASE_SITE_ID` | ID que aparece antes de `.web.app`, sin protocolo ni dominio |

Un cambio de propietario, repositorio, ruta del workflow o rama principal requiere actualizar en conjunto los filtros, los identificadores autorizados, `ci/check-head.mjs`, las pruebas, la regla del entorno y la condición del proveedor de identidad. Si Google devuelve 403, comprobá la identidad, la API y el permiso exacto con los registros de auditoría. Evitá conceder roles de administrador general para sortear el fallo.

### Si cambia el plan o la visibilidad

Consultá `gh api repos/AldemaroCruz/ixbalam-studio/environments` y revisá la [disponibilidad de Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments). Si el plan deja de admitirlos, mantené los controles de CI y la publicación bloqueada. La solución prevista es recuperar un plan compatible y restablecer las protecciones y las tres variables en `production`.

Cualquier alternativa requiere aprobación y revisión aparte. Sin entorno, el token OIDC pierde el atributo `environment`. Habría que sustituir esa condición y su mapeo en WIF por una aprobación externa verificable, conservar las restricciones de repositorio, propietario, evento, rama, workflow, SHA y runner, y trasladar las tres variables a un ámbito controlado. Moverlas solas al repositorio o quitar la condición de entorno debilitaría el control. Este flujo no tiene esa alternativa activada.

## 3. Publicar más adelante

**El canal live es público** en los subdominios de Firebase aunque no hayas conectado el dominio. El correo y WhatsApp de la página también serán públicos.

Después de aprobar e integrar el PR en `main` y terminar la preparación, usá **Actions → Ixbalam Studio → Run workflow** y seleccioná `main`. Si dejás desmarcada la opción de publicar, se ejecutan únicamente los controles. Si la marcás, deben pasar ambas validaciones, `Security Gate` y la comprobación del entorno. El flujo compara el SHA remoto y la huella antes de pedir el token y vuelve a consultar la punta de `main` justo antes del release. Las publicaciones se serializan sin cancelar la que ya está en curso.

Una versión solo llega a live tras finalizar la carga y recibir el estado FINALIZED. La prueba posterior consulta por HTTPS los 24 recursos de `https://ID_SITIO.web.app` y compara bytes, tipos MIME y las ocho cabeceras de seguridad sin enviar credenciales. Un fallo posterior marca la corrida en rojo, pero la versión ya podría estar pública.

### Recuperación

En Firebase Console → Hosting → Historial de versiones, elegí una versión anterior conocida y seleccioná **Roll back**. Verificá la página restaurada y corregí el problema en otro PR. En el primer lanzamiento todavía no hay una versión previa. Si fuera necesario, deshabilitá el sitio desde la consola hasta corregirlo. La recuperación no requiere cambiar DNS.

## Documentación oficial

- [Firebase Hosting y publicación mediante API REST](https://firebase.google.com/docs/hosting/api-deploy)
- [Canales, versiones e historial](https://firebase.google.com/docs/hosting/manage-hosting-resources)
- [Permisos de Firebase Hosting](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasehosting)
- [Workload Identity Federation para pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
- [Buenas prácticas de seguridad para GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [Entornos de despliegue en GitHub](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
