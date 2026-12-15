# Infraestructura de Ixbalam Studio en GitHub Actions

**Estado inicial desactivado.** [Ixbalam Terraform](../.github/workflows/infra.yml) solo admite solicitudes manuales. El PR y los pushes a `main` ejecutan las pruebas de [Ixbalam Studio](../.github/workflows/ixbalam.yml). El merge no autoriza operaciones.

Quedan pendientes de confirmación las identidades WIF administrativas, el bucket remoto inicial y el almacén privado de planes. La [raíz administrativa](admin/README.md) requiere una primera confianza externa y su propio workflow manual. Su ventana y la de este flujo son excluyentes. Verificar la autorización del destino, la facturación, los entornos y la modalidad de revisión antes de operar. Si falta un requisito, mantener el flujo bloqueado. Ninguna prueba simulada demuestra los permisos en Google.

## Límites del alta

- `bootstrap` usa un [backend GCS preexistente](https://developer.hashicorp.com/terraform/language/backend/gcs) del proyecto administrativo, con prefijo `ixbalam/terraform/bootstrap`. El bucket que propone crear para la web no puede guardar el estado inicial.
- `hosting` usa el bucket `ixbalam-tf-<número del proyecto web>` que creó bootstrap, con prefijo `ixbalam/terraform/hosting`. Confirmar la titularidad y el número del proyecto antes de autorizar esta raíz.
- Ambas raíces usan el workspace `default`, estado remoto versionado, bloqueo nativo y una ejecución por raíz. GitHub no cancela la operación en curso. No se admite repetir un intento.
- En bootstrap y hosting la política admite altas de los recursos enumerados en [plan.mjs](checks/plan.mjs) y recursos esperados sin cambios. Estas dos raíces no tienen fuentes externas de datos. Se rechazan las operaciones fuera de la lista, la deriva, las importaciones, las bajas, las actualizaciones y los reemplazos. No se admiten permisos de publicación. Hosting mantiene `enable_deploy=false`.
- Revisar los recursos existentes antes de cualquier alta. La asociación de Firebase con un proyecto es irreversible. La activación de Hosting requiere su propio plan. Una adopción, recuperación, migración o modificación adicional requiere otra revisión. No hay una ruta local de alta ni un encadenamiento de raíces.

## Configuración pendiente de autorización

El repositorio debe tener como variables `IXBALAM_INFRA_ENABLED` y la huella del destino de cada raíz autorizada, `IXBALAM_BOOTSTRAP_SHA256` o `IXBALAM_HOSTING_SHA256`. Solo el texto exacto `true` habilita el flujo. No duplicar estas variables a nivel de organización o entorno. Mantener la habilitación ausente hasta una decisión posterior.

Los entornos literales `infra-plan` e `infra-apply` deben existir previamente. Cada uno debe permitir únicamente la política personalizada de tipo rama `main`, sin etiquetas ni comodines. Impedir el bypass. En el modo predeterminado de `infra-apply` se exigen revisores personales autorizados y se bloquea la autoaprobación. Hacen falta dos personas distintas para solicitar y aprobar en ese modo. Si el plan de GitHub o los permisos no permiten estas restricciones y la consulta del historial de revisión, mantener bloqueado el acceso.

Cada entorno tendrá el mismo secreto de configuración por raíz aprobada, `IXBALAM_BOOTSTRAP_CONFIG` o `IXBALAM_HOSTING_CONFIG`. Son objetos JSON privados de campos de texto. No contienen claves de servicio ni tokens. No definirlos a nivel de repositorio u organización. No copiar sus contenidos en solicitudes, PR, logs ni artefactos.

| Campo | Alcance y significado |
| --- | --- |
| `admin_id`, `admin_number` | ID y número del proyecto administrativo autorizado para WIF y almacenamiento |
| `admin_bucket`, `plans_bucket` | Nombres distintos del bucket inicial y del almacén de planes del proyecto administrativo |
| `project_id` | ID del proyecto exclusivo de la landing, distinto del administrativo |
| `billing_account`, `state_location` | Solo bootstrap. Cuenta aprobada y ubicación autorizada `US-CENTRAL1` |
| `folder_id` | Solo bootstrap. ID de carpeta o cadena vacía si no corresponde |
| `project_number` | Solo hosting. Número del proyecto de la web ya confirmado |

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
