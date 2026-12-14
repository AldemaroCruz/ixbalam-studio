# Ixbalam Studio · Validación de infraestructura

El job `security` valida Terraform en GitHub Actions sin conexión a Google. El repositorio no incluye un workflow de aplicación de infraestructura. El aprovisionamiento, la publicación y la recuperación quedan reservados a GitHub Actions.

## Decisiones y límites

- Terraform CLI 1.17.3 autogestionado y proveedores oficiales google y google-beta 8.12.0. Firebase Hosting se gestiona mediante google-beta. Se incluyen ambos archivos de bloqueo de proveedores. No hay módulos remotos ni se usa HCP Terraform.
- `bootstrap/` crea un proyecto nuevo con facturación, sin red por defecto, y un bucket GCS privado, versionado y protegido contra destrucción. Eliminar la red automática durante el alta puede habilitar Compute Engine. La ubicación del bucket y la facturación deben ser decisiones explícitas. No se presupone ningún identificador comercial.
- `hosting/` habilita APIs, agrega Firebase al proyecto y prepara el sitio predeterminado. No sube una versión, registra dominios ni administra DNS. Se crea una cuenta dedicada, un rol personalizado y un proveedor federado deshabilitados para uso por GitHub hasta solicitar su activación. El rol se crea sin asignar.
- `modules/trust/` usa el ID de AldemaroCruz (25622607), el ID del repositorio (1496864160), la ruta de workflow y los demás requisitos del commit 7928d73733dd044c6980da1ba7d61ea0019d6043. Si cambia esa identidad, revisá tanto el módulo como el workflow. Mantené el pool exclusivo para ese proveedor.
- El publicador solo debe tener los permisos firebasehosting.sites.get y firebasehosting.sites.update en el proyecto dedicado. La administración de Terraform debe usar una identidad distinta. Nunca des al publicador permisos para modificar su propia confianza, administrar IAM ni acceder al bucket.
- Estas raíces suponen un alta desde cero. Si hay un proyecto, sitio, bucket o confianza previamente creado, inventariá y adaptá los recursos o importalos antes de planificar. No gestiones el mismo recurso con dos herramientas.

## Comprobaciones de CI sin credenciales

El paso de Terraform de `security` ejecuta `bash infra/checks/linux-ci.sh` en un runner GitHub efímero Ubuntu x86-64 con solo lectura del contenido. No usa entorno de producción, OIDC ni credenciales de Google. El script verifica el SHA-256 del CLI antes de abrir el ZIP. Los proveedores quedan fijados por los archivos de bloqueo. El runner comprueba el formato de todo el árbol y ejecuta `init -backend=false -input=false -lockfile=readonly`, `validate` y `test` en cada raíz.

| Raíz | Qué comprueba |
| --- | --- |
| `modules/trust` | ID numérico, condiciones exactas del emisor y permisos de Hosting. Sin proveedores externos. |
| `bootstrap` | Privacidad, versionado y protección del estado y validación del proyecto. Google simulado. |
| `hosting` | Publicación desactivada por defecto y permisos del caso de activación simulado. Google y Google Beta simulados. |

Cada caso usa `command = plan`. Las pruebas de recursos usan [proveedores simulados](https://developer.hashicorp.com/terraform/language/tests/mocking). El único caso con `enable_deploy = true` es una simulación aislada. Un fallo de instalación, formato, esquema o pruebas detiene el job y hace fallar Security Gate. Los resultados no confirman la disponibilidad de recursos ni los permisos reales en Google.

## Fase posterior de infraestructura, exclusivamente en GitHub Actions

Ambos requisitos están **pendientes de confirmación**. El repositorio y la configuración visible de GitHub no acreditan una identidad de infraestructura autorizada ni un backend remoto inicial. El [backend GCS](https://developer.hashicorp.com/terraform/language/backend/gcs) necesita un bucket preexistente.

1. Hace falta una identidad de infraestructura previa y autorizada que confíe en un workflow independiente de GitHub Actions. El proveedor WIF creado en hosting está limitado a la publicación de la landing y no sirve para crear su propio proyecto.
2. Hace falta un bucket GCS de administración ya disponible para el estado de bootstrap, con permisos mínimos, versionamiento y acceso público bloqueado. Nunca usar el disco efímero del runner como única copia. Si falta alguno de estos requisitos, detener el alta hasta acordar un mecanismo inicial desde GitHub Actions. No introducir claves de larga duración ni usar como sustituto otros proyectos.

En un PR posterior, diseñar el workflow de infraestructura con identidad independiente, protegida por rama main, ID de repo, ID de propietario, ruta del workflow, evento manual y entorno de infraestructura. Repetir los controles sobre el SHA actual. Comprobar antes de cada operación que main sigue en el SHA aprobado. No darle acceso al estado al workflow que publica el sitio.

- Bootstrap debe usar el backend de administración con prefijo exclusivo para Ixbalam. Se requieren ID de proyecto disponible, cuenta de facturación aprobada, ubicación autorizada y carpeta opcional. No registrar datos sensibles en Git ni en logs.
- Hosting debe usar el bucket privado que creó bootstrap con otro prefijo. Verificar la titularidad del proyecto y del sitio. Si ya existen, acordar importación antes de continuar. La asociación a Firebase no se puede retirar. Mantener enable_deploy=false hasta aprobar el acceso.
- Separar plan y aplicación. Aprobar explícitamente el SHA y la huella del plan, impedir ejecuciones concurrentes y limitar acceso, exposición y retención del plan. En un repositorio público nunca guardar planes con secretos en artefactos visibles. Si el plan cambia o queda obsoleto, exigir revisión nueva. No autorizar un apply por el mero hecho de hacer merge.
- La activación de WIF para Hosting requiere un plan adicional con enable_deploy=true y comprobar la restricción del entorno production a main. La salida production_variables alimentará las tres variables de GitHub. El workflow ixbalam.yml solo publicará el sitio mediante workflow_dispatch, publicar=true y todos los controles aprobados. Un release en web.app ya es público. No cambiar DNS en esta etapa.
- Para una reversión de código, integrar el cambio por PR y publicar el nuevo SHA mediante el mismo workflow protegido. Ante errores de infraestructura, revisar el estado remoto y generar un plan de recuperación separado. No ejecutar cambios por fuera de GitHub Actions.

## Referencias

- [Verificar Terraform](https://developer.hashicorp.com/terraform/tutorials/cli/verify-archive)
- [Estado y bloqueo en GCS](https://developer.hashicorp.com/terraform/language/backend/gcs)
- [Pruebas con proveedores simulados](https://developer.hashicorp.com/terraform/language/tests/mocking)
- [Firebase con Terraform](https://firebase.google.com/docs/projects/terraform/get-started)
- [Federación de identidad para GitHub Actions](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
