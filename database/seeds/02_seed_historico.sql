-- =============================================================================
-- Seed histórico del módulo Compras (Sprint 4): >= 100 OC en la tabla crítica
-- (compras_oc + compras_detalle), con las SC que las respaldan y su historial.
-- Alimenta los KPIs de docs/decisiones.md §6 (Power BI).
--
-- LO EJECUTA UNA SOLA PERSONA DEL EQUIPO, avisando antes. BD COMPARTIDA.
-- En DBeaver: ejecutar el archivo completo con Alt+X (Execute script).
--
-- - Solo inserta en compras.*: no lee ni escribe otros schemas salvo para
--   validar (inventario.inv_producto, rrhh.empleado).
-- - Idempotente: si ya existe alguna SC anterior al 01/09/2026 (las del seed
--   01 parten ese día), no hace nada.
-- - Determinista: setseed() fija los aleatorios, así cada ejecución genera lo mismo.
-- - Todo en una transacción: si algo falla, no queda nada a medias.
--
-- Qué genera (diciembre 2025 a noviembre 2026, más actividad en jul-ago y oct-nov):
--   * 100 SC APROBADA, cada una con 1 a 4 líneas, y su OC:
--       - ~78 OC COMPLETADA directo (~70 % a tiempo, el resto con 1-9 días de atraso).
--       - ~12 OC que pasaron por CON_PROBLEMAS (entrega parcial) y se completaron con
--         una entrega complementaria (fecha_recepcion_real = la complementaria).
--       - ~10 OC CANCELADA (por el proveedor o antes de emitir), cada una seguida de
--         una OC de reemplazo COMPLETADA con otro proveedor y las mismas líneas (V7).
--   * 16 SC RECHAZADA (con motivo) y 6 SC ANULADA, sin OC.
--   Total: ~110 OC, ~122 SC.
--
-- Por qué ninguna queda EMITIDA, CON_PROBLEMAS ni BORRADOR: Logística solo ve las
-- OC EMITIDA / CON_PROBLEMAS (compras.v_oc_recepcion), el panel de compras mostraría
-- líneas "disponibles" antiguas y el sincronizador no tiene actas para ellas. Las OC
-- abiertas de la demo son las del seed 01 y las que se creen en la app.
-- Ojo Finanzas: las COMPLETADA aparecen como habilitada_pago = true en
-- GET /integracion/finanzas/ordenes.
--
-- Roles (RRHH): solicitantes 31, 32, 33, 34, 36; gestores 32 y 36 (V5: nunca su
-- propia SC); compradores 31 y 34; recepción de Logística: 24 (LOG_RECEPCION).
-- Precios: no hay precio en Inventario; se deriva de cant_piezas (≈ 95 CLP por pieza,
-- mínimo 12.990) con ±8 % de variación por OC.
-- Fechas: se generan en hora de Chile y se guardan en UTC (backend/src/common/fechas.ts).
-- =============================================================================

BEGIN;

DO $$
DECLARE
  c_inicio     CONSTANT DATE := DATE '2025-12-01';
  c_solic      CONSTANT INT[] := ARRAY[31, 32, 33, 34, 36];
  c_compr      CONSTANT INT[] := ARRAY[31, 34];
  c_recepcion  CONSTANT INT := 24;
  c_motivos    CONSTANT TEXT[] := ARRAY[
    'Reposición por alta rotación en tienda',
    'Quiebre de stock informado por bodega',
    'Stock de seguridad bajo el mínimo',
    'Campaña Día del Niño',
    'Campaña de Navidad',
    'Vitrina de lanzamientos del mes',
    'Pedido especial de coleccionistas',
    'Reposición de temporada escolar',
    'Surtido para nueva sucursal',
    'Reposición de sets más vendidos del trimestre'];
  c_rechazos   CONSTANT TEXT[] := ARRAY[
    'Presupuesto del mes agotado; reenviar el próximo mes.',
    'Ya existe una SC aprobada con los mismos productos.',
    'Cantidades sobre la demanda proyectada; ajustar y reenviar.',
    'Productos con baja rotación en la temporada.'];
  c_problemas  CONSTANT TEXT[] := ARRAY[
    'Recepción no conforme: entrega parcial, faltan unidades',
    'Recepción no conforme: unidades dañadas en el transporte',
    'Recepción no conforme: faltan unidades de una línea'];
  c_cancel     CONSTANT TEXT[] := ARRAY[
    'Proveedor informó quiebre de stock',
    'Proveedor no confirmó la fecha de entrega',
    'Se cambió a un proveedor con mejor precio'];

  v_prov_activos INT[];
  v_productos    INT[];
  v_faltan       INT;
  i              INT;
  k              INT;
  v_dia          DATE;
  v_ts_local     TIMESTAMP;
  v_solicitante  INT;
  v_gestor       INT;
  v_comprador    INT;
  v_sc           INT;
  v_n_lineas     INT;
  v_destino      TEXT;      -- COMPLETADA | PROBLEMAS | CANCELADA | RECHAZADA | ANULADA
  v_prov         INT;
  v_prov2        INT;
  v_creada       TIMESTAMP; -- todos en hora local; se convierten al insertar
  v_enviada      TIMESTAMP;
  v_resuelta     TIMESTAMP;
  v_oc_creada    TIMESTAMP;
  v_emitida      TIMESTAMP;
  v_entrega      DATE;
  v_recepcion    DATE;
  v_parcial      TIMESTAMP;
  v_final        TIMESTAMP;
  v_cancelada    TIMESTAMP;
  v_cancela_emit BOOLEAN;
  v_motivo_canc  TEXT;
  v_oc           INT;
  v_oc2          INT;
  v_sub          NUMERIC;
  v_primer_oc    INT;
