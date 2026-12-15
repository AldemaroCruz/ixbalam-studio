# Infraestructura de Ixbalam Studio en GitHub Actions

**Estado inicial desactivado.** [Ixbalam Terraform](../.github/workflows/infra.yml) solo admite solicitudes manuales. El PR y los pushes a `main` ejecutan las pruebas de [Ixbalam Studio](../.github/workflows/ixbalam.yml). El merge no autoriza operaciones.

Confirmar por lectura las identidades administrativas y los buckets privados antes de operar. La [raíz administrativa](admin/README.md) y la de infraestructura usan ventanas excluyentes. Comprobar el estado de las habilitaciones antes de cada solicitud.

## Límites del alta

- `bootstrap` usa un [backend GCS preexistente](https://developer.hashicorp.com/terraform/language/backend/gcs) del proyecto administrativo, con prefijo `ixbalam/terraform/bootstrap`. El bucket que propone crear para la web no puede guardar el estado inicial.
- `hosting` usa el bucket `ixbalam-tf-<número del proyecto web>` que creó bootstrap, con prefijo `ixbalam/terraform/hosting`. Confirmar la titularidad y el número del proyecto antes de autorizar esta raíz.
- Ambas raíces usan el workspace `default`, estado remoto versionado, bloqueo nativo y una ejecución por raíz. GitHub no cancela la operación en curso. No se admite repetir un intento.
- Solo bootstrap admite la [importación declarativa](https://developer.hashicorp.com/terraform/language/block/import) de `google_project.web` mediante el ID de texto. Requiere un proyecto exclusivo ya creado y facturado y un estado inicial vacío. Verificar titularidad, carpeta, ausencia de otra gestión del proyecto y política e inventario de red antes de operar. Si el estado ya contiene el proyecto, solo se admite su lectura sin cambios.
- Contrastar ID, número, carpeta, nombre, etiquetas efectivas y facturación en Google antes del plan y de la reserva. El [importador fijado](https://github.com/hashicorp/terraform-provider-google/blob/v8.12.0/google/services/resourcemanager/resource_google_project.go) inicializa `auto_create_network` en verdadero. Al importar se permite normalizarlo a falso y reflejar las dos etiquetas existentes. No conceder permisos de modificación de red, alta de proyectos ni gestión de facturación. La importación figura en el recibo incluso con `no-op`. Tras aplicar, verificar en el runner el proyecto incorporado y el bucket con su número exacto.
- Las demás altas de bootstrap y hosting están limitadas a los recursos de [plan.mjs](checks/plan.mjs). Se rechazan la deriva, otras importaciones, bajas, movimientos y reemplazos. Hosting mantiene `enable_deploy=false`. La federación usa el número verificado del proyecto web.
- Después del alta, comprobar que la cuenta de Hosting, el pool y el proveedor estén desactivados y sin vínculos. [El proveedor 8.12.0](https://github.com/hashicorp/terraform-provider-google/blob/v8.12.0/google/services/resourcemanager/resource_google_service_account.go) aplica `disabled` al actualizar la cuenta. Si IAM la creó activa, exigir otro plan de hosting cuyo único cambio sea desactivar esa cuenta. Autorizar solo lectura y desactivación del recurso exacto para la corrección. Comprobar el resultado antes de iniciar la activación.
- Revisar los recursos existentes antes de cualquier alta. La asociación de Firebase con un proyecto es irreversible. La activación de Hosting requiere su propio plan. Una adopción, recuperación, migración o modificación adicional requiere otra revisión. No hay una ruta local de alta ni un encadenamiento de raíces.

## Configuración pendiente de autorización

El repositorio debe tener como variables `IXBALAM_INFRA_ENABLED` y la huella del destino de cada raíz autorizada, `IXBALAM_BOOTSTRAP_SHA256` o `IXBALAM_HOSTING_SHA256`. Solo el texto exacto `true` habilita el flujo. No duplicar estas variables a nivel de organización o entorno. Mantener la habilitación ausente hasta una decisión posterior.

Los entornos literales `infra-plan` e `infra-apply` deben existir previamente. Cada uno debe permitir únicamente la política personalizada de tipo rama `main`, sin etiquetas ni comodines. Impedir el bypass. En el modo predeterminado de `infra-apply` se exigen revisores personales autorizados y se bloquea la autoaprobación. Hacen falta dos personas distintas para solicitar y aprobar en ese modo. Si el plan de GitHub o los permisos no permiten estas restricciones y la consulta del historial de revisión, mantener bloqueado el acceso.

Cada entorno tendrá el mismo secreto de configuración por raíz aprobada, `IXBALAM_BOOTSTRAP_CONFIG` o `IXBALAM_HOSTING_CONFIG`. Son objetos JSON privados de campos de texto. No contienen claves de servicio ni tokens. No definirlos a nivel de repositorio u organización. No copiar sus contenidos en solicitudes, PR, logs ni artefactos.

| Campo | Alcance y significado |
| --- | --- |
| `admin_id`, `admin_number` | ID y número del proyecto administrativo autorizado para WIF y almacenamiento |
| `admin_bucket`, `plans_bucket` | `ixbalam-admin-tf-<número administrativo>` e `ixbalam-plans-<número administrativo>` |
| `project_id` | ID del proyecto exclusivo de la landing, distinto del administrativo |
| `billing_account`, `state_location` | Solo bootstrap. Cuenta aprobada y ubicación autorizada `US-CENTRAL1` |
| `folder_id` | Solo bootstrap. ID numérico obligatorio de la carpeta exclusiva |
| `project_number` | Número web confirmado en ambas raíces, distinto del administrativo |

Para cada raíz, la huella aprobada es el SHA-256 hexadecimal en minúsculas de los bytes UTF-8 del JSON compacto, con las claves ordenadas y sin salto final. La función `targetHash` define la representación exacta. La preparación privada y la aprobación de la configuración son externas al workflow. Preflight exige que exista la huella y el job protegido la recalcula antes de solicitar OIDC. Sin coincidencia se detiene. GitHub toma las variables al iniciar la solicitud. Ante un cambio de autorización, cancelar los trabajos pendientes y revisar la confianza externa.

## Identidades y permisos

Reservar dos pools independientes en el proyecto administrativo. Usar `ixbalam-infra-plan` e `ixbalam-infra-apply` como ID de pool y de la cuenta de servicio respectiva. El proveedor de cada pool se llama `github`. Cada proveedor debe confiar exclusivamente en su propia audiencia HTTPS y en el emisor `https://token.actions.githubusercontent.com`. Vincular solo la cuenta de su operación.

La [confianza OIDC](https://docs.github.com/en/actions/reference/security/oidc) debe exigir simultáneamente los siguientes atributos.

- `repository_id` igual a `1496864160`, `repository_owner_id` igual a `25622607` y `repository` igual a `AldemaroCruz/ixbalam-studio`.
- `ref_type` igual a `branch`, `ref` igual a `refs/heads/main` y `event_name` igual a `workflow_dispatch`.
- `workflow_ref` igual a `AldemaroCruz/ixbalam-studio/.github/workflows/infra.yml@refs/heads/main`, `workflow_sha` igual a `sha` y `run_attempt` igual a `1`.
- `runner_environment` igual a `github-hosted`. El entorno debe ser exactamente `infra-plan` para la primera identidad e `infra-apply` para la segunda.

El job previo solo lee GitHub. Consulta la última corrida push de `ixbalam.yml` del SHA, los jobs del intento vigente, el check de GitHub Actions, las reglas efectivas y el entorno. Se repiten las verificaciones tras la espera y antes de las operaciones. Los jobs protegidos usan [federación temporal](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) y un token de servicio de hasta 30 minutos. No se admiten claves persistentes. La cuenta de Firebase Hosting queda fuera de estos permisos.

| Identidad | Alcance mínimo que se debe revisar |
| --- | --- |
| Ambas | Lectura de metadatos de proyectos y buckets autorizados. Acceso limitado al prefijo de estado correspondiente y a su bloqueo. Verificar la inicialización del estado vacío antes del primer plan. |
| Plan | Leer los recursos necesarios, tomar y soltar el bloqueo, crear binario y recibo sin reemplazo. Sin modificación de recursos, escritura de estados existentes ni acceso al marcador de consumo. |
| Apply | Leer binario y recibo, crear exclusivamente el marcador de consumo y actualizar estado y recursos dentro del alcance aprobado para la raíz. Sin modificación del plan, de su recibo ni de la confianza administrativa. |
| Revisión privada | Lectura acotada del plan y recibo pertinentes, sin capacidad de aplicar, sobrescribir ni consumir el plan. |

Restringir mediante IAM las cuentas, proyectos, objetos y prefijos. No usar Owner ni Editor. Los buckets requieren acceso uniforme y prevención del acceso público en modo `enforced`. El almacén de planes debe ser exclusivo, sin versionado, retención, bloqueo predeterminado ni borrado recuperable, con una única regla de eliminación por antigüedad de un día. La eliminación física es asíncrona. La autorización caduca a los **60 minutos** de crear el binario en GCS, sin renovación. No conceder borrado ni sustitución del plan, recibo o marcador a las identidades del workflow.

## Operación por el propietario

Si la variable del repositorio `IXBALAM_SOLO_OWNER` vale exactamente `25622607`, únicamente el propietario AldemaroCruz puede solicitar plan y aplicación. Los dos dispatch deben pertenecer a su cuenta. La condición WIF de infraestructura debe exigir también el actor numérico exacto. El entorno infra-apply debe estar limitado a main y carecer de revisores obligatorios en esta modalidad. Si ya hay revisores, el control no los retira ni acepta una aprobación simulada. Con la variable ausente se conserva la revisión independiente.

En modo de propietario único, el job revisa en privado el plan con una política cerrada antes de guardarlo y antes de ejecutarlo. La segunda solicitud del propietario expresa la decisión de aplicar el plan exacto. No se exige otro revisor ni comentario. Leer la única línea `IXBALAM_PLAN_REF=` del job de plan exitoso. Validar el JSON como datos y comparar SHA, fase, run, intento, vencimiento y lista de cambios antes de enviar los campos de apply. La pérdida de revisión humana independiente aumenta el impacto de un compromiso de la cuenta del propietario.

## Activar la publicación

Después de preparar hosting con el acceso desactivado, reservar una ventana con `IXBALAM_ACTIVATION_ENABLED=true`. Usar `root=activation` para ambas solicitudes. Es una fase lógica con el mismo directorio, configuración, backend, bloqueo y grupo de concurrencia de hosting. El recibo y los objetos de plan tienen una fase distinta. Autorizar los prefijos privados correspondientes. Se exige production limitado exclusivamente a main.

Se admiten tres cambios de disabled de verdadero a falso (cuenta, pool y proveedor) y la creación de dos enlaces IAM exactos. La política verifica el emisor, las condiciones, el mapeo y las salidas. Se acepta una repetición sin cambios. Ante cualquier otra transición se exige revisión. Después de activar, cerrar ambas variables de habilitación. Para comprobar una activación existente usar su propia fase, nunca intentar recrear hosting.

La publicación es otro dispatch de ixbalam.yml desde main por el propietario con publicar=true. El job de infraestructura nunca publica el sitio. Los reintentos de publicación requieren una nueva solicitud.

## Solicitudes con revisión independiente (modo predeterminado)

1. **Plan.** En una etapa autorizada, solicitar `plan` para una sola raíz, con el SHA completo vigente de main. Dejar vacíos los cuatro campos de aplicación. Terraform 1.17.3 usa el lockfile de esa raíz en modo de solo lectura y proveedores 8.12.0. Si no hay altas, finaliza sin guardar un plan.
2. **Revisión privada.** Consultar el resumen y localizar en el bucket privado `ixbalam/v1/<raíz>/<run>/1/plan.bin` y `receipt.json`. El revisor autorizado debe disponer de un entorno privado aislado para examinar con Terraform 1.17.3 la generación exacta del plan y su contenido completo mediante la función de lectura `show`, sin acceso de escritura a GCP. Verificar previamente el SHA-256, el recibo, el destino y los permisos. Evitar copias persistentes, logs y artefactos. Si no existe ese canal de revisión o no es posible confirmar el alcance, no solicitar ni aprobar la aplicación.
3. **Apply.** Solicitar por separado `apply` con la misma raíz y SHA. Completar `plan_run`, `plan_attempt` (solo `1`), `generation` del binario y `sha256`. El revisor independiente debe confirmar en la aprobación de `infra-apply` el comentario exacto `sha256=<64 dígitos hexadecimales en minúsculas>`. No incluir datos de configuración. La aprobación del entorno pertenece a esa solicitud y el comentario solo contiene la huella.
4. El job verifica la procedencia en GitHub, el recibo, los bytes y la política de cambios. Reserva el objeto `used` mediante [creación condicional en GCS](https://cloud.google.com/storage/docs/request-preconditions). Solo una solicitud puede ganar. Revalida la rama, la CI, la aprobación y el vencimiento antes de ejecutar exclusivamente el archivo revisado. El marcador permanece incluso si falla la aplicación. Ante error, estado obsoleto o vencimiento, detenerse y exigir un nuevo plan y una nueva decisión.

El resumen público contiene únicamente identificadores de revisión y acciones permitidas. Los detalles privados y las respuestas de error de los proveedores no se envían a GitHub. Las pruebas de `node --test` emplean dobles sin credenciales. No acreditan la existencia de las identidades o buckets ni sustituyen una revisión real.

## Asociar el dominio raíz con el sitio activo

La fase manual `apex` de `infra.yml` asocia exclusivamente `ixbalam.studio` a `ixbalam-studio-1496864160`. No modifica la zona DNS, no crea `www` y no publica contenido. El recurso está protegido contra borrado. La creación puede iniciar la tramitación automática del certificado. No implica que la propiedad, el DNS o HTTPS ya estén verificados.

1. Verificar el sitio publicado y las asociaciones previas en Firebase. Confirmar el SHA actual de main con CI de push verde y el proyecto y número de `IXBALAM_HOSTING_CONFIG`. Preservar `IXBALAM_HOSTING_SHA256` y ambos entornos de infraestructura protegidos. Comprobar permisos solo en el proyecto web.
2. Con las ventanas de administración y activación cerradas, establecer `IXBALAM_SOLO_OWNER=25622607`, `IXBALAM_APEX_SHA` igual al SHA completo verificado e `IXBALAM_INFRA_ENABLED=true`, en ese orden. Mientras esté configurada la variable de SHA, las demás fases de infraestructura quedan bloqueadas. Limpiar las habilitaciones en caso de interrupción.
3. Solicitar `root=apex` y `operation=plan` con ese SHA. Se usa el directorio, backend y grupo de concurrencia de hosting, con `enable_deploy=true` y `enable_apex=true`. El binario y el recibo quedan en `ixbalam/v1/hosting/apex/<run>/1/`, dentro del prefijo privado de hosting. El recibo conserva la fase `apex`. No se amplía IAM del almacén. La única alta prevista es `google_firebase_hosting_custom_domain.apex[0]`. Los recursos activos deben permanecer sin cambios.
4. Verificar el recibo y tramitar la segunda solicitud con `operation=apply` y el mismo `root=apex` según el procedimiento de uso único. No aplicar un plan vacío. Tras el alta, no volver a las fases iniciales `hosting` o `activation` para administrar el dominio. Las fases futuras sobre el mismo estado deben conservar explícitamente los recursos existentes.
5. Cerrar primero la habilitación de infraestructura y retirar el SHA temporal y el modo de propietario único. Retirar solo los accesos temporales concedidos durante esta fase. Verificar el recurso por lectura privada con [customDomains.get](https://firebase.google.com/docs/reference/hosting/rest/v1beta1/projects.sites.customDomains/get). Con `wait_dns_verification=false` pueden quedar comprobaciones pendientes. Revisar `requiredDnsUpdates` y `cert.verification.dns` sin exponer valores de verificación en logs, PR ni artefactos públicos. Si el alta dio una respuesta ambigua, conciliar el estado de Terraform y Firebase antes de cualquier nuevo intento.
