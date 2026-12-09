# Interfaz de transferencia con el contrato FG / 09-12-2026

Rama de continuidad: fix/continuidad-curricular-20261209. No contiene la tabla
de equivalencias ni el adaptador de homologación; se esperan de la rama de
Claude. No modificar docs/CONTRATO-EQUIVALENCIAS.md, data/homologacion ni
src/homologacion desde esta rama.

- El contrato debe emitir reason (fundamento) y reviewer (equipo revisor):
  matchMatrixToV2Fg los exige. referenceVersion = fg-sec-aprende-v2/1.
- Validar hashes sobre los catálogos completos devueltos por loadMatrixContents
  y loadV2Fg, con serialización determinista acordada. La FG del navegador
  puede excluir Naturales de 5.º para la orientación Ciencias Naturales;
  NO usar esa vista filtrada para validar el hash global.
- Las decisiones negativas con revisión aprobada se pasan como
  decisionesNoTransferibles al migrador. Se conserva el contenido original y
  se bloquea tanto el cruce directo como el de otro año. Las propuestas
  pendientes no son aprobaciones. Toda homologación aprobada se vuelve a
  contrastar contra el contrato actual del motor; no se mezcla el catálogo
  técnico, BA +15 ni Tutoría con FG de Media.
- Un cruce exacto de otro año conserva su año de catálogo y su ubicación.
  No reutilizar una aprobación de un año distinto. El estado adicional
  equivalente-otro-anio requiere un contrato explícito de año de destino
  y pruebas de cobertura antes de admitirse en approvedMappings.
- El componente prepararContratoEquivalencias recibe el adaptador validado
  (sin dependencia estática de archivos todavía ausentes). La función
  cargarContratoEquivalenciasFg fallará explícitamente si la tabla no existe,
  cambia el catálogo o falta el adaptador. No inventar equivalencias.
- Antes de conectar este componente a la habilitación: integrar rama Claude,
  verificar hashes reales, probar catálogo completo y catálogo del motor
  efectivo, revisar pendientes, y ejecutar migraciones simuladas sobre
  copias recientes. No se habilitan instituciones por esta implementación.

Las pruebas de contrato utilizan fixtures sintéticos y un doble del adaptador;
no representan revisión pedagógica ni certifican la tabla de Claude.
