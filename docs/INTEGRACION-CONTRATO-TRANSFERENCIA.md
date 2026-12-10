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

## Actualización integrada del contrato fb064d2

- Las 322 equivalencias parciales de FG Media son propuestas, no aprobaciones.
- Si se aprueba una parte, se guarda con ID propio determinista y componente CUSTOM;
  se conserva el texto y la referencia histórica en el plan. No acredita un
  destino completo salvo destinosCompletos explícitos.
- Los conjuntos se calculan dinámicamente sólo con el contrato vigente validado,
  los espacios del PCI activo y partes realmente asignadas, del año y área del
  destino. No cuentan partes borradas, editadas, ajenas, sin materias ni de otro
  año. Se agregan en coberturas de agrupamientos y trayectoria; no se atribuye a
  un plan la cobertura conjunta de otros espacios. Vendor queda intacto.
- Las tablas de Tutoría y Técnica en Media se cargan y validan con sus bancos
  originales si el histórico contiene esos IDs. No se inyectan en approvedMappings
  de FG. No aplicarlas a un PCI técnico nativo ni a BA +15.
- Los planes y partes de grupos que aún no tienen ubicación válida requieren
  conciliación/ubicación explícita. Esta integración no completa por sí misma
  la correspondencia de especialidad técnica nativa ni la transición atómica.
- Se persiste el inventario de pendientes en el marcador de incorporación para
  que esté disponible aunque no se pueda consultar de nuevo el catálogo.
- El diagnóstico de conciliación conserva la colección de partes propias junto
  con sus grupos; no crea referencias huérfanas a un contenido custom.
