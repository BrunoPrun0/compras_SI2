# Operaciones sobre la base de datos compartida

**Para:** quien ejecute los cambios en la BD (líder del equipo de Compras) · **Fecha:** 08/12/2026

Este documento reúne **todo lo que hay que hacer directamente en la BD compartida** para la integración con Logística: qué se ejecuta, en qué orden, quién lo hace, cómo se comprueba y cómo se deshace. Se puede seguir sin haber participado en el desarrollo.

Contexto: [`docs/auditoria-logistica.md`](auditoria-logistica.md) (por qué) · [`docs/integracion-logistica.md`](integracion-logistica.md) (contrato con Logística) · [`docs/decisiones.md`](decisiones.md) §1.1 y §4 (reglas).

---

## 0. Resumen

| # | Tarea | Quién | Cuándo | Cambia la BD |
|---|---|---|---|---|
| A | Crear las vistas para Logística (`04_vistas_logistica.sql`) | Compras (líder) | **Ya**, antes de la demo | Sí: crea 2 vistas, no toca datos |
| B | DDL 004 y arreglo del seed de Logística | Logística | Ya (no depende de A) | Sí, en el schema `logistica` |
| C | Prueba de la integración con una OC real | Compras + Logística | Después de A, B y los cambios L2–L4 de Logística | Sí: datos reales de prueba |
| D | Limpieza coordinada de los datos de prueba | Inventario → Logística → Compras | Al terminar la integración | Sí: **borra datos** |
| E | Remapeo de empleados y cambio a `FUENTE_EMPLEADOS=rrhh` | Compras | Cuando RRHH incorpore al equipo de Compras | Sí: actualiza ids |
| F | Seed de la demo | Compras (+ Logística para las recepciones) | Después de D (y de E si ya ocurrió) | Sí: inserta datos |

**Reglas que aplican a todo:**
- Toda la BD es compartida con los demás grupos. **Avisar en el canal del curso antes de ejecutar cualquier script**, y avisar también al terminar.
- Compras solo crea o modifica objetos del schema `compras`. Los de otros schemas los cambia su dueño.
- Cada script se ejecuta con `-v ON_ERROR_STOP=1`. Los nuestros van entre `BEGIN` y `COMMIT`: si algo falla, no queda nada a medias.
- El README prohíbe `DELETE`, `TRUNCATE` y `DROP` sobre datos existentes. **La tarea D es una excepción que el equipo debe aprobar explícitamente.**

Comando base (reemplazar los datos de conexión):
```bash
psql "host=<HOST> port=5432 dbname=<BD> user=<USUARIO> sslmode=require" -v ON_ERROR_STOP=1 -f <archivo.sql>
```

---

## A. Crear las vistas para Logística

**Archivo:** `database/schema/04_vistas_logistica.sql` (rama `feat/integracion-logistica`).

**Qué hace:** crea dos vistas de solo lectura en el schema `compras`.
- `compras.v_oc_recepcion`: las OC `EMITIDA` o `CON_PROBLEMAS`, con folio, proveedor, fechas y el día de la última recepción.
- `compras.v_oc_recepcion_detalle`: el saldo por producto (pedido, recibido, dañado, apto y pendiente).

Lo usan Logística (para limitar cada entrega) y nuestro sincronizador (para cambiar el estado de las OC). **No modifica ninguna tabla ni ningún dato.**

**Por qué lo debe ejecutar el líder:** el usuario de la BD que usa el backend (`neondb_owner`) **no tiene permiso para crear objetos en `compras`**. El dueño del schema es `si2_22026`. Hay que usar el mismo usuario con que se ejecutaron los scripts 01–03, que además debe poder leer `logistica.log_recepcion` y `logistica.log_recepcion_detalle` (el dueño de todos los schemas puede).

**Antes de ejecutar**
1. Avisar en el canal.
2. Comprobar que las vistas no existan (la primera vez debe dar 0):
   ```sql
   SELECT count(*) FROM information_schema.views WHERE table_schema = 'compras';
   ```