BEGIN
  IF EXISTS (SELECT 1 FROM compras.compras_sc WHERE fecha_solicitud < TIMESTAMP '2026-09-01') THEN
    RAISE NOTICE 'El histórico ya está cargado (hay SC anteriores al 01/09/2026): no se hace nada.';
    RETURN;
  END IF;

  -- Verificaciones previas
  SELECT count(*) INTO v_faltan
  FROM unnest(c_solic || c_recepcion) id
  WHERE NOT EXISTS (SELECT 1 FROM rrhh.empleado e WHERE e.id_empleado = id
                      AND lower(e.estado::text) = 'activo');
  IF v_faltan > 0 THEN
    RAISE EXCEPTION 'Faltan % empleados activos en rrhh.empleado (31-34, 36, 24)', v_faltan;
  END IF;

  SELECT array_agg(id_proveedor ORDER BY id_proveedor) INTO v_prov_activos
  FROM compras.compras_proveedor WHERE estado = 'ACTIVO';
  SELECT array_agg(id_producto ORDER BY id_producto) INTO v_productos
  FROM inventario.inv_producto WHERE activo;
  IF coalesce(array_length(v_prov_activos, 1), 0) < 3 OR coalesce(array_length(v_productos, 1), 0) < 10 THEN
    RAISE EXCEPTION 'Se necesitan al menos 3 proveedores activos y 10 productos activos';
  END IF;

  SELECT coalesce(max(id_oc), 0) INTO v_primer_oc FROM compras.compras_oc;
  PERFORM setseed(0.2026);

  FOR i IN 1..122 LOOP
    -- Día de la SC: 100 con OC repartidas entre dic-2025 y comienzos de nov-2026, más en
    -- jul-ago y oct-nov; 22 sin OC. Entregas y recepciones se acotan para no pasar del 07/12.
    v_dia := c_inicio + (floor(((i - 1) % 100) * 335.0 / 100))::int;
    IF random() < 0.35 AND extract(month FROM v_dia) IN (6, 9) THEN
      v_dia := v_dia + 30;   -- desplaza parte de jun/sep hacia las campañas
    END IF;
    IF i > 100 THEN v_dia := c_inicio + floor(random() * 340)::int; END IF;
    -- Sin fines de semana
    IF extract(isodow FROM v_dia) = 6 THEN v_dia := v_dia + 2; END IF;
    IF extract(isodow FROM v_dia) = 7 THEN v_dia := v_dia + 1; END IF;

    v_creada  := v_dia + TIME '09:00' + make_interval(mins => floor(random() * 420)::int);
    v_enviada := v_creada + make_interval(mins => 10 + floor(random() * 110)::int);
    -- El gestor resuelve entre 2 horas y 3 días después
    v_resuelta := v_enviada + make_interval(hours => 2 + floor(random() * 70)::int);
    IF extract(hour FROM v_resuelta) NOT BETWEEN 9 AND 18 THEN
      v_resuelta := date_trunc('day', v_resuelta) + INTERVAL '1 day 10:30';
    END IF;

    v_solicitante := c_solic[1 + floor(random() * 5)::int];
    v_gestor := CASE v_solicitante WHEN 32 THEN 36 WHEN 36 THEN 32
                  ELSE (ARRAY[32, 36])[1 + floor(random() * 2)::int] END;
    v_comprador := c_compr[1 + floor(random() * 2)::int];

    v_destino := CASE
      WHEN i > 116 THEN 'ANULADA'
      WHEN i > 100 THEN 'RECHAZADA'
      WHEN i % 10 = 3 THEN 'CANCELADA'
      WHEN i % 8 = 5 THEN 'PROBLEMAS'
      ELSE 'COMPLETADA' END;

    ------------------------------------------------------------------ SC
    INSERT INTO compras.compras_sc (id_empleado, fecha_solicitud, motivo, estado, motivo_rechazo,
                                    id_gestor, fecha_resolucion)
    VALUES (v_solicitante,
            (v_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
            c_motivos[1 + floor(random() * array_length(c_motivos, 1))::int],
            CASE v_destino WHEN 'RECHAZADA' THEN 'RECHAZADA' WHEN 'ANULADA' THEN 'ANULADA' ELSE 'APROBADA' END,
            CASE WHEN v_destino = 'RECHAZADA'
                 THEN c_rechazos[1 + floor(random() * array_length(c_rechazos, 1))::int] END,
            CASE WHEN v_destino <> 'ANULADA' THEN v_gestor END,
            CASE WHEN v_destino <> 'ANULADA'
                 THEN (v_resuelta AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC' END)
    RETURNING id_solicitud INTO v_sc;

    UPDATE compras.compras_sc
    SET folio = 'SC-' || to_char(v_creada, 'YYYY') || '-' || lpad(v_sc::text, 5, '0')
    WHERE id_solicitud = v_sc;

    -- 1 a 4 productos distintos; cantidades enteras (como Inventario), menos unidades
    -- cuanto más grande el set: > 2.500 piezas 1-3, > 1.000 piezas 2-6, el resto 2-15
    v_n_lineas := 1 + floor(random() * 4)::int;
    INSERT INTO compras.compras_sc_detalle (id_solicitud, id_producto, cantidad)
    SELECT v_sc, x.p, CASE WHEN ip.cant_piezas > 2500 THEN 1 + floor(random() * 3)::int
                           WHEN ip.cant_piezas > 1000 THEN 2 + floor(random() * 5)::int
                           ELSE 2 + floor(random() * 14)::int END
    FROM (SELECT p FROM unnest(v_productos) p ORDER BY random() LIMIT v_n_lineas) x
    JOIN inventario.inv_producto ip ON ip.id_producto = x.p;

    INSERT INTO compras.compras_historial_estado
      (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
    VALUES
      ('SC', v_sc, NULL, 'BORRADOR', v_solicitante,
       (v_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL),
      ('SC', v_sc, 'BORRADOR', 'PENDIENTE', v_solicitante,
       (v_enviada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);

    IF v_destino = 'ANULADA' THEN
      INSERT INTO compras.compras_historial_estado
        (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
      VALUES ('SC', v_sc, 'PENDIENTE', 'ANULADA', v_solicitante,
              (v_resuelta AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);
      CONTINUE;
    END IF;

    INSERT INTO compras.compras_historial_estado
      (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
    SELECT 'SC', v_sc, 'PENDIENTE', estado, v_gestor,
           (v_resuelta AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', motivo_rechazo
    FROM compras.compras_sc WHERE id_solicitud = v_sc;

    CONTINUE WHEN v_destino = 'RECHAZADA';

    ------------------------------------------------------------------ OC
    v_oc_creada := v_resuelta + make_interval(hours => 1 + floor(random() * 40)::int);
    v_emitida   := v_oc_creada + make_interval(mins => 30 + floor(random() * 240)::int);
    v_entrega   := greatest(least(v_emitida::date + 5 + floor(random() * 16)::int, DATE '2026-11-25'),
                             v_emitida::date + 3);
    v_prov      := v_prov_activos[1 + floor(random() * array_length(v_prov_activos, 1))::int];

    IF v_destino = 'CANCELADA' THEN
      -- La mitad se cancela antes de emitir; la otra, ya emitida y sin recepciones
      v_cancela_emit := random() < 0.5;
      v_motivo_canc := c_cancel[1 + floor(random() * array_length(c_cancel, 1))::int];
      v_cancelada := CASE WHEN v_cancela_emit
                          THEN v_emitida + make_interval(hours => 20 + floor(random() * 80)::int)
                          ELSE v_oc_creada + make_interval(hours => 2 + floor(random() * 20)::int) END;

      INSERT INTO compras.compras_oc (id_proveedor, id_empleado, fecha_creacion, fecha_emision,
                                      fecha_entrega_esperada, estado, motivo_cancelacion)
      VALUES (v_prov, v_comprador,
              (v_oc_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              CASE WHEN v_cancela_emit THEN (v_emitida AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC' END,
              CASE WHEN v_cancela_emit THEN v_entrega END,
              'CANCELADA', v_motivo_canc)
      RETURNING id_oc INTO v_oc;
    ELSE
      v_recepcion := NULL;
      INSERT INTO compras.compras_oc (id_proveedor, id_empleado, fecha_creacion, fecha_emision,
                                      fecha_entrega_esperada, estado)
      VALUES (v_prov, v_comprador,
              (v_oc_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              (v_emitida AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              v_entrega, 'COMPLETADA')
      RETURNING id_oc INTO v_oc;
    END IF;

    -- Líneas: toda la cantidad solicitada (V8), precio derivado de las piezas (V8: > 0)
    INSERT INTO compras.compras_detalle (id_oc, id_sc_detalle, id_producto, cantidad, precio_unitario)
    SELECT v_oc, d.id_sc_detalle, d.id_producto, d.cantidad,
           round((greatest(12990, p.cant_piezas * 95) * (0.92 + random() * 0.16))::numeric, -1)
    FROM compras.compras_sc_detalle d
    JOIN inventario.inv_producto p ON p.id_producto = d.id_producto
    WHERE d.id_solicitud = v_sc;

    INSERT INTO compras.compras_historial_estado
      (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
    VALUES ('OC', v_oc, NULL, 'BORRADOR', v_comprador,
            (v_oc_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);

    IF v_destino = 'CANCELADA' THEN
      IF v_cancela_emit THEN
        INSERT INTO compras.compras_historial_estado
          (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
        VALUES ('OC', v_oc, 'BORRADOR', 'EMITIDA', v_comprador,
                (v_emitida AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);
      END IF;
      INSERT INTO compras.compras_historial_estado
        (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
      VALUES ('OC', v_oc, CASE WHEN v_cancela_emit THEN 'EMITIDA' ELSE 'BORRADOR' END, 'CANCELADA',
              v_comprador, (v_cancelada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', v_motivo_canc);

      -- Reemplazo: otra OC, otro proveedor, mismas líneas (quedaron libres al cancelar)
      v_prov2 := v_prov;
      WHILE v_prov2 = v_prov LOOP
        v_prov2 := v_prov_activos[1 + floor(random() * array_length(v_prov_activos, 1))::int];
      END LOOP;
      v_prov := v_prov2;
      v_oc_creada := v_cancelada + make_interval(hours => 1 + floor(random() * 24)::int);
      v_emitida   := v_oc_creada + make_interval(mins => 30 + floor(random() * 180)::int);
      v_entrega   := greatest(least(v_emitida::date + 5 + floor(random() * 16)::int, DATE '2026-11-25'),
                             v_emitida::date + 3);

      INSERT INTO compras.compras_oc (id_proveedor, id_empleado, fecha_creacion, fecha_emision,
                                      fecha_entrega_esperada, estado)
      VALUES (v_prov, v_comprador,
              (v_oc_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              (v_emitida AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              v_entrega, 'COMPLETADA')
      RETURNING id_oc INTO v_oc2;

      INSERT INTO compras.compras_detalle (id_oc, id_sc_detalle, id_producto, cantidad, precio_unitario)
      SELECT v_oc2, d.id_sc_detalle, d.id_producto, d.cantidad,
             round((greatest(12990, p.cant_piezas * 95) * (0.92 + random() * 0.16))::numeric, -1)
      FROM compras.compras_sc_detalle d
      JOIN inventario.inv_producto p ON p.id_producto = d.id_producto
      WHERE d.id_solicitud = v_sc;

      INSERT INTO compras.compras_historial_estado
        (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
      VALUES ('OC', v_oc2, NULL, 'BORRADOR', v_comprador,
              (v_oc_creada AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);

      -- Totales y folio de la cancelada; la de reemplazo sigue como OC normal
      SELECT coalesce(sum(subtotal_linea), 0) INTO v_sub FROM compras.compras_detalle WHERE id_oc = v_oc;
      UPDATE compras.compras_oc
      SET subtotal = v_sub, impuesto = round(v_sub * 0.19), total = v_sub + round(v_sub * 0.19),
          folio = 'OC-' || to_char((fecha_creacion AT TIME ZONE 'UTC') AT TIME ZONE 'America/Santiago', 'YYYY')
                  || '-' || lpad(v_oc::text, 5, '0')
      WHERE id_oc = v_oc;

      v_oc := v_oc2;
    END IF;

    -- Emisión y recepción de la OC que se completa
    INSERT INTO compras.compras_historial_estado
      (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
    VALUES ('OC', v_oc, 'BORRADOR', 'EMITIDA', v_comprador,
            (v_emitida AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC', NULL);

    IF v_destino = 'PROBLEMAS' THEN
      -- Entrega parcial cerca de la fecha comprometida; la complementaria llega 3-12 días después
      v_parcial := (v_entrega + (floor(random() * 5)::int - 2)) + TIME '11:00'
                   + make_interval(mins => floor(random() * 300)::int);
      v_final   := v_parcial + make_interval(days => 3 + floor(random() * 10)::int);
      v_final   := least(v_final, TIMESTAMP '2026-12-07 12:00');
      INSERT INTO compras.compras_historial_estado
        (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
      VALUES
        ('OC', v_oc, 'EMITIDA', 'CON_PROBLEMAS', c_recepcion,
         (v_parcial AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
         c_problemas[1 + floor(random() * array_length(c_problemas, 1))::int]),
        ('OC', v_oc, 'CON_PROBLEMAS', 'COMPLETADA', c_recepcion,
         (v_final AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
         'Entrega complementaria: recepción conforme registrada por Logística');
    ELSE
      -- ~70 % a tiempo (hasta 3 días antes), el resto con 1-9 días de atraso
      v_final := (v_entrega + CASE WHEN random() < 0.7 THEN -floor(random() * 4)::int
                                   ELSE 1 + floor(random() * 9)::int END)
                 + TIME '10:00' + make_interval(mins => floor(random() * 420)::int);
      v_final := least(v_final, TIMESTAMP '2026-12-07 12:00');
      IF v_final < v_emitida + INTERVAL '1 day' THEN v_final := v_emitida + INTERVAL '1 day'; END IF;
      INSERT INTO compras.compras_historial_estado
        (tipo_documento, id_documento, estado_anterior, estado_nuevo, id_empleado, fecha, comentario)
      VALUES ('OC', v_oc, 'EMITIDA', 'COMPLETADA', c_recepcion,
              (v_final AT TIME ZONE 'America/Santiago') AT TIME ZONE 'UTC',
              'Recepción conforme registrada por Logística');
    END IF;

    SELECT coalesce(sum(subtotal_linea), 0) INTO v_sub FROM compras.compras_detalle WHERE id_oc = v_oc;
    UPDATE compras.compras_oc
    SET subtotal = v_sub, impuesto = round(v_sub * 0.19), total = v_sub + round(v_sub * 0.19),
        fecha_recepcion_real = v_final::date,
        folio = 'OC-' || to_char(v_oc_creada, 'YYYY') || '-' || lpad(v_oc::text, 5, '0')
    WHERE id_oc = v_oc;
  END LOOP;

  -- Comprobaciones finales (si fallan, se revierte todo)
  IF EXISTS (SELECT 1 FROM compras.compras_sc WHERE id_gestor = id_empleado) THEN
    RAISE EXCEPTION 'V5: hay SC aprobadas o rechazadas por su propio solicitante';
  END IF;
  IF EXISTS (
    SELECT 1 FROM compras.compras_detalle d JOIN compras.compras_oc o USING (id_oc)
    WHERE o.estado <> 'CANCELADA' GROUP BY d.id_sc_detalle HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'V7: una línea de SC está en más de una OC no cancelada';
  END IF;
  IF EXISTS (SELECT 1 FROM compras.compras_oc
             WHERE id_oc > v_primer_oc
               AND (fecha_recepcion_real > DATE '2026-12-08' OR fecha_creacion > TIMESTAMP '2026-12-08')) THEN
    RAISE EXCEPTION 'Hay fechas generadas en el futuro';
  END IF;
END $$;

-- Resumen
SELECT 'compras_sc' AS tabla, count(*) AS filas FROM compras.compras_sc
UNION ALL SELECT 'compras_sc_detalle', count(*) FROM compras.compras_sc_detalle
UNION ALL SELECT 'compras_oc', count(*) FROM compras.compras_oc
UNION ALL SELECT 'compras_detalle', count(*) FROM compras.compras_detalle
UNION ALL SELECT 'compras_historial_estado', count(*) FROM compras.compras_historial_estado;

COMMIT;
