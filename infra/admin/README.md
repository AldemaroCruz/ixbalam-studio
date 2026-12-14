# Arranque administrativo de Ixbalam

Esta raíz solo se valida en CI con proveedores simulados. `infra.yml` no puede seleccionarla ni darse de alta a sí mismo. Las dos cuentas que define quedan separadas de la identidad previa de arranque y del publicador de Firebase.

## Requisitos externos

1. Verificar que exista una relación inicial OIDC/WIF autorizada para GitHub Actions de Ixbalam, exclusivamente para el propietario y su repositorio. Confirmar proyecto administrativo dedicado, identidad, límites, emisor, audiencia, workflow, entorno protegido, rama, actor y SHA. Si falta la primera relación de confianza, detener la fase. No sustituirla por claves, credenciales de otro proyecto ni una ejecución local.
2. Confirmar la cuenta personal de facturación de forma privada, su titularidad, el vínculo de referencia y la autorización para el proyecto nuevo. No trasladar credenciales, roles, recursos ni estado de otro proyecto.
3. La identidad inicial deberá verificar y usar un [backend GCS](https://developer.hashicorp.com/terraform/language/backend/gcs) preexistente y exclusivo para el estado de administración, privado, versionado, con acceso uniforme, prevención del acceso público y ubicación `US-CENTRAL1`. El prefijo de esta raíz es `ixbalam/terraform/admin`. Nunca inicializarla sobre un bucket que deba crear. Reservar la gestión de ese estado a la vía inicial.
4. Cuando exista la vía de arranque, confirmar sus permisos efectivos y el ámbito exacto antes de operar en Actions. Aportar `admin_id` y `admin_number` como texto privado. Reconciliar primero cualquier recurso existente y detenerse ante coincidencias no verificadas. Separar el plan privado de su aplicación sobre el mismo SHA, con control de generación, caducidad y consumo. Ningún merge autoriza un plan real.

## Recursos y restricciones

- La raíz comprueba el ID y número de un proyecto administrativo exclusivo con prefijo `ixbalam-admin-`. Propone los buckets de estado de bootstrap y de planes en `US-CENTRAL1`, el primero versionado y el segundo con eliminación por antigüedad de un día. La ventana de aprobación del plan es de una hora.
- Define una cuenta, un pool y un proveedor distintos para plan y apply. La confianza se limita al actor `25622607`, al propietario y repositorio numéricos, al emisor de GitHub, al SHA de main, al workflow manual de infraestructura, al primer intento, al entorno de cada operación, a su audiencia y a runners alojados por GitHub.
- Los roles de GCS se asignan por bucket y por objeto. El acceso de lectura a metadatos y el listado del backend se limitan al bucket correspondiente. El primer init puede crear un estado vacío. La identidad de plan no tiene permiso para eliminar o sobrescribir el estado. El bloqueo se limita a `default.tflock`.
- Los objetos privados de plan usan los prefijos de bootstrap, hosting y activation. Solo plan crea el binario y el recibo. Solo apply puede leerlos y crear el marcador de consumo. No se autoriza su eliminación o reemplazo. El publicador queda excluido.
- `verified_web` se omite en el primer plan. Tras comprobar el proyecto web creado por bootstrap, su número y su bucket de estado, una decisión separada permite asignar los permisos del backend de hosting. El acceso de activation comparte ese mismo estado.

## Comprobaciones que no puede resolver la CI

Antes del alta se debe comprobar el permiso `resourcemanager.projects.create` en el padre propio autorizado, la lectura de la cuenta de facturación, `billing.resourceAssociations.create` en esa cuenta y `resourcemanager.projects.createBillingAssignment` sobre el destino. Verificar también el alcance de las operaciones de servicios, IAM y Firebase sobre el proyecto web. Los permisos para administrar el proyecto y la facturación se deben conciliar con la política externa una vez identificado el ámbito. Esta raíz no otorga privilegios globales, Owner ni Editor. Bloquear la operación si no se pueden acotar los permisos o si la creación heredaría privilegios no autorizados.

Verificar en privado los permisos efectivos, el estado remoto y el inventario tras cada operación. Si se interrumpe una aplicación, comprobar el resultado parcial antes de solicitar otro plan. No se almacenan estados, planes ni parámetros privados en GitHub.

Referencias de Google sobre [federación para pipelines](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [creación de proyectos](https://cloud.google.com/resource-manager/docs/creating-managing-projects) y [vinculación de facturación](https://cloud.google.com/billing/docs/how-to/modify-project).