**Ejecutar**
```bash
psql "<conexión>" -v ON_ERROR_STOP=1 -f database/schema/04_vistas_logistica.sql
```

**Verificar**
```sql
-- 1. Deben aparecer solo OC EMITIDA o CON_PROBLEMAS (al 08/12/2026: 3, 4, 6, 8, 11, 14)
SELECT id_oc, folio, estado, fecha_ultima_recepcion FROM compras.v_oc_recepcion ORDER BY id_oc;

-- 2. Una fila por producto; sin recepciones, pendiente = esperada
SELECT * FROM compras.v_oc_recepcion_detalle ORDER BY id_oc, id_producto;
```

**4. Comprobar desde el backend:** levantarlo con un usuario ADMIN (en pruebas, el 310) y llamar a la sincronización:
```bash
curl -X POST -H "X-Empleado-Id: 310" http://localhost:3000/api/integracion/recepciones/sincronizar
```
La respuesta **no** debe traer el error *"Falta crear las vistas"*. Antes de crear las vistas, el backend responde ese error y lo repite en el log cada 5 minutos: es esperado.

**Después:** avisar a Logística que ya pueden hacer L2, L3, L4 y L7 (ver `docs/integracion-logistica.md` §5).

**Volver a ejecutar:** se puede, porque usa `CREATE OR REPLACE VIEW`, mientras no cambien las columnas. Para **quitar, renombrar o reordenar** columnas hay que borrar las vistas y crearlas de nuevo, y **avisar antes a Logística**, porque su código las lee.

**Deshacer** (solo si Logística todavía no las usa):
```sql
BEGIN;
DROP VIEW compras.v_oc_recepcion_detalle;  -- primero el detalle: depende de la cabecera
DROP VIEW compras.v_oc_recepcion;
COMMIT;
```
Sin `CASCADE` a propósito: si algo más depende de las vistas, el `DROP` falla en vez de borrarlo en silencio.

---

## B. Cambios de Logística en la BD (para coordinar)

Los ejecuta Logística en su schema. Compras solo necesita saber que ocurrieron. Detalle en `docs/integracion-logistica.md`, L5 y L1.

1. **L5 primero:** arreglar su seed para que no borre ni inserte recepciones. Si no, el paso 2 hace fallar su seed.
2. **L1:** ejecutar su `db/ddl/004_maestros_rrhh_compras.sql` (`npm run db:ddl`). Crea FK desde `logistica.log_recepcion` hacia nuestras `compras_oc` y `compras_proveedor`.

**Qué significa para Compras:** desde ese momento **no se puede borrar una OC o un proveedor que tenga recepciones en Logística**. Inventario ya tiene una restricción igual (`inventario.inv_recepciones_compra`, validada). Nunca borramos OC en el uso normal; solo importa en la tarea D.

**Comprobar que se ejecutó:**
```sql
SELECT conname, confrelid::regclass, convalidated
FROM pg_constraint WHERE conrelid = 'logistica.log_recepcion'::regclass AND contype = 'f';
-- Esperado: log_recepcion_id_oc_fkey → compras.compras_oc, log_recepcion_id_proveedor_fkey →
-- compras.compras_proveedor, y la del receptor → rrhh.empleado (las tres con convalidated = f)
```

---

## C. Prueba de la integración (con una OC real)

**Requisitos:** A ejecutada, B ejecutada y los cambios L2–L4 de Logística desplegados.

1. Compras emite una OC desde la app con al menos dos productos. Por ejemplo, 3 unidades de A y 4 de B.
2. Logística registra en su pantalla una **entrega parcial con daño**: 2 de A y 4 de B, con 1 de B dañada.
3. Un ADMIN de Compras fuerza la sincronización (`POST /api/integracion/recepciones/sincronizar`), o se esperan 5 minutos.
   - **Esperado:** la OC pasa a `CON_PROBLEMAS` y el historial dice *"faltan 1 × A, 1 × B; dañadas 1 × B"*.
   - `v_oc_recepcion_detalle` muestra pendiente 1 y 1.
