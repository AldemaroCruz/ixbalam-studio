## Publicación de Ixbalam Studio

Los despliegues, cambios de infraestructura, reversiones y publicaciones en GCP se ejecutan exclusivamente a través de GitHub Actions. Los PR y los pushes a main solo validan. La activación requiere una decisión explícita en GitHub Actions sobre el SHA vigente de main, con Security Gate aprobado, entorno protegido e identidad temporal OIDC/WIF de mínimo privilegio. Los planes reales y las aplicaciones de Terraform deben tener identidad y entorno separados de Firebase Hosting.

Los controles locales se limitan a validaciones sin credenciales. No ejecutar publicaciones, operaciones de escritura en GCP, migraciones de estado ni restauraciones desde una estación local, Cloud Shell, la consola web o una sesión de Codex. Si falta un requisito de confianza, estado remoto o autorización, documentarlo y detener la etapa afectada. No sustituirlo por claves estáticas, tokens personales ni un acceso alternativo.
