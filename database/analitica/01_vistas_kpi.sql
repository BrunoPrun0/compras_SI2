-- =============================================================================
-- Vistas analíticas del módulo Compras para Power BI (docs/decisiones.md §6).
-- Convención igual a Inventario (inventario.v_kpi_*): compras.v_kpi_*.
--
-- - Solo lectura: Power BI consulta estas vistas, nunca las tablas compras_*.
-- - Fechas en hora de Chile (las tablas guardan UTC sin zona).
-- - CREATE OR REPLACE: se puede volver a ejecutar. Si cambian columnas existentes,
--   hay que hacer DROP VIEW primero (PostgreSQL no permite renombrarlas ni quitarlas).
-- - Lo ejecuta una persona del equipo, avisando antes. BD COMPARTIDA.
--
-- Usuario: Power BI se conecta con el usuario del equipo (decisión del 09/12; no se crea
-- uno de solo lectura). Los GRANT de abajo quedan como referencia por si algún día se crea.
-- =============================================================================

BEGIN;

-- Hechos: una fila por OC (todas, incluida la CANCELADA y el BORRADOR; filtrar por estado)
CREATE OR REPLACE VIEW compras.v_kpi_oc AS
SELECT
  oc.id_oc,
  oc.folio::text                                                            AS folio,
  oc.estado::text                                                           AS estado,
  oc.id_proveedor,
  p.razon_social::text                                                      AS proveedor,
  p.rut_nit::text                                                           AS rut_proveedor,
  oc.id_empleado                                                            AS id_comprador,
  trim(e.nombre::text || ' ' || coalesce(e.apellido::text, ''))             AS comprador,
  ((oc.fecha_creacion AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')  AS fecha_creacion,
  ((oc.fecha_emision  AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')  AS fecha_emision,
  date_trunc('month', (oc.fecha_emision AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')::date
                                                                            AS mes_emision,
  oc.fecha_entrega_esperada,
  oc.fecha_recepcion_real,
  CASE WHEN oc.estado = 'COMPLETADA' AND oc.fecha_recepcion_real IS NOT NULL
       THEN oc.fecha_recepcion_real - oc.fecha_entrega_esperada END         AS dias_atraso,
  CASE WHEN oc.estado = 'COMPLETADA' AND oc.fecha_recepcion_real IS NOT NULL
       THEN oc.fecha_recepcion_real <= oc.fecha_entrega_esperada END        AS a_tiempo,
  EXISTS (SELECT 1 FROM compras.compras_historial_estado h
          WHERE h.tipo_documento = 'OC' AND h.id_documento = oc.id_oc
            AND h.estado_nuevo = 'CON_PROBLEMAS')                           AS paso_por_problemas,
  (SELECT count(*) FROM compras.compras_detalle d WHERE d.id_oc = oc.id_oc)::int AS n_lineas,
  oc.subtotal,
  oc.impuesto,
  oc.total
FROM compras.compras_oc oc
JOIN compras.compras_proveedor p ON p.id_proveedor = oc.id_proveedor
LEFT JOIN rrhh.empleado e ON e.id_empleado = oc.id_empleado;

-- Hechos: una fila por línea de OC, con producto y tema (gasto por producto / colección)
CREATE OR REPLACE VIEW compras.v_kpi_oc_detalle AS
SELECT
  d.id_detalle,
  d.id_oc,
  oc.folio::text                                                            AS folio_oc,
  oc.estado::text                                                           AS estado_oc,
  date_trunc('month', (oc.fecha_emision AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')::date
                                                                            AS mes_emision,
  oc.id_proveedor,
  d.id_producto,
  ip.sku::text                                                              AS sku,
  ip.nombre_set::text                                                       AS producto,
  t.nombre_tema::text                                                       AS tema,
  d.cantidad,
  d.precio_unitario,
  d.subtotal_linea
FROM compras.compras_detalle d
JOIN compras.compras_oc oc ON oc.id_oc = d.id_oc
JOIN inventario.inv_producto ip ON ip.id_producto = d.id_producto
LEFT JOIN inventario.inv_temas t ON t.id_tema = ip.id_tema;

-- KPI: gasto por proveedor y mes (OC EMITIDA o COMPLETADA, según §6)
CREATE OR REPLACE VIEW compras.v_kpi_gasto_proveedor_mes AS
SELECT
  mes_emision AS mes,
  id_proveedor,
  proveedor,
  count(*)::int AS oc,
  sum(subtotal) AS monto_neto,
  sum(total)    AS monto_total
FROM compras.v_kpi_oc
WHERE estado IN ('EMITIDA', 'COMPLETADA')
GROUP BY mes_emision, id_proveedor, proveedor;

-- KPI: cumplimiento de plazos por proveedor y mes de recepción (solo OC COMPLETADA)
CREATE OR REPLACE VIEW compras.v_kpi_cumplimiento_plazos AS
SELECT
  date_trunc('month', fecha_recepcion_real)::date             AS mes_recepcion,
  id_proveedor,
  proveedor,
  count(*)::int                                               AS oc_completadas,
  count(*) FILTER (WHERE a_tiempo)::int                       AS oc_a_tiempo,
  round(100.0 * count(*) FILTER (WHERE a_tiempo) / count(*), 1) AS pct_a_tiempo,
  round(avg(dias_atraso) FILTER (WHERE dias_atraso > 0), 1)   AS promedio_dias_atraso
FROM compras.v_kpi_oc
WHERE estado = 'COMPLETADA' AND fecha_recepcion_real IS NOT NULL
GROUP BY 1, id_proveedor, proveedor;

-- KPI: tiempo de ciclo SC → OC. Una fila por par (SC, OC emitida no cancelada).
-- Envío = historial BORRADOR → PENDIENTE; aprobación = fecha_resolucion de la SC.
CREATE OR REPLACE VIEW compras.v_kpi_ciclo_sc_oc AS
WITH envio AS (
  SELECT id_documento AS id_solicitud, min(fecha) AS fecha_envio
  FROM compras.compras_historial_estado
  WHERE tipo_documento = 'SC' AND estado_nuevo = 'PENDIENTE'
  GROUP BY id_documento
),
pares AS (
  SELECT DISTINCT sd.id_solicitud, d.id_oc
  FROM compras.compras_detalle d
  JOIN compras.compras_sc_detalle sd ON sd.id_sc_detalle = d.id_sc_detalle
)
SELECT
  sc.id_solicitud,
  sc.folio::text                                                              AS folio_sc,
  oc.id_oc,
  oc.folio::text                                                              AS folio_oc,
  sc.id_empleado                                                              AS id_solicitante,
  sc.id_gestor,
  ((en.fecha          AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')    AS fecha_envio_sc,
  ((sc.fecha_resolucion AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')  AS fecha_aprobacion_sc,
  ((oc.fecha_emision  AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')    AS fecha_emision_oc,
  date_trunc('month', (oc.fecha_emision AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')::date
                                                                              AS mes_emision,
  round(extract(epoch FROM sc.fecha_resolucion - en.fecha) / 86400, 2)        AS dias_aprobacion,
  round(extract(epoch FROM oc.fecha_emision - sc.fecha_resolucion) / 86400, 2) AS dias_aprobacion_a_oc,
  round(extract(epoch FROM oc.fecha_emision - en.fecha) / 86400, 2)           AS dias_ciclo_total
FROM pares pr
JOIN compras.compras_sc sc ON sc.id_solicitud = pr.id_solicitud
JOIN compras.compras_oc oc ON oc.id_oc = pr.id_oc
JOIN (SELECT id_solicitud, fecha_envio AS fecha FROM envio) en ON en.id_solicitud = sc.id_solicitud
WHERE oc.estado <> 'CANCELADA' AND oc.fecha_emision IS NOT NULL;

-- KPI: tasa de rechazo de SC y de OC con problemas, por mes
CREATE OR REPLACE VIEW compras.v_kpi_tasas_mes AS
WITH sc AS (
  SELECT date_trunc('month', (fecha_resolucion AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')::date AS mes,
         count(*) FILTER (WHERE estado IN ('APROBADA', 'RECHAZADA'))::int AS sc_resueltas,
         count(*) FILTER (WHERE estado = 'RECHAZADA')::int                AS sc_rechazadas
  FROM compras.compras_sc
  WHERE fecha_resolucion IS NOT NULL AND estado IN ('APROBADA', 'RECHAZADA')
  GROUP BY 1
),
oc AS (
  SELECT mes_emision AS mes,
         count(*)::int                                   AS oc_emitidas,
         count(*) FILTER (WHERE paso_por_problemas)::int AS oc_con_problemas
  FROM compras.v_kpi_oc
  WHERE fecha_emision IS NOT NULL
  GROUP BY 1
)
SELECT
  coalesce(sc.mes, oc.mes)                                                    AS mes,
  coalesce(sc.sc_resueltas, 0)                                                AS sc_resueltas,
  coalesce(sc.sc_rechazadas, 0)                                               AS sc_rechazadas,
  round(100.0 * sc.sc_rechazadas / nullif(sc.sc_resueltas, 0), 1)             AS pct_rechazo_sc,
  coalesce(oc.oc_emitidas, 0)                                                 AS oc_emitidas,
  coalesce(oc.oc_con_problemas, 0)                                            AS oc_con_problemas,
  round(100.0 * oc.oc_con_problemas / nullif(oc.oc_emitidas, 0), 1)           AS pct_oc_con_problemas
FROM sc FULL JOIN oc ON oc.mes = sc.mes;

-- Vista táctica: SC pendientes de aprobación y su antigüedad
CREATE OR REPLACE VIEW compras.v_kpi_sc_pendientes AS
SELECT
  sc.id_solicitud,
  sc.folio::text                                                              AS folio,
  sc.id_empleado                                                              AS id_solicitante,
  trim(e.nombre::text || ' ' || coalesce(e.apellido::text, ''))               AS solicitante,
  sc.motivo::text                                                             AS motivo,
  ((h.fecha AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago')              AS fecha_envio,
  round(extract(epoch FROM (now() AT TIME ZONE 'UTC') - h.fecha) / 86400, 1)  AS dias_pendiente,
  (SELECT count(*) FROM compras.compras_sc_detalle d WHERE d.id_solicitud = sc.id_solicitud)::int AS n_lineas
FROM compras.compras_sc sc
LEFT JOIN rrhh.empleado e ON e.id_empleado = sc.id_empleado
LEFT JOIN LATERAL (
  SELECT max(fecha) AS fecha FROM compras.compras_historial_estado
  WHERE tipo_documento = 'SC' AND id_documento = sc.id_solicitud AND estado_nuevo = 'PENDIENTE'
) h ON true
WHERE sc.estado = 'PENDIENTE';

-- Solo si en el futuro se crea un usuario de solo lectura (p. ej. compras_bi):
-- GRANT USAGE ON SCHEMA compras TO compras_bi;
-- GRANT SELECT ON compras.v_kpi_oc, compras.v_kpi_oc_detalle, compras.v_kpi_gasto_proveedor_mes,
--   compras.v_kpi_cumplimiento_plazos, compras.v_kpi_ciclo_sc_oc, compras.v_kpi_tasas_mes,
--   compras.v_kpi_sc_pendientes TO compras_bi;

COMMIT;
