# Ixbalam Studio · GitHub Actions y Firebase Hosting

La landing estática 1.0.0 se valida en cada PR hacia `main`, en cada push a `main` y en cada ejecución manual. El valor inicial de `publicar` es `false`. CI funciona sin proyecto de Google Cloud y sin variables de despliegue.

El repositorio autorizado es [AldemaroCruz/ixbalam-studio](https://github.com/AldemaroCruz/ixbalam-studio). Su propietario tiene el ID `25622607` y el repositorio tiene el ID `1496864160`. La rama por defecto es `main`. El repositorio es público y la API de GitHub confirmó acceso a Environments. En la preparación inicial no había ningún entorno configurado. Las instrucciones de infraestructura y publicación quedan para una aprobación posterior.

## 1. Validación continua

El flujo se define en `.github/workflows/ixbalam.yml`, `ci/` e `infra/checks/`. Usá Node.js 24 actualizado y los módulos nativos. El [README](README.md) explica cómo ejecutar las pruebas de navegador. GitHub usa un runner efímero por job. En Ubuntu se abre Chrome en la pantalla virtual Xvfb para probar el puntero de escritorio y el movimiento reducido.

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
| Secretos y seguridad del workflow | Gitleaks sobre la historia de Git y la carpeta pública, actionlint sobre los workflows y validación de Terraform en las cuatro raíces |
| Security Gate | Exige `success` tanto en `site` como en `security`. Cualquier otro resultado bloquea el flujo. |

`Security Gate` usa `always()` para evaluar los resultados incluso si falla o se omite una dependencia. No descarga código ni necesita permisos. En el registro imprime los dos resultados y termina con código 1 ante `failure`, `cancelled`, `skipped` o cualquier valor desconocido. Si se cancela toda la corrida, GitHub también puede cancelar el propio gate. El despliegue exige el éxito explícito de ambos controles, del gate y de la verificación del entorno. Solo el job de despliegue puede solicitar un token OIDC.

El job de seguridad descarga [Gitleaks 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) y [actionlint 1.7.12](https://github.com/rhysd/actionlint/releases/tag/v1.7.12) desde sus versiones oficiales. Comprueba los SHA-256 fijados en el workflow antes de extraer los binarios. Se descarga el historial completo y se censuran los hallazgos. Un fallo de instalación o ejecución detiene el proceso. Si se detecta un secreto real, revocalo o rotalo antes de corregir el historial. No copies el hallazgo en el PR.

El [ruleset 29520048](https://github.com/AldemaroCruz/ixbalam-studio/rules/29520048) exige PR, resolución de conversaciones, rama actualizada y `Security Gate` de GitHub Actions (ID `15368`). Bloquea eliminación y force push. No hay excepciones de bypass.

Revisá especialmente los cambios en `.github/workflows/`, `ci/`, `dist/_headers` y las pruebas. Cuando haya otra persona con permisos para revisar, exigí su aprobación para estos cambios. Quien pueda editar el workflow puede alterar las condiciones del gate. GitHub puede aceptar un control obligatorio omitido o neutral. Por eso el gate debe ejecutarse ante dependencias omitidas y conservar un nombre único.

### Alcance de la validación

- Se espera `dist/` versionado. El job de publicación obtiene el mismo SHA en otro runner y vuelve a calcular la huella antes de autenticarse. No instala dependencias del proyecto ni ejecuta un build con credenciales.
- El archivo `ci/public-files.txt` enumera exactamente los recursos permitidos. Agregá cada nuevo recurso de forma intencional. La política de `dist/_headers` se convierte en configuración global de Hosting y se excluye del contenido web.
- El paquete 1.0.0 no necesita dependencias de npm. Si se incorporan, la validación se detendrá hasta integrar instalación con lockfile y auditoría. Si el sitio pasa a generarse con una compilación, usá un artefacto por ejecución con hash validado, compilado antes de solicitar acceso a Google.
- Las respuestas simuladas cubren fallos de carga, cambios de contenido, cambios en la rama y errores de publicación. Los permisos reales de Google y las cabeceras de la CDN quedan pendientes de verificación.

Para revisar una corrida, usá `gh run list --branch NOMBRE_DE_RAMA`, `gh run watch ID --exit-status` y `gh pr checks NUMERO`. En un PR se omiten los dos jobs de producción.

## 2. Infraestructura y publicación por GitHub Actions

El job `security` valida [Terraform](infra/README.md) después de actionlint y Gitleaks. Usa un runner efímero con lectura de contenido, sin entorno, OIDC ni credenciales de Google. Comprueba el formato, inicializa sin backend con los archivos de bloqueo en modo de solo lectura, valida el esquema y ejecuta pruebas con planes simulados. Un fallo en cualquier raíz hace fallar el job y el Security Gate.

### Requisitos antes de la primera operación real

1. Autorizar una identidad WIF exclusiva de infraestructura y un backend GCS de administración ya disponible para el estado inicial. Ambos están pendientes de confirmación. El publicador del sitio no recibe permisos de infraestructura ni acceso al estado.
2. Revisar los requisitos del [workflow manual de infraestructura](infra/OPERACIONES.md). Está desactivado por defecto y separa plan y aplicación en dos solicitudes. Se exigen el SHA vigente de main y el plan exacto. La revisión independiente es la opción predeterminada. El modo de propietario único tiene condiciones específicas en la guía de operaciones. Un merge solo valida. La migración y la recuperación requerirán procedimientos propios en GitHub Actions.
3. Confirmar el proyecto dedicado, la cuenta de facturación, la ubicación del estado y los recursos existentes. Tras autorizar la infraestructura, preparar Hosting con `enable_deploy=false`. Activar su identidad en un plan separado y aprobado.
4. Para la publicación, el entorno `production` debe admitir exclusivamente la rama `main`. El job `production-check` valida esta restricción antes del job con OIDC. Si falta el entorno o la regla, el flujo se detiene. El token de Hosting dura 300 segundos y usa el alcance `firebase.hosting`.
5. Las tres variables del entorno `production` provendrán de la salida `production_variables` del plan de activación aplicado. No son claves.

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

Para recuperar una versión conocida, prepará un PR que restaure el contenido verificado. Tras integrar el cambio y comprobar el nuevo SHA de `main`, autorizá otra publicación mediante el mismo workflow de GitHub Actions. Si aún no hay una versión estable, corregí el sitio mediante un PR. Para problemas de infraestructura, exigí un plan de recuperación separado y aprobado. No se admite una reversión local ni desde la consola.

## Documentación oficial

- [Firebase Hosting y publicación mediante API REST](https://firebase.google.com/docs/hosting/api-deploy)
- [Canales, versiones e historial](https://firebase.google.com/docs/hosting/manage-hosting-resources)
- [Permisos de Firebase Hosting](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasehosting)
- [Workload Identity Federation para pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
- [Buenas prácticas de seguridad para GitHub Actions](https://docs.github.com/en/actions/reference/security/secure-use)
- [Entornos de despliegue en GitHub](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
