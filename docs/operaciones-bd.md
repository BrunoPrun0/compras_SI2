# Operaciones de Compras sobre la BD compartida

**Para:** líder del equipo de Compras · **Fecha:** 08/12/2026

Hay dos tareas que debes ejecutar en la BD. Antes y después de cada una, avisa en el canal del curso, porque la BD es compartida.

| # | Tarea | Cuándo |
|---|---|---|
| 1 | Crear las vistas para Logística | Ya |
| 2 | Remapear los empleados a los de RRHH | Cuando RRHH incorpore al equipo de Compras |

---

## 1. Crear las vistas para Logística

**Archivo:** `database/schema/04_vistas_logistica.sql`

**Qué hace:** crea dos vistas de solo lectura, `compras.v_oc_recepcion` y `compras.v_oc_recepcion_detalle`. Logística las usa para saber qué falta recibir de cada OC, y nuestro backend para actualizar el estado de las OC. **No modifica ninguna tabla ni ningún dato.**

**Con qué usuario:** el mismo con que ejecutaste los scripts 01–03 (`si2_22026`). El usuario del backend no tiene permiso para crear objetos en `compras`.

**Ejecutar:**
```bash
psql "host=<HOST> port=5432 dbname=<BD> user=<USUARIO> sslmode=require" \
  -v ON_ERROR_STOP=1 -f database/schema/04_vistas_logistica.sql
```

**Verificar:**
```sql
SELECT id_oc, folio, estado FROM compras.v_oc_recepcion ORDER BY id_oc;
-- Deben aparecer solo OC EMITIDA o CON_PROBLEMAS
```

Para confirmarlo desde el backend, llama a la sincronización como ADMIN (en pruebas, el empleado 310):
```bash
curl -X POST -H "X-Empleado-Id: 310" http://localhost:3000/api/integracion/recepciones/sincronizar
```
La respuesta ya **no** debe traer el error *"Falta crear las vistas"*.

**Después:** avisar a Logística que las vistas están creadas.

**Deshacer** (solo si Logística todavía no las usa):
```sql
BEGIN;
DROP VIEW compras.v_oc_recepcion_detalle;
DROP VIEW compras.v_oc_recepcion;
COMMIT;
```

---

## 2. Remapear los empleados a los de RRHH

**Cuándo:** cuando RRHH haya creado al equipo de Compras en `rrhh.empleado` y les haya asignado sus roles (`JEFE_COMPRAS`, `ANALISTA_COMPRAS` o `ASISTENTE_COMPRAS`).

**Por qué:** hoy nuestras SC, OC e historial apuntan a los empleados de prueba 301–310, que **no existen** en RRHH. Antes de que el backend lea los empleados reales, esos ids deben cambiarse por los de RRHH.

**Pasos:**

1. Consultar los ids reales del equipo:
   ```sql
   SELECT e.id_empleado, e.nombre, e.apellido, r.nombre AS rol
   FROM rrhh.empleado e
   JOIN rrhh.empleado_rol er USING (id_empleado)
   JOIN rrhh.rol r USING (id_rol)
   WHERE r.nombre IN ('JEFE_COMPRAS', 'ANALISTA_COMPRAS', 'ASISTENTE_COMPRAS');
   ```
2. Armar con el equipo la tabla de equivalencias (`301 → id real`, …, `310 → id real`).
3. Ejecutar el script de remapeo, que prepararemos con esa tabla y revisaremos en un PR. El script actualiza, dentro de una transacción, estas columnas:
   - `compras_sc.id_empleado`
   - `compras_sc.id_gestor`
   - `compras_oc.id_empleado`
   - `compras_historial_estado.id_empleado`

   Si los datos de prueba ya se borraron, este paso no hace falta.
4. Cambiar en `backend/.env` de cada integrante:
   ```
   FUENTE_EMPLEADOS=rrhh
   RRHH_ROLES_PRUEBA=
   ```
5. Verificar: al arrancar el backend, el log dice `FUENTE_EMPLEADOS=rrhh`, y `GET /api/auth/me` con un integrante del equipo devuelve sus roles.
6. Avisar a Logística que ya pueden borrar `logistica.test_log_rrhh_empleado`.
