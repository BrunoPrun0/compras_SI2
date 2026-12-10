# Operaciones de Compras sobre la BD compartida

**Para:** quien ejecute o revise cambios en la BD del curso · **Actualizado:** 09/12/2026

Este documento es el **registro** de lo que Compras ejecutó en la BD compartida: qué script, cuándo, qué hizo, cómo comprobarlo y cómo deshacerlo. Al final están las reglas para ejecutar algo nuevo y lo que queda pendiente.

Contexto: `docs/decisiones.md` (reglas y contrato) · `docs/integracion-logistica.md` (contrato con Logística) · `docs/pruebas-integracion.md` (pruebas).

---

## 1. Reglas

- La BD es compartida con los demás grupos. **Avisar en el canal del curso antes y después de ejecutar cualquier script.**
- Compras solo crea o modifica objetos del schema `compras`. Los demás schemas los cambia su dueño. Compras **solo lee** `rrhh`, `inventario` y `logistica`.
- Los scripts los ejecuta **una sola persona** del equipo, con el usuario dueño del schema (`si2_22026`).
- Cada script va entre `BEGIN` y `COMMIT`: si algo falla, no queda nada a medias. Antes se prueba con `ROLLBACK` en vez de `COMMIT`.
- No se editan a mano filas de `compras_*`: todo cambio de datos va en un script versionado en el repo.
- Nunca `DELETE`, `TRUNCATE` ni `DROP` sobre datos existentes. Ojo: `TRUNCATE ... CASCADE` borraría datos de otros módulos, porque Inventario y Logística tienen FK hacia `compras_oc` y `compras_proveedor`.

Comando base, si se usa `psql` (en DBeaver: abrir el archivo y ejecutar con Alt+X):
```bash
psql "host=<HOST> port=5432 dbname=<BD> user=<USUARIO> sslmode=require" -v ON_ERROR_STOP=1 -f <archivo.sql>
```

---

## 2. Registro de ejecuciones

| # | Script | Fecha | Qué hizo | Estado |
|---|---|---|---|---|
| 1 | `database/schema/01_compras.sql` | Sprint 2 (26/10) | Tablas `compras_*` | ✅ |
| 2 | `database/schema/02_ajustes_estados.sql` | Sprint 2 (26/10) | Estados nuevos de SC y OC, folios, fechas para los KPIs e índices | ✅ |
| 3 | `database/seeds/01_seed_compras.sql` | Sprint 2 (27/10) | Proveedores, 14 SC y 12 OC de prueba (empleados 301–310) | ✅ **Obsoleto**: se niega a correr desde el #6 |
| 4 | `database/schema/03_inventario.sql` | Sprint 2 (27/10) | Cantidades enteras y FK hacia `inventario.inv_producto` (validadas) | ✅ |
| 5 | `database/schema/04_vistas_logistica.sql` | 09/12/2026 | Vistas `compras.v_oc_recepcion` y `v_oc_recepcion_detalle` para Logística | ✅ |
| 6 | `database/schema/05_empleados_rrhh.sql` | 09/12/2026 | Remapeo de los empleados de prueba 301–310 a los empleados reales del equipo | ✅ |
| 7 | `database/seeds/02_seed_historico.sql` | 09/12/2026 | 110 OC históricas (dic-2025 a nov-2026), con sus SC e historial | ✅ |
| 8 | `database/analitica/01_vistas_kpi.sql` | 09/12/2026 | 7 vistas `compras.v_kpi_*` para Power BI | ✅ |

### #5 Vistas para Logística

- **Qué crea:** dos vistas de solo lectura. **No modifica tablas ni datos.**
  - `compras.v_oc_recepcion`: las OC EMITIDA o CON_PROBLEMAS.
  - `compras.v_oc_recepcion_detalle`: el saldo por producto, con lo pedido, recibido, dañado, apto y pendiente.
- **Quién las usa:**
  - Logística, para limitar cada entrega a lo pendiente.
  - Nuestro sincronizador, para cambiar el estado de las OC.
- **Verificar:**
  ```sql
  SELECT id_oc, folio, estado FROM compras.v_oc_recepcion ORDER BY id_oc;  -- solo EMITIDA / CON_PROBLEMAS
  ```
  Además, `POST /api/integracion/recepciones/sincronizar` como ADMIN ya no responde "Falta crear las vistas".
- **Volver a ejecutar:** se puede, porque usa `CREATE OR REPLACE VIEW`, mientras no cambien las columnas. Para quitar, renombrar o reordenar columnas hay que borrar las vistas, y **avisar antes a Logística**, porque su código las lee.
- **Deshacer** (solo si Logística no las usa):
  ```sql
  BEGIN; DROP VIEW compras.v_oc_recepcion_detalle; DROP VIEW compras.v_oc_recepcion; COMMIT;
  ```

### #6 Remapeo de empleados a RRHH

- **Requisito cumplido:** RRHH incorporó al equipo con sus roles.

  | id | Integrante | Rol en RRHH |
  |---|---|---|
  | 31 | Adrián Elgueta | ANALISTA_COMPRAS |
  | 32 | Nabil Haddad | JEFE_COMPRAS |
  | 33 | Paula Núñez | ASISTENTE_COMPRAS |
  | 34 | Abraham Sepúlveda | ANALISTA_COMPRAS |
  | 36 | Diego Parga | JEFE_COMPRAS |

- **Equivalencias aplicadas:**

  | Ids de prueba | → id real |
  |---|---|
  | 303, 305 | 31 |
  | 306 | 32 |
  | 301, 302, 309 | 33 |
  | 304, 307, 310 | 34 |
  | 308 | 36 |