4. Logística registra el **complemento**: 1 de A y 1 de B. Su pantalla debe proponer 1 y 1, y no dejar recibir más.
5. Se sincroniza de nuevo.
   - **Esperado:** la OC pasa a `COMPLETADA`.
   - `fecha_recepcion_real` es el día de hoy (en Chile).
   - La OC desaparece de las vistas.
6. Intentar cancelar otra OC `EMITIDA` que ya tenga una recepción: debe responder 409 `TRANSICION_INVALIDA`.

Estos datos son de prueba y se borran en D.

---

## D. Limpieza coordinada de los datos de prueba

**Cuándo:** cuando la integración funcione de punta a punta (C pasó) y Logística haya terminado sus cambios.
**Requisito:** aprobación explícita del equipo, porque es una excepción a la regla del README.

**Por qué hay un orden obligatorio.** Hay llaves foráneas entre módulos. La BD no deja borrar una fila a la que otra apunta:

```
inventario.inv_recepciones_compra ──FK──► compras.compras_oc / compras_proveedor   (validada)
logistica.log_recepcion          ──FK──► compras.compras_oc / compras_proveedor   (después de B)
```

**Orden:**

| Paso | Quién | Qué borra | Notas |
|---|---|---|---|
| D1 | **Inventario** | Sus filas de `inv_recepciones_compra` (y movimientos) que apunten a las OC que se van a borrar | Inventario decide qué hace con el stock que esas recepciones sumaron |
| D2 | **Logística** | Sus recepciones de prueba: las 12 contra las OC 8001–8010 y las de la prueba C | Después ejecuta `VALIDATE CONSTRAINT` (su L9) |
| D3 | **Compras** | Sus SC, OC e historial de prueba | Ver abajo |

**D3 en Compras.** Borrar en este orden, de lo que depende hacia lo que es referenciado:
1. `compras_historial_estado` (de las SC y OC que se borran);
2. `compras_detalle`;
3. `compras_oc`;
4. `compras_sc_detalle`;
5. `compras_sc`.

Pendiente de decidir:
- **¿Se borra todo o solo lo que apunta a los empleados 301–310?** Hoy todos los datos de Compras apuntan a esos ids.
- **¿Se conservan los proveedores?** Recomendación: conservarlos. Son datos maestros y otros módulos los referencian (Inventario, Logística).
- **No usar `TRUNCATE`.** Falla porque otras tablas tienen FK hacia `compras_oc` y `compras_proveedor`, y `TRUNCATE ... CASCADE` borraría datos de **otros módulos**. Usar `DELETE` con `WHERE`, dentro de `BEGIN`/`COMMIT`.
- **Ids y folios:** con `DELETE` los ids siguen desde el último usado (la próxima OC sería `OC-2026-00015`). Reiniciarlos exige `ALTER TABLE ... ALTER COLUMN ... RESTART`. Recomendación: no reiniciarlos.

El script de limpieza (`database/seeds/` o `database/mantencion/`) se escribe cuando se decidan estos puntos, y se revisa en un PR antes de ejecutarlo.

**Verificar después de D:**
```sql
SELECT count(*) FROM compras.compras_oc;                -- lo que se decidió conservar
SELECT count(*) FROM logistica.log_recepcion;           -- 0 (o solo lo conservado)
SELECT count(*) FROM inventario.inv_recepciones_compra; -- según lo que decida Inventario
```

---

## E. Pasar a los empleados reales de RRHH

**Cuándo:** cuando RRHH haya creado al equipo de Compras en `rrhh.empleado` y les haya asignado los roles `JEFE_COMPRAS`, `ANALISTA_COMPRAS` o `ASISTENTE_COMPRAS` (ids 23–25 de `rrhh.rol`).

**Situación actual:** el backend usa `FUENTE_EMPLEADOS=prueba`, que lee los empleados 301–310 de `logistica.test_log_rrhh_empleado`. Esos ids **no existen** en `rrhh.empleado`, y todas nuestras SC, OC e historial apuntan a ellos.

