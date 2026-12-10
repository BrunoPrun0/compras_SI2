-- Paso a los empleados reales de RRHH (docs/decisiones.md §1.1, "Para pasar a rrhh").
--
-- Hasta ahora las SC, OC e historial apuntaban a los empleados de prueba 301..310
-- (logistica.test_log_rrhh_empleado). RRHH ya incorporó al equipo de Compras con sus roles:
--   31 Adrián Elgueta     ANALISTA_COMPRAS   (COMPRADOR)
--   32 Nabil Haddad       JEFE_COMPRAS       (GESTOR_SC + COMPRADOR)
--   33 Paula Núñez        ASISTENTE_COMPRAS  (solo SOLICITANTE)
--   34 Abraham Sepulveda  ANALISTA_COMPRAS   (COMPRADOR)
--   36 Diego Parga        JEFE_COMPRAS       (GESTOR_SC + COMPRADOR)
--
-- Traducción: cada id de prueba pasa a un empleado real con el rol que tenía en los datos.
--   306, 308 (gestores)        → 32, 36
--   305, 307 (compradores)     → 31, 34
--   310 (comprador, canceló OC) → 34
--   301, 302, 309 (solicitantes) → 33
--   303 → 31, 304 → 34          (solicitantes; no aprueba ningún jefe a sí mismo: V5)
--
-- Después de ejecutarlo: FUENTE_EMPLEADOS=rrhh y RRHH_ROLES_PRUEBA vacía en backend/.env.
-- El seed 01 queda obsoleto (se niega a correr).
--
-- Una sola transacción: si una verificación falla, no cambia nada. Se puede volver a
-- ejecutar: si ya no quedan ids de prueba, no hace nada.

BEGIN;
SET LOCAL search_path TO compras;

DO $$
DECLARE
  -- id de prueba → id real
  v_mapa CONSTANT JSONB := '{"301":33,"302":33,"303":31,"304":34,"305":31,
                             "306":32,"307":34,"308":36,"309":33,"310":34}';
  v_n INT;
BEGIN
  -- 1. Los destinos existen en RRHH, están activos y tienen el rol esperado
  SELECT count(*) INTO v_n
  FROM (VALUES (31, 'ANALISTA_COMPRAS'), (32, 'JEFE_COMPRAS'), (33, 'ASISTENTE_COMPRAS'),
               (34, 'ANALISTA_COMPRAS'), (36, 'JEFE_COMPRAS')) AS d(id, rol)
  WHERE NOT EXISTS (
    SELECT 1 FROM rrhh.empleado e
    JOIN rrhh.empleado_rol er ON er.id_empleado = e.id_empleado
    JOIN rrhh.rol r ON r.id_rol = er.id_rol
    WHERE e.id_empleado = d.id AND lower(e.estado::text) = 'activo' AND r.nombre = d.rol);
  IF v_n > 0 THEN
    RAISE EXCEPTION '% empleado(s) de destino no existen en RRHH, no están activos o no tienen su rol', v_n;
  END IF;

  -- 2. Ningún id fuera del mapa en el rango de prueba (evita dejar uno sin traducir)
  SELECT count(*) INTO v_n FROM (
    SELECT id_empleado AS id FROM compras_sc
    UNION SELECT id_gestor FROM compras_sc
    UNION SELECT id_empleado FROM compras_oc
    UNION SELECT id_empleado FROM compras_historial_estado) x
  WHERE x.id BETWEEN 300 AND 399 AND NOT (v_mapa ? x.id::text);
  IF v_n > 0 THEN
    RAISE EXCEPTION '% id(s) de prueba no están en el mapa', v_n;
  END IF;

  -- 3. Traducción
  UPDATE compras_sc SET id_empleado = (v_mapa ->> id_empleado::text)::int
   WHERE v_mapa ? id_empleado::text;
  UPDATE compras_sc SET id_gestor = (v_mapa ->> id_gestor::text)::int
   WHERE id_gestor IS NOT NULL AND v_mapa ? id_gestor::text;
  UPDATE compras_oc SET id_empleado = (v_mapa ->> id_empleado::text)::int
   WHERE v_mapa ? id_empleado::text;
  UPDATE compras_historial_estado SET id_empleado = (v_mapa ->> id_empleado::text)::int
   WHERE v_mapa ? id_empleado::text;

  -- 4. V5 sigue cumpliéndose: ningún gestor aprobó o rechazó su propia SC
  SELECT count(*) INTO v_n FROM compras_sc WHERE id_gestor = id_empleado;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'La traducción deja % SC aprobadas/rechazadas por su propio solicitante (V5)', v_n;
  END IF;
END $$;

COMMIT;