- **Columnas actualizadas:** `compras_sc.id_empleado`, `compras_sc.id_gestor`, `compras_oc.id_empleado` y `compras_historial_estado.id_empleado`.
- **Comprobaciones del propio script:**
  - Antes de actualizar: que los empleados destino existan, estén activos y tengan su rol, y que no quede ningún id 300–399 sin equivalencia.
  - Después: V5, es decir, ningún gestor aprueba su propia SC.
- **Verificar:**
  ```sql
  SELECT count(*) FROM compras.compras_sc WHERE id_empleado BETWEEN 300 AND 399 OR id_gestor BETWEEN 300 AND 399;  -- 0
  SELECT count(*) FROM compras.compras_oc WHERE id_empleado BETWEEN 300 AND 399;                                   -- 0
  SELECT count(*) FROM compras.compras_sc WHERE id_gestor = id_empleado;                                           -- 0
  ```
- **Configuración que acompaña al remapeo** (en el `backend/.env` de cada integrante): `FUENTE_EMPLEADOS=rrhh`, `RRHH_ROLES_PRUEBA=` vacía, `AUTH_MODE=jwt` y su `JWT_SECRET`.
- **Efecto secundario conocido:** el seed #3 había registrado las recepciones de las OC 1, 2, 3 y 7 con el empleado de prueba 304, un operador de Logística. Al remapear quedaron a nombre de 34. Es un dato de prueba y no se corrige a mano.
- **Volver a ejecutar:** no cambia nada, porque ya no quedan ids 301–310.

### #7 Seed histórico (≥ 100 OC)

- **Qué inserta:**
  - 100 SC APROBADA, cada una con su OC, de las cuales ~10 se cancelan y se reemplazan por otra OC con otro proveedor.
  - 16 SC RECHAZADA y 6 SC ANULADA.
  - El historial de todas. Las fechas van de diciembre de 2025 a noviembre de 2026.
- **Resultado:** 124 OC, 293 líneas, 141 SC y 778 filas de historial en total. ~67 % de las OC llegó a tiempo y 10 pasaron por CON_PROBLEMAS.
- **Lo que cuida:**
  - Respeta V5, V7 y V8.
  - Precios derivados de `cant_piezas`.
  - Ninguna OC histórica queda EMITIDA, CON_PROBLEMAS ni BORRADOR. Así no aparecen en las vistas de Logística ni como líneas disponibles en la app.
- **Efecto para Finanzas:** las ~100 COMPLETADA aparecen con `habilitada_pago = true` en su endpoint.
- **Volver a ejecutar:** no hace nada si ya existe alguna SC anterior al 01/09/2026. Es determinista, por `setseed`.
- **Verificar:**
  ```sql
  SELECT estado, count(*) FROM compras.compras_oc GROUP BY 1;
  ```

### #8 Vistas KPI para Power BI

- **Qué crea:** `v_kpi_oc`, `v_kpi_oc_detalle`, `v_kpi_gasto_proveedor_mes`, `v_kpi_cumplimiento_plazos`, `v_kpi_ciclo_sc_oc`, `v_kpi_tasas_mes` y `v_kpi_sc_pendientes`, en el schema `compras`. Solo lectura, con las fechas en hora de Chile.
- **Usuario:** Power BI se conecta con el usuario del equipo. Se decidió no crear un usuario de solo lectura.
- **Detalle de las vistas y cómo usarlas:** `docs/powerbi/GUIA_POWERBI.md`.
- **Deshacer:** `DROP VIEW` de cada una, porque nada más depende de ellas.

---

## 3. Lo que hicieron otros módulos y nos afecta

| Módulo | Cambio | Efecto para Compras |
|---|---|---|
| Inventario | FK de `inventario.inv_recepciones_compra` hacia `compras_oc` y `compras_proveedor` (validadas) | No se puede borrar una OC o un proveedor con ingresos en Inventario. Una OC con ingresos no se puede cancelar (regla del backend) |
| Logística | FK de `logistica.log_recepcion` hacia `compras_oc`, `compras_proveedor` y `rrhh.empleado` (`NOT VALID`) | Lo mismo con las actas de recepción |
| Logística | Borró sus actas de prueba: `log_recepcion` está vacía al 09/12 | No hay recepciones que sincronizar. La OC 14 tiene un ingreso en Inventario sin acta, que Logística debe registrar |
| RRHH | Creó a los empleados 31–34 y 36 con sus usuarios (`rrhh.usuario`) | Habilitó el #6 y el login real |

**Aviso para Logística:** Compras ya no usa `logistica.test_log_rrhh_empleado` en producción (solo el modo dev, `FUENTE_EMPLEADOS=prueba`). Pueden borrarla si quieren.

---

## 4. Pendiente

- **Usuario ADMIN en RRHH:** Tomás Navarro (id 10) tiene el rol Administrador pero no tiene fila en `rrhh.usuario`, así que no puede iniciar sesión. Pedir a RRHH que le cree su usuario o que asigne el rol a un integrante.
- **Acta de la OC 14:** la registra Logística con la guía `GP-PRUEBA-OC14-01`.
- **FK desde nuestras columnas de empleado hacia `rrhh.empleado`** (opcional): `compras_sc.id_empleado`, `id_gestor`, `compras_oc.id_empleado` y `compras_historial_estado.id_empleado`. Desde el #6 todos los ids existen en RRHH, así que se pueden crear validadas. Requiere un script `06_*` y avisar antes.

---

## Glosario

- **Vista:** consulta guardada con un nombre. Se lee como una tabla, pero no guarda datos; siempre muestra lo actual.
- **FK (llave foránea):** regla de la BD que exige que un valor exista en otra tabla. Impide insertar referencias rotas y borrar filas referenciadas.
- **`NOT VALID`:** la FK se aplica a las filas nuevas, pero no se comprobó sobre las que ya existían. `VALIDATE CONSTRAINT` las revisa después.
