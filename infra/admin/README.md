# Arranque administrativo de Ixbalam

La CI valida esta raíz con proveedores simulados. Solo [Ixbalam Admin](../../.github/workflows/admin.yml) puede operarla bajo la primera confianza independiente. El workflow de infraestructura habitual no puede seleccionarla ni darse de alta a sí mismo. Las dos cuentas que define quedan separadas de la identidad previa de arranque y del publicador de Firebase.

## Requisitos externos

1. Verificar que exista una relación inicial OIDC/WIF autorizada para GitHub Actions de Ixbalam, exclusivamente para el propietario y su repositorio. Confirmar proyecto administrativo dedicado, identidad, límites, emisor, audiencia, workflow, entorno protegido, rama, actor y SHA. Si falta la primera relación de confianza, detener la fase. No sustituirla por claves, credenciales de otro proyecto ni una ejecución local.
2. Confirmar la cuenta personal de facturación de forma privada, su titularidad, el vínculo de referencia y la autorización para el proyecto nuevo. No trasladar credenciales, roles, recursos ni estado de otro proyecto.
3. Antes de inicializar Terraform la identidad inicial deberá verificar y usar un [backend GCS](https://developer.hashicorp.com/terraform/language/backend/gcs) preexistente y exclusivo para el estado de administración, privado, versionado, con acceso uniforme, prevención del acceso público y ubicación `US-CENTRAL1`. El prefijo de esta raíz es `ixbalam/terraform/admin`. Nunca inicializarla sobre un bucket que deba crear. Reservar la gestión de ese estado a la vía inicial.
4. Cuando exista la vía de arranque, confirmar sus permisos efectivos y el ámbito exacto antes de operar en Actions. Aportar `admin_id` y `admin_number` como texto privado. Reconciliar primero cualquier recurso existente y detenerse ante coincidencias no verificadas. Separar el plan privado de su aplicación sobre el mismo SHA, con control de generación, caducidad y consumo. Ningún merge autoriza un plan real.

## Primera confianza externa

La vía autorizada previa debe habilitar en el proyecto administrativo dedicado la federación directa del pool `ixbalam-seed` y su único proveedor `github`. No reutilizar pools, cuentas, proyectos o almacenamiento de otro producto. Sin esa confianza externa GitHub no puede concederse acceso a Google.

- Emisor `https://token.actions.githubusercontent.com`. Única audiencia `https://iam.googleapis.com/projects/NUMERO_ADMIN/locations/global/workloadIdentityPools/ixbalam-seed/providers/github`. Sustituir el marcador exclusivamente por el número confirmado.
- Mapear `google.subject` a `assertion.repository_id + ':' + assertion.environment`. Usar solo los sujetos exactos `1496864160:admin-plan` y `1496864160:admin-apply` para sus permisos respectivos. No admitir un pool completo. El token STS se utiliza directamente, sin delegar otra cuenta.
- Exigir simultáneamente esta condición del proveedor y la audiencia configurada. Limitar la autorización inicial a la ventana aprobada y al SHA verificado cuando sea posible.

```cel
assertion.repository_id == '1496864160' &&
assertion.repository_owner_id == '25622607' &&
assertion.repository == 'AldemaroCruz/ixbalam-studio' &&
assertion.actor_id == '25622607' &&
assertion.event_name == 'workflow_dispatch' && assertion.run_attempt == '1' &&
assertion.ref == 'refs/heads/main' && assertion.ref_type == 'branch' &&
assertion.workflow_ref == 'AldemaroCruz/ixbalam-studio/.github/workflows/admin.yml@refs/heads/main' &&
assertion.workflow_sha == assertion.sha &&
assertion.runner_environment == 'github-hosted' &&
assertion.environment in ['admin-plan', 'admin-apply']
```

Verificar las API de IAM, STS, Resource Manager, Cloud Billing y Storage, así como los permisos efectivos de cada sujeto. Revisar la política heredada. Bloquear el alta si existen accesos ajenos o no se puede delimitar el proyecto.

| Sujeto | Alcance necesario en la vía inicial |
| --- | --- |
| Ambos | Lectura del proyecto administrativo, su relación de facturación, metadatos de sus dos buckets iniciales y recursos del plan. Listado solo del bucket de estado. Lectura y bloqueo del estado propio. |
| `admin-plan` | Alta inicial del objeto de estado vacío, sin sobrescribirlo. Crear exclusivamente los dos objetos de plan y recibo, sin borrar, reemplazar ni consumir. Sin permisos de modificación de recursos. |
| `admin-apply` | Leer los dos objetos del plan y crear exclusivamente su marcador de consumo. Actualizar el estado administrativo y su bloqueo. Solo durante `seed` permitir `storage.buckets.create` en el proyecto administrativo. |
| `admin-apply` durante Terraform | Habilitar únicamente los servicios previstos. Crear las dos identidades de infraestructura, sus pools y proveedores, los dos buckets, los roles personalizados y sus enlaces acotados. Revisar especialmente las autorizaciones para cambiar IAM. Nunca otorgar permisos de proyecto a nivel de organización ni al publicador. |

Para el almacenamiento inicial, las rutas de bloqueo y estado son `ixbalam/terraform/admin/default.tflock` y `ixbalam/terraform/admin/default.tfstate`. El almacén de planes se limita a `ixbalam/v1/admin/<run>/1/` y los nombres `plan.bin`, `receipt.json` y `used`. Verificar con el administrador que el acceso no se extienda a objetos de otras fases.

## Secuencia exclusiva en Actions

1. Usar los entornos `admin-plan` y `admin-apply`, cada uno con una única política de rama `main` y sin bypass. La modalidad exige `IXBALAM_SOLO_OWNER=25622607`. Cerrar las ventanas de `infra.yml` y de activación antes de abrir la administrativa.
2. Verificar el proyecto administrativo, titularidad personal y asociación de facturación externamente. El secreto de cada entorno `IXBALAM_ADMIN_CONFIG` contiene solo cinco campos de texto. Son `admin_id`, `admin_number`, `billing_account`, `project_id` y `project_number`. Los dos últimos son cadenas vacías inicialmente. Nunca ingresar datos privados como inputs de Actions. Comprobar su huella canónica `IXBALAM_ADMIN_SHA256` mediante `targetHash`. Solo entonces habilitar `IXBALAM_ADMIN_ENABLED=true`.
3. Si ambos almacenes previos faltan, abrir exclusivamente `IXBALAM_SEED_ENABLED=true` y solicitar `operation=seed`, `root=admin` y el SHA completo de main. Es la única operación previa al backend, mediante [inserción de buckets en GCS](https://docs.cloud.google.com/storage/docs/json_api/v1/buckets/insert) en el job protegido. Comprueba facturación y ausencia de ambos destinos antes de crear `ixbalam-seed-tf-<número>` versionado e `ixbalam-seed-plans-<número>` con caducidad de un día. Ambos son privados y de acceso uniforme en `US-CENTRAL1`. No ejecuta Terraform, no modifica IAM y no admite actualizaciones ni eliminaciones. Cerrar la variable de seed inmediatamente. Si existe un almacén previo, un error o un resultado parcial, detener el alta y conciliar por lectura antes de actuar. Nunca reintentar a ciegas.
4. Con los almacenes verificados, usar `root=admin` en dos solicitudes independientes de [plan y aplicación](../OPERACIONES.md). El workflow controla la CI vigente, el entorno, emisor, actor y SHA antes de solicitar OIDC. La aplicación admite solo el binario exacto aprobado por generación, SHA-256, intento y run, con reserva de un solo uso. [La política](../checks/admin.mjs) rechaza otros recursos, cambios de IAM imprevistos, actualizaciones, importaciones o bajas.
5. Cerrar `IXBALAM_ADMIN_ENABLED` antes de bootstrap. Tras verificar el proyecto web, su número y el bucket de hosting, completar los dos campos web y recalcular la huella. Abrir una segunda ventana administrativa para autorizar solo los accesos al estado web por un nuevo plan y aplicación. Cerrar las ventanas ante cualquier pausa. Retirar la confianza inicial mediante la vía administrativa autorizada cuando ya no sea necesaria.

## Recursos y restricciones

Para crear y releer los pools, comprobar también el permiso de lectura `iam.workloadIdentityPools.getAttestationRules`. El [proveedor fijado](https://github.com/hashicorp/terraform-provider-google/blob/v8.12.0/google/services/iambeta/resource_iam_workload_identity_pool.go#L586-L599) consulta las reglas aun sin haberlas configurado. Si se interrumpe el alta, comparar el inventario de IAM con el estado remoto. Una propuesta de reemplazo sigue bloqueada, incluso si Google informa que el pool está activo.

- La raíz comprueba el ID y número de un proyecto administrativo exclusivo con prefijo `ixbalam-admin-`. Propone los buckets de estado de bootstrap y de planes en `US-CENTRAL1`, el primero versionado y el segundo con eliminación por antigüedad de un día. La ventana de aprobación del plan es de una hora.
- Define una cuenta, un pool y un proveedor distintos para plan y apply. La confianza se limita al actor `25622607`, al propietario y repositorio numéricos, al emisor de GitHub, al SHA de main, al workflow manual de infraestructura, al primer intento, al entorno de cada operación, a su audiencia y a runners alojados por GitHub.
- Los roles de GCS se asignan por bucket y por objeto. El acceso de lectura a metadatos y el listado del backend se limitan al bucket correspondiente. El primer init puede crear un estado vacío. La identidad de plan no tiene permiso para eliminar o sobrescribir el estado. El bloqueo se limita a `default.tflock`.
- Los objetos privados de plan usan los prefijos de bootstrap, hosting y activation. Solo plan crea el binario y el recibo. Solo apply puede leerlos y crear el marcador de consumo. No se autoriza su eliminación o reemplazo. El publicador queda excluido.
- `verified_web` se omite en el primer plan. Tras comprobar el proyecto web creado por bootstrap, su número y su bucket de estado, una decisión separada permite asignar los permisos del backend de hosting. El acceso de activation comparte ese mismo estado.

## Comprobaciones que no puede resolver la CI

Antes del alta se debe comprobar el permiso `resourcemanager.projects.create` en el padre propio autorizado, la lectura de la cuenta de facturación, `billing.resourceAssociations.create` en esa cuenta y `resourcemanager.projects.createBillingAssignment` sobre el destino. Verificar también el alcance de las operaciones de servicios, IAM y Firebase sobre el proyecto web. Los permisos para administrar el proyecto y la facturación se deben conciliar con la política externa una vez identificado el ámbito. Esta raíz no otorga privilegios globales, Owner ni Editor. Bloquear la operación si no se pueden acotar los permisos o si la creación heredaría privilegios no autorizados.

Verificar en privado los permisos efectivos, el estado remoto y el inventario tras cada operación. Si se interrumpe una aplicación, comprobar el resultado parcial antes de solicitar otro plan. No se almacenan estados, planes ni parámetros privados en GitHub.

Referencias de Google sobre [federación para pipelines](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [creación de proyectos](https://cloud.google.com/resource-manager/docs/creating-managing-projects) y [vinculación de facturación](https://cloud.google.com/billing/docs/how-to/modify-project).