**Pasos:**
1. **Comprobar en RRHH:**
   ```sql
   SELECT e.id_empleado, e.nombre, e.apellido, r.nombre AS rol
   FROM rrhh.empleado e JOIN rrhh.empleado_rol er USING (id_empleado) JOIN rrhh.rol r USING (id_rol)
   WHERE r.nombre IN ('JEFE_COMPRAS', 'ANALISTA_COMPRAS', 'ASISTENTE_COMPRAS');
   ```
2. **Actualizar los ids en nuestras tablas.** Dos caminos:
   - si D ya borró los datos de prueba, no hay nada que remapear: el seed F se escribe directamente con ids reales;
   - si se conservan datos, un script `UPDATE` con una tabla de equivalencias `301 → <id real>`, …, sobre `compras_sc.id_empleado`, `compras_sc.id_gestor`, `compras_oc.id_empleado` y `compras_historial_estado.id_empleado`. Los ids de RRHH que ya estén en el historial (receptores de Logística) no se tocan.
3. **Opcional, recomendado:** crear FK desde esas columnas hacia `rrhh.empleado(id_empleado)`, como hicieron Inventario y Logística. Si el paso 2 dejó todo con ids reales, se crean normales. Si queda alguna fila antigua sin remapear, se crean `NOT VALID`: la regla se aplica solo a las filas nuevas y después se ejecuta `VALIDATE CONSTRAINT` cuando esté limpio.
4. **Configuración** (cada integrante, en `backend/.env`):
   ```
   FUENTE_EMPLEADOS=rrhh
   RRHH_ROLES_PRUEBA=
   ```
5. **Verificar:** al arrancar, el log del backend dice `FUENTE_EMPLEADOS=rrhh` y no muestra avisos de `RRHH_ROLES_PRUEBA`. `GET /api/auth/me` con un empleado del equipo devuelve sus roles.
6. **Avisar a Logística** que ya pueden borrar `test_log_rrhh_empleado` (su L11).

---

## F. Seed de la demo

**Cuándo:** después de D (y de E, si ya se pudo). Lo que debe incluir:
- **Proveedores** activos e inactivos (pueden ser los conservados en D).
- **SC en todos los estados:** `BORRADOR`, `PENDIENTE`, `APROBADA`, `RECHAZADA` (con motivo), `ANULADA`. Las aprobadas y rechazadas, resueltas por un gestor distinto del solicitante.
- **OC en todos los estados:** `BORRADOR`, `EMITIDA`, `CON_PROBLEMAS`, `COMPLETADA`, `CANCELADA`, con sus líneas respaldadas por SC aprobadas.
- **Recepciones: se registran desde la aplicación de Logística, no por SQL.** Así Inventario también registra el ingreso, y la OC llega a `CON_PROBLEMAS` o `COMPLETADA` por el sincronizador, como en la realidad. Por SQL quedarían recepciones sin stock en Inventario.
- **Empleados:** ids reales de `rrhh.empleado` si E ya ocurrió; si no, 301–310 con `RRHH_ROLES_PRUEBA`.
- **Para los KPIs** (`decisiones.md` §7, Sprint 4): ≥ 100 OC históricas en los últimos 12 meses. Las OC `COMPLETADA` históricas pueden ir sin recepciones: el sincronizador solo revisa `EMITIDA` y `CON_PROBLEMAS`.
- Debe ser **idempotente** (`ON CONFLICT DO NOTHING`) y **nunca borrar nada**, como el seed actual.

---

## Glosario

- **Vista:** consulta guardada con un nombre. Se lee como una tabla, pero no guarda datos; siempre muestra lo actual.
- **FK (llave foránea):** regla de la BD que exige que un valor exista en otra tabla. Impide insertar referencias rotas y borrar filas referenciadas.
- **`NOT VALID`:** crea la FK sin revisar las filas que ya existen; solo se aplica a las nuevas o modificadas.
- **`VALIDATE CONSTRAINT`:** revisa las filas antiguas de una FK `NOT VALID`. Si todas cumplen, la FK queda completa.
- **DDL / DML:** scripts que cambian la estructura (tablas, vistas, llaves) o los datos (insertar, actualizar, borrar).
