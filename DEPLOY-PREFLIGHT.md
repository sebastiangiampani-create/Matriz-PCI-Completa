# Despliegue controlado V2 · 01/12/2026

## Alcance
Esta rama agrega el inventario y control individual de altas piloto. No certifica la homologación histórica ni habilita todas las escuelas. No cambia las claves, los contratos de guardado, los documentos curriculares ni el vendor.

## Orden de despliegue
1. Revisar y ejecutar `npm test` sobre esta rama. No fusionar si falla la suite.
2. Confirmar en Supabase que la migración de control `pci_release_control_v1` ya está aplicada (en producción fue aplicada mediante el conector). **No volver a ejecutarla**. Comprobar la existencia de las cuatro RPC `pci_release_*` y de las tablas `pci_workspace.release_control_v1` y `release_events_v1`. La migración está en `supabase/migrations/20261201220000_pci_release_control_v1.sql`.
3. Mantener `PCI_RELEASE_ENFORCED` ausente o distinto de `1` durante el primer despliegue. El sistema queda en modo observación.
4. Publicar primero la Edge Function `pci-multipci` de esta rama conservando exactamente la configuración de autenticación vigente; verificar la acción health y que devuelva `release_control: 1, release_enforced: false`. No modificar `pci-access` ni las claves existentes.
5. Publicar el frontend completo de la misma revisión en el entorno de prueba del sistema web. No mezclar módulos de commits distintos; invalidar únicamente la caché de archivos estáticos del servidor, nunca los datos locales de los navegadores.
6. Validar con la administración: inventario, filtros, acceso exclusivo de administrador, Oxford piloto y el resto según el inventario. Confirmar que no se exponen claves ni documentos de otras escuelas.
7. Validar con PCI y DIR de una escuela piloto: guardar asignaciones, volver a abrir, revisar planes, verificar revisión de Supabase. Probar también una escuela en espera y roles sin permiso. La versión desplegada debe permanecer en observación hasta aprobar las pruebas.
8. Para activar el control de altas, solo tras aprobar la revisión y asegurar el acceso histórico de las escuelas, configurar `PCI_RELEASE_ENFORCED=1` en la Edge Function; comprobar health. Este control bloquea únicamente nuevas altas de PCI para escuelas en espera o con origen modificado. No bloquea el guardado ni lectura de PCI ya creados.

## Reversión
Desactivar el flag de control si se produjo un bloqueo de altas. Si hay un problema de código, restaurar el frontend y la Edge Function de la revisión anterior verificada; la Edge anterior en producción era la versión 7. No eliminar las tablas de control ni restaurar automáticamente una copia de datos sobre cambios nuevos. Los datos de respaldo permanecen en `pci_resguardo_liberacion_20261201`.

## Restricciones
No habilitar masivamente ni declarar una certificación curricular completa. Los 76 contenidos históricos pendientes observados en Oxford requieren homologación explícita; las demás escuelas con trabajo previo requieren simulaciones y revisión. Antes de una migración masiva, verificar contenidos propios, textos, planes bimestrales, múltiples turnos, Media, Técnica y BA +15. El inventario incluye plantillas como revisión conservadora. El modo piloto no constituye aprobación de currículo. 
