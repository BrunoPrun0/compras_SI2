-- Integración con Logística: OC por recibir en muelle y su saldo por producto.
-- Ver docs/auditoria-logistica.md (decisiones D1 y P1) y docs/decisiones.md §1.1.
--
-- Contrato de solo lectura para Logística: lee estas vistas y nunca las tablas compras_*.
-- Si Compras cambia sus tablas, ajusta las vistas y Logística no se entera.
--
-- Una sola definición del saldo, que usan los dos módulos:
--   apta      = recibida − dañada                (lo que entra a Inventario)
--   pendiente = pedida − Σ aptas, nunca negativo  (tope de la próxima entrega en Logística)
-- Compras pasa la OC a COMPLETADA cuando todo lo pendiente llega a 0 (sincronizador).
--
-- Fechas: log_recepcion.fecha_recepcion es timestamp SIN zona escrito en UTC (la BD está en GMT).
-- Se convierte a hora de Chile antes de quedarse con el día.
--
-- Requisitos para ejecutarlo:
--   - Un usuario con permiso para crear objetos en el schema compras (dueño: si2_22026)
--     y para leer logistica.log_recepcion y logistica.log_recepcion_detalle.
--   - Se puede volver a ejecutar (CREATE OR REPLACE) mientras no cambien las columnas.
--     Quitar, renombrar o reordenar columnas exige DROP VIEW y avisar antes a Logística.

BEGIN;
SET LOCAL search_path TO compras;

-- Cabecera: OC que pueden recibir mercadería.
--   EMITIDA: esperando la entrega.  CON_PROBLEMAS: llegó incompleta o con daños; puede llegar el resto.
--   No aparecen BORRADOR (no enviada), COMPLETADA (ya llegó todo) ni CANCELADA.
CREATE OR REPLACE VIEW v_oc_recepcion AS
SELECT
  oc.id_oc,
  oc.folio::text                                   AS folio,
  oc.id_proveedor,
  p.razon_social::text                             AS proveedor,
  p.rut_nit::text                                  AS rut_nit,
  oc.estado::text                                  AS estado,
  oc.fecha_emision AT TIME ZONE 'UTC'              AS fecha_emision,
  oc.fecha_entrega_esperada,
  (rec.ultima AT TIME ZONE 'UTC' AT TIME ZONE 'America/Santiago')::date AS fecha_ultima_recepcion
FROM compras_oc oc
JOIN compras_proveedor p ON p.id_proveedor = oc.id_proveedor
LEFT JOIN LATERAL (
  SELECT MAX(r.fecha_recepcion) AS ultima
  FROM logistica.log_recepcion r
  WHERE r.id_oc = oc.id_oc
) rec ON true
WHERE oc.estado IN ('EMITIDA', 'CON_PROBLEMAS');

COMMENT ON VIEW v_oc_recepcion IS
  'Solo lectura para Logística: OC EMITIDA o CON_PROBLEMAS (las que pueden recibir mercadería).';
COMMENT ON COLUMN v_oc_recepcion.folio IS 'Folio de la OC (OC-AAAA-NNNNN), el que trae la guía del proveedor';
COMMENT ON COLUMN v_oc_recepcion.fecha_emision IS 'Fecha y hora de emisión (con zona)';
COMMENT ON COLUMN v_oc_recepcion.fecha_entrega_esperada IS 'Día comprometido por el proveedor';
COMMENT ON COLUMN v_oc_recepcion.fecha_ultima_recepcion IS
  'Día (hora de Chile) de la última recepción registrada en logistica.log_recepcion; null si no hay';

-- Detalle: una fila por producto de la OC con su saldo.
-- Si la OC trae el mismo producto en varias líneas (vienen de distintas SC), se suman:
-- Logística recibe por producto. Se suman todas las recepciones de la OC (entregas parciales).
CREATE OR REPLACE VIEW v_oc_recepcion_detalle AS
WITH pedido AS (
  SELECT d.id_oc, d.id_producto, MIN(d.id_detalle) AS id, SUM(d.cantidad)::integer AS cantidad
  FROM compras_detalle d
  JOIN v_oc_recepcion oc ON oc.id_oc = d.id_oc
  GROUP BY d.id_oc, d.id_producto
),
recibido AS (
  SELECT r.id_oc, rd.id_producto,
         SUM(rd.cantidad_recibida)::integer AS recibida,
         SUM(rd.cantidad_danada)::integer   AS danada
  FROM logistica.log_recepcion r
  JOIN logistica.log_recepcion_detalle rd ON rd.recepcion_id = r.id
  WHERE r.id_oc IN (SELECT id_oc FROM v_oc_recepcion)
  GROUP BY r.id_oc, rd.id_producto
)
SELECT
  p.id,
  p.id_oc,
  p.id_producto,
  p.cantidad                                             AS cantidad_esperada,
  COALESCE(r.recibida, 0)                                AS cantidad_recibida,
  COALESCE(r.danada, 0)                                  AS cantidad_danada,
  COALESCE(r.recibida - r.danada, 0)                     AS cantidad_apta,
  GREATEST(p.cantidad - COALESCE(r.recibida - r.danada, 0), 0) AS cantidad_pendiente
FROM pedido p
LEFT JOIN recibido r ON r.id_oc = p.id_oc AND r.id_producto = p.id_producto;

COMMENT ON VIEW v_oc_recepcion_detalle IS
  'Solo lectura para Logística: saldo por producto de las OC de v_oc_recepcion (todas sus recepciones sumadas).';
COMMENT ON COLUMN v_oc_recepcion_detalle.id IS 'Id de una línea de la OC (la menor si el producto se repite)';
COMMENT ON COLUMN v_oc_recepcion_detalle.cantidad_esperada IS 'Unidades pedidas en la OC';
COMMENT ON COLUMN v_oc_recepcion_detalle.cantidad_apta IS 'Recibidas − dañadas, sumando todas las recepciones';
COMMENT ON COLUMN v_oc_recepcion_detalle.cantidad_pendiente IS
  'Pedidas − aptas (mínimo 0). Tope de cantidad_recibida en la próxima recepción';

COMMIT;
