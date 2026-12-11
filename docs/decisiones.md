# Decisiones del módulo Compras (fuente única de verdad)

Este documento resuelve las incoherencias del anteproyecto y lo alinea con el documento del curso
("Proyecto SI2"). Front y back deben respetarlo. Si algo aquí contradice el anteproyecto, manda este documento.

## 1. Alcance del módulo

Compras es dueño de: **proveedores, solicitudes de compra (SC) y órdenes de compra (OC)**.

| Maestro / tabla | Dueño | Qué hace Compras |
|---|---|---|
| `compras_proveedor` | Compras | CRUD + activar/desactivar |
| `inv_producto` + `inv_temas` (catálogo) | Inventario | **Solo lectura**. Todos los productos son sets inventariables |
| `rrhh.empleado`, `rrhh.empleado_rol`, `rrhh.rol`, `rrhh.usuario` | RRHH | **Solo lectura** (empleados, roles y estado de la cuenta para validar la sesión) |
| `log_recepcion` + `log_recepcion_detalle` | Logística | **Solo lectura**: de ahí sale la recepción de cada OC (verificación contra guía y OC) |
| `inv_stock_bodega` | Inventario | **Solo lectura**: stock físico. Compras no toca stock |
| `v_kpi_stock_bajo_bodega` (vista) | Inventario | **Solo lectura**: alerta de stock bajo mínimo en el panel (ver abajo) |

### 1.1 Correspondencia con las tablas de Inventario y Logística

Estructura verificada en la BD compartida el 27/10/2026. Cada módulo tiene su propio schema:

| Módulo | Schema |
|---|---|
| Compras (nuestras tablas `compras_*`) | `compras` |
| Inventario (`inv_*`) | `inventario` |
| Logística (`log_*`) | `logistica` |
| RRHH | `rrhh` (publicado; 23 empleados al 08/12/2026, ver abajo) |

**Empleados (fuente intercambiable, `FUENTE_EMPLEADOS` en `backend/.env`):**
- `prueba` (solo desarrollo): `logistica.test_log_rrhh_empleado` (ids 301–310). Esos ids **no existen** en `rrhh.empleado`. Desde el 09/12 ya no queda ninguna SC, OC ni fila de historial apuntando a ellos.
- `rrhh` (entrega): `rrhh.empleado` (nombre + apellido; activo = `estado = 'activo'`, RRHH no borra empleados) y sus roles en `rrhh.empleado_rol` → `rrhh.rol`.
- Solo `backend/src/auth/empleados.repository.ts` sabe de dónde vienen los empleados.
- Paso a `rrhh`, hecho el 09/12/2026:
  - RRHH incorporó al equipo como empleados 31 a 34 y 36, con sus roles. El ADMIN es Tomás Navarro (id 10, rol Administrador).
  - `database/schema/05_empleados_rrhh.sql` remapeó los ids 301–310 de SC, OC e historial: 303 y 305 → 31; 306 → 32; 301, 302 y 309 → 33; 304, 307 y 310 → 34; 308 → 36.
  - En el `.env`: `FUENTE_EMPLEADOS=rrhh`, `RRHH_ROLES_PRUEBA` vacía y `AUTH_MODE=jwt`.
  - El seed `01_seed_compras.sql` quedó obsoleto: se niega a correr si encuentra estos empleados.

Toda referencia a tablas de otro módulo, en SQL y en las entidades de TypeORM (`@Entity({ schema: ... })`), va calificada con su schema (`inventario.inv_producto`, `logistica.log_recepcion`). Los scripts de `database/` empiezan con `SET LOCAL search_path TO compras;` dentro de la transacción.

| Campo del contrato (`Producto`) | Origen |
|---|---|
| `idProducto` | `inv_producto.id_producto` |
| `sku` | `inv_producto.sku` |
| `nombre` | `inv_producto.nombre_set` |
| `coleccion` | `inv_temas.nombre_tema` (vía `inv_producto.id_tema`) |
| `cantPiezas` | `inv_producto.cant_piezas` |
| `activo` | `inv_producto.activo` |
| `precioReferencia` | Último `precio_unitario` pagado en una OC EMITIDA/COMPLETADA (Inventario no guarda precio); `null` si nunca se ha comprado |

**Recepción de una OC** (Logística la registra; Compras solo la lee). Detalle y motivos en `docs/auditoria-logistica.md`.
- **Contrato con Logística: vistas de solo lectura** (`database/schema/04_vistas_logistica.sql`, ejecutado en la BD compartida el 09/12/2026). Logística lee `compras.v_oc_recepcion` (cabecera) y `compras.v_oc_recepcion_detalle` (saldo por producto), nunca las tablas `compras_*`. Solo aparecen OC `EMITIDA` o `CON_PROBLEMAS`.
- Una OC puede tener **varias recepciones** (entregas parciales). Siempre se evalúa el **acumulado** de todas.
- **Saldo por producto** (una sola fórmula, en la vista, para los dos módulos):
  - `apta = Σ cantidad_recibida − Σ cantidad_danada` (lo que entra a Inventario);
  - `pendiente = max(pedida − apta, 0)`. Logística acepta como máximo lo pendiente en cada entrega.
- **COMPLETADA** si todo lo pendiente es 0, ninguna apta supera lo pedido y no llegó nada que no se pidió. En otro caso → **CON_PROBLEMAS**. Una unidad dañada que el proveedor repone no impide completar la OC.
- El sincronizador reevalúa las OC `EMITIDA` y `CON_PROBLEMAS` con al menos una recepción, cada `RECEPCIONES_SYNC_MINUTOS` (5) y a pedido de un ADMIN. Solo escribe historial cuando el estado cambia. El comentario lista faltantes, excesos, no pedidos y dañadas. El autor es el receptor de la última entrega (`id_empleado_receptor`).
- `fecha_recepcion_real` = día **en hora de Chile** de la última recepción. `log_recepcion.fecha_recepcion` es `timestamp` sin zona escrito **en UTC** (la BD está en GMT): se convierte antes de tomar el día. También aplica a `resolver` → COMPLETADA.
- `log_recepcion.estado` (`CONFORME`, `CON_OBSERVACIONES`, `PARCIAL`) describe **una entrega**, no la OC. Compras no lo usa. Las actas **no se anulan**.
- `observacion` está en la cabecera (`log_recepcion`), no en el detalle.
- Orden real en Logística: primero Inventario registra el ingreso de las aptas (`inv_recepciones_compra` / `inv_movimiento`) y después se guarda el acta. Compras no participa en ese paso.
- Una OC `EMITIDA` con recepciones no se puede cancelar (Inventario ya ingresó ese stock). Se espera a que pase a `CON_PROBLEMAS` y se usa `resolver`.

**Stock físico** de un producto = `SUM(inv_stock_bodega.cantidad_disponible)` de todas las bodegas.

**Alerta de stock bajo mínimo** (acordado con Inventario, 09/12/2026): se lee la vista `inventario.v_kpi_stock_bajo_bodega` (una fila por producto activo y bodega con `cantidad_disponible < cantidad_minima`; trae `deficit_unidades` y `es_quiebre`). No se usa su API (`GET /api/v1/stock`): la vista no necesita API key ni que su servidor esté arriba. `GET /integracion/stock-bajo-minimo` agrupa por producto y calcula `cantidadSugerida = max(Σ déficit − unidades en OC EMITIDA, 0)`. Inventario avisa antes de cambiar las columnas de la vista.

**Fuera del contrato (09/12/2026):** `GET /integracion/transito` y `GET /integracion/oc-emitidas` (HU6.1/HU6.2, vista de unidades en tránsito para Inventario). Inventario no los pidió para el MVP y su backend necesitaría una API key. Quedan en `docs/trabajo-futuro.md` §2.

**Pedidos pendientes a otros grupos:**
- Logística: ver la lista de cambios en `docs/auditoria-logistica.md` §6.4. ✅ Sus FK `log_recepcion.id_oc → compras_oc` e `id_proveedor → compras_proveedor` (su `db/ddl/004`) ya existen en la BD compartida como `NOT VALID` (09/12/2026); se validan tras la limpieza de las recepciones de prueba (L9).
- Inventario: ✅ FK `inv_recepciones_compra.id_oc → compras_oc(id_oc)` e `id_proveedor → compras_proveedor(id_proveedor)` ya existen y están validadas (08/12/2026). Por eso no se puede borrar una OC o un proveedor con recepciones en Inventario.
- RRHH: incorporar al equipo de Compras como empleados y asignarles `JEFE_COMPRAS`, `ANALISTA_COMPRAS` o `ASISTENTE_COMPRAS` (roles 23–25, hoy sin asignar).

**Cuentas por pagar con Finanzas** (acordado el 09/12/2026):
- Una OC = una cuenta por pagar por su `total` (CLP con IVA). La deuda nace cuando la OC queda **COMPLETADA**. Solo pagos completos y sin registro de facturas en el MVP.
- Finanzas autoriza el **pago**, no la OC: la OC se emite sin aprobación financiera y el resultado del pago no cambia su estado.
- Finanzas lee nuestras OC por REST con `X-Api-Key` (`API_KEY_FINANZAS` en `backend/.env`): `GET /integracion/finanzas/ordenes?habilitada=true` y `GET /integracion/finanzas/ordenes/:id_oc` (§5). `habilitada_pago` no es una columna: es `estado = 'COMPLETADA'`. Las OC BORRADOR no se exponen.
- Su lado: `finanzas.cuenta_pagar` con `UNIQUE (id_oc)` y estados `pendiente`, `parcial` (no se usa), `pagada`, `anulada`. Un pago rechazado deja la cuenta `pendiente`; el motivo va en `autorizacion_financiera.observacion`. No crean FK hacia `compras_oc`: validan la OC por nuestra API.
- Para mostrar el estado del pago (opcional), Finanzas ofrece `GET /api/finanzas/integracion/compras/ordenes/:id_oc`.

Compras **nunca** crea ni modifica tablas de otros módulos en la BD compartida.

## 2. Estados

### Solicitud de Compra (SC)

```
BORRADOR ──enviar──▶ PENDIENTE ──aprobar──▶ APROBADA
    │                    │ └────rechazar──▶ RECHAZADA (motivo obligatorio)
    └──anular──▶ ANULADA ◀──anular──┘
```

- `BORRADOR`: editable por su creador; puede tener campos incompletos.
- `enviar`: valida campos obligatorios (motivo, ≥1 línea, cantidades > 0, productos activos).
- `anular`: solo el creador (o ADMIN), desde BORRADOR o PENDIENTE.
- `aprobar` / `rechazar`: solo GESTOR_SC, y **nunca sobre una SC propia**.
- Una SC APROBADA no cambia de estado al entrar en una OC; la trazabilidad la da `compras_detalle.id_sc_detalle`.

### Orden de Compra (OC)

```
BORRADOR ──emitir──▶ EMITIDA ──recepción conforme──▶ COMPLETADA
   │                    │ └──recepción no conforme──▶ CON_PROBLEMAS ──resolver──▶ COMPLETADA | CANCELADA
   └──cancelar──▶ CANCELADA ◀──cancelar──┘
```

- `EMITIDA` = en tránsito: sus cantidades se descuentan de la cantidad sugerida en la alerta de stock bajo mínimo.
- OC emitida es **inmutable** (no se editan líneas ni cabecera).
- `CANCELADA` reemplaza al "Rechazado" del BPMN.
- Las transiciones EMITIDA → COMPLETADA / CON_PROBLEMAS (y CON_PROBLEMAS → COMPLETADA) las aplica el sincronizador según las recepciones de Logística (regla de conformidad en §1.1).
- `cancelar` desde EMITIDA se rechaza (`TRANSICION_INVALIDA`) si la OC ya tiene recepciones en Logística (`log_recepcion`) o ingresos de stock en Inventario (`inv_recepciones_compra`): Inventario ingresa antes de que Logística guarde el acta.

Toda transición de SC u OC escribe una fila en `compras_historial_estado` **en la misma transacción**.

## 3. Reglas de negocio y validaciones

Todas se validan **en el servidor** (RT2). El front las repite solo para dar feedback rápido.

| # | Regla | Código de error |
|---|---|---|
| V1 | RUT de proveedor válido (módulo 11) y único | `PROVEEDOR_RUT_INVALIDO`, `PROVEEDOR_RUT_DUPLICADO` |
| V2 | SC no se envía con campos faltantes | `SC_INCOMPLETA` |
| V3 | Al crear/enviar una SC con un producto que ya está en otra SC PENDIENTE o APROBADA sin OC, se **advierte** y el usuario confirma (`confirmarDuplicado: true`) | `SC_POSIBLE_DUPLICADO` (409 con la lista de SC) |
| V4 | Rechazo de SC exige motivo (≥ 10 caracteres) | `SC_MOTIVO_RECHAZO_REQUERIDO` |
| V5 | Un gestor no puede aprobar/rechazar su propia SC | `SC_AUTOAPROBACION` |
| V6 | Solo transiciones válidas según el diagrama de estados | `TRANSICION_INVALIDA` |
| V7 | Cada línea de OC debe venir de una línea de SC APROBADA que no esté en otra OC no cancelada | `OC_LINEA_SIN_RESPALDO`, `OC_LINEA_YA_USADA` |
| V8 | Cantidad de línea de OC: 0 < cantidad ≤ cantidad solicitada; precio unitario > 0 | `OC_CANTIDAD_INVALIDA`, `OC_PRECIO_INVALIDO` |
| V9 | Emitir OC exige proveedor ACTIVO, ≥ 1 línea, productos activos en Inventario y fecha comprometida ≥ fecha de emisión | `OC_PROVEEDOR_INACTIVO`, `OC_INCOMPLETA` (`details.productosInactivos` con los ids) |
| V10 | OC emitida no se modifica | `OC_INMUTABLE` |
| V11 | Endpoint sin el rol requerido → 403 | `SIN_PERMISO` |

Códigos genéricos (fuera de las reglas): `VALIDACION` (400: body/query inválido, producto inexistente o repetido en una SC; `details.errores = [{campo, errores[]}]`), `NO_AUTENTICADO` (401), `NO_ENCONTRADO` (404), `CONFLICTO` (409), `ERROR_INTERNO` (500).
Status por código de regla: 400 `PROVEEDOR_RUT_INVALIDO`, `SC_INCOMPLETA`, `SC_MOTIVO_RECHAZO_REQUERIDO`, `OC_LINEA_SIN_RESPALDO`, `OC_CANTIDAD_INVALIDA`, `OC_PRECIO_INVALIDO`, `OC_INCOMPLETA`; 403 `SIN_PERMISO`, `SC_AUTOAPROBACION`; 409 `PROVEEDOR_RUT_DUPLICADO`, `SC_POSIBLE_DUPLICADO`, `TRANSICION_INVALIDA`, `OC_LINEA_YA_USADA`, `OC_PROVEEDOR_INACTIVO`, `OC_INMUTABLE`.

Precisiones de implementación (Sprint 2):
- V1: el RUT se guarda normalizado (`76123456-0`, DV `K` en mayúscula); se acepta con o sin puntos/guion.
- Una SC tiene **una línea por producto** (repetir un producto → `VALIDACION`). Los productos deben existir en el catálogo al crear/editar; que estén activos se exige al enviar (V2).
- V2 (`SC_INCOMPLETA`) → `details: { faltantes: ('motivo'|'lineas')[], cantidadesInvalidas: number[], productosInactivos: number[], productosInexistentes: number[] }` (ids de producto).
- Editar una SC que no está en BORRADOR → `TRANSICION_INVALIDA`; editar/enviar/anular una SC ajena → `SIN_PERMISO`.

- IVA 19 % calculado en servidor: `subtotal = Σ líneas`, `impuesto = round(subtotal × 0,19)`, `total = subtotal + impuesto`.
- Folios: `SC-AAAA-NNNNN` y `OC-AAAA-NNNNN` (año + id con ceros a la izquierda), asignados por el backend.
- Proveedor desactivado conserva su historial (no se borra nada; no hay DELETE físico de proveedores, SC ni OC).

## 4. Roles y permisos

Los roles vienen de RRHH (`rrhh.rol`, asignados en `rrhh.empleado_rol`). El mapa rol de RRHH → rol interno es una **constante en el código** (`ROLES_DESDE_RRHH` en `backend/src/auth/roles.ts`), no configuración: es una regla de negocio, versionada y con tests. Todo empleado activo es además `SOLICITANTE`, y quien tiene `ADMIN` recibe también todos los demás roles internos.

| Rol de RRHH | Roles internos |
|---|---|
| `JEFE_COMPRAS` | `GESTOR_SC`, `COMPRADOR` |
| `ANALISTA_COMPRAS` | `COMPRADOR` |
| `ASISTENTE_COMPRAS` | (solo `SOLICITANTE`) |
| `Administrador` | `ADMIN` (y con él todos los demás) |
| `JEFE_BODEGA`, `OPERADOR_BODEGA` | `INVENTARIO` |

**Solo para pruebas**, mientras RRHH no asigne los roles: `RRHH_ROLES_PRUEBA` en `backend/.env` suma roles de RRHH a empleados concretos (`306:JEFE_COMPRAS,310:Administrador+ANALISTA_COMPRAS`). Pasa por el mismo mapa. Al arrancar, el log avisa que está activo.

| Rol interno | Puede |
|---|---|
| `SOLICITANTE` (todo usuario autenticado) | Crear, editar, enviar, anular y ver **sus** SC; ver catálogo |
| `GESTOR_SC` | Ver todas las SC; aprobar/rechazar (no las propias) |
| `COMPRADOR` | CRUD proveedores; ver SC; crear, emitir, cancelar y resolver OC |
| `INVENTARIO` | Ver el listado y el detalle de las OC (filtrable por EMITIDA) |
| `ADMIN` | Todo lo anterior (tiene todos los roles) + historial de auditoría + forzar sincronización de recepciones. Las reglas de negocio se le aplican igual: no aprueba ni rechaza sus propias SC (V5) |

El analista de Power BI no usa la aplicación: se conecta a las vistas de solo lectura (RT3).

## 5. Contrato de la API REST

Base: `/api`. JSON. Dos modos (`AUTH_MODE`):
- `jwt` (entrega): **Compras no tiene login propio; se usa el JWT de RRHH** (acordado con RRHH el 10/12).
  - El portal de RRHH (`http://localhost:8081/`) abre el frontend con el token en el fragmento: `http://localhost:<puerto>/#token=<JWT>`. El frontend lo guarda, lo quita de la URL con `history.replaceState`, lo valida con `GET /auth/me` y lo manda en `Authorization: Bearer`.
  - El backend verifica la firma HS256 con el mismo `JWT_SECRET` de RRHH (secreto compartido, entregado por canal privado) y la expiración (8 h, sin renovación). Exige que `sub` y `employeeId` sean el mismo entero positivo y que `source = "db"`.
  - **Los roles del payload se ignoran.** En cada petición se leen de RRHH los roles vigentes, que el empleado esté activo (`rrhh.empleado`) y que su cuenta esté activa (`rrhh.usuario`). Un cambio en RRHH se aplica de inmediato.
  - Sin token, o con el token vencido o inválido: el frontend muestra un enlace al portal de RRHH, que no admite URL de retorno, así que el usuario vuelve a elegir Compras.
  - Exige `FUENTE_EMPLEADOS=rrhh`. Compras solo lee RRHH.
- `dev`: el usuario actual va en el header `X-Empleado-Id: <idEmpleado>`.

En ambos, los roles salen de §4. Sin credencial válida, con un token expirado o con un empleado inexistente o inactivo → 401 `NO_AUTENTICADO`.
Errores: `{ "statusCode": 400, "code": "SC_INCOMPLETA", "message": "texto para el usuario", "details": {...} }`.
Listados paginados: `?page=1&pageSize=20` → `{ "items": [...], "total": 123, "page": 1, "pageSize": 20 }`.
Fechas en ISO 8601. Montos como número (CLP, sin decimales en pantalla).

| Método y ruta | Roles | Descripción |
|---|---|---|
| `GET /auth/config` | público | `{modo: 'dev' \| 'jwt'}`: el frontend decide si muestra el selector (dev) o usa el token del portal de RRHH (jwt) |
| `GET /auth/me` | autenticado | Usuario actual y roles |
| `GET /catalogo/productos?q=&soloActivos=true&page=&pageSize=` | autenticado | Catálogo (lectura de `inv_producto`) → `Paginado<Producto>`; `q` busca en nombre, SKU y colección |
| `GET /empleados?q=` | autenticado (en Sprint 2, público) | Lectura de `rrhh_empleado` para el selector de usuario y los filtros por solicitante → `EmpleadoRef[]` (máx. 50) |
| `GET /proveedores?q=&estado=` | COMPRADOR, GESTOR_SC, ADMIN | Listado |
| `GET /proveedores/:id` | ídem | Detalle + resumen de OC → `ProveedorDetalle` |
| `POST /proveedores` | COMPRADOR, ADMIN | Crear (V1) |
| `PATCH /proveedores/:id` | COMPRADOR, ADMIN | Editar datos |
| `PATCH /proveedores/:id/estado` | COMPRADOR, ADMIN | `{estado: "ACTIVO" \| "INACTIVO"}` |
| `GET /solicitudes?estado=&idSolicitante=&idProducto=&desde=&hasta=&q=` | autenticado (SOLICITANTE ve solo las suyas) | Listado con filtros (HU2.3, HU5.1) |
| `GET /solicitudes/:id` | dueño, GESTOR_SC, COMPRADOR, ADMIN | Cabecera + líneas + historial |
| `GET /solicitudes/duplicados?productos=1,2` | autenticado | SC PENDIENTE/APROBADA-sin-OC que incluyen esos productos (V3) → `DuplicadoSc[]` |
| `POST /solicitudes` | autenticado | Crea en BORRADOR: `{motivo?, lineas: [{idProducto, cantidad}], confirmarDuplicado?}` (V3) → 201 `SolicitudDetalle` |
| `PATCH /solicitudes/:id` | dueño | Edita (solo BORRADOR): `{motivo?, lineas?}`; si viene `lineas`, reemplaza el conjunto completo |
| `POST /solicitudes/:id/enviar` | dueño | BORRADOR → PENDIENTE (V2, V3; body `{confirmarDuplicado?}`) |
| `POST /solicitudes/:id/anular` | dueño, ADMIN | → ANULADA |
| `POST /solicitudes/:id/aprobar` | GESTOR_SC | → APROBADA (V5) |
| `POST /solicitudes/:id/rechazar` | GESTOR_SC | `{motivo}` → RECHAZADA (V4, V5) |
| `GET /solicitudes/lineas-disponibles?idProducto=` | COMPRADOR, ADMIN | Líneas de SC APROBADA sin OC activa (para armar OC) |
| `GET /ordenes?estado=&idProveedor=&desde=&hasta=&q=` | COMPRADOR, GESTOR_SC, INVENTARIO, ADMIN | Listado |
| `GET /ordenes/:id` | ídem | Cabecera + líneas (con folio de SC origen) + historial |
| `POST /ordenes` | COMPRADOR | Crea BORRADOR: `{idProveedor, fechaEntregaEsperada, lineas: [{idScDetalle, cantidad, precioUnitario}]}` |
| `PATCH /ordenes/:id` | COMPRADOR | Edita (solo BORRADOR) |
| `POST /ordenes/:id/emitir` | COMPRADOR | → EMITIDA (V7–V9) |
| `POST /ordenes/:id/cancelar` | COMPRADOR, ADMIN | `{motivo}` → CANCELADA (desde EMITIDA, solo si no tiene recepciones en Logística) |
| `POST /ordenes/:id/resolver` | COMPRADOR | `{resultado: "COMPLETADA" \| "CANCELADA", comentario}` desde CON_PROBLEMAS |
| `GET /ordenes/:id/documento` | COMPRADOR, ADMIN | Datos para el documento imprimible (HU4.2) |
| `GET /integracion/finanzas/ordenes?habilitada=` | servicio Finanzas (`X-Api-Key`) | OC no BORRADOR para cuentas por pagar; `habilitada=true` → solo COMPLETADA → `OrdenFinanzas[]` (snake_case) |
| `GET /integracion/finanzas/ordenes/:id_oc` | servicio Finanzas (`X-Api-Key`) | Una OC → `OrdenFinanzas`; 404 si no existe o está en BORRADOR |
| `GET /integracion/stock-bajo-minimo` | autenticado | Productos bajo su mínimo en alguna bodega (vista de Inventario) → `AlertaStock[]`, primero los quiebres y luego por mayor déficit |
| `POST /integracion/recepciones/sincronizar` | ADMIN (también corre cada `RECEPCIONES_SYNC_MINUTOS`) | Reevalúa las OC EMITIDA / CON_PROBLEMAS con recepciones (§1.1) → `{revisadas, cambios: [{idOc, folio, estadoAnterior, estadoNuevo}], errores: [{idOc, mensaje}]}` |
| `GET /historial/:tipo/:id` | ADMIN | `tipo` = `SC` \| `OC` (HU5.2) |
| `GET /panel/resumen` | autenticado | Contadores: SC pendientes, OC emitidas, OC con problemas, gasto del mes |

### 5.1 Formas de las respuestas

Front (tipos en `frontend/src/types/`) y back (DTOs de respuesta) usan exactamente estos nombres.
Fechas: `Fecha` = `"AAAA-MM-DD"`; `FechaHora` = ISO 8601 con zona (`"2026-10-26T14:30:00-03:00"`). Zona horaria del sistema: `America/Santiago`.
En BD, los `timestamp` de `compras_*` se guardan en **UTC** (la BD está en GMT y se escriben con `now()`); el backend los convierte a hora de Chile. Los filtros `desde`/`hasta` son días en hora de Chile, ambos inclusive.

```ts
type EstadoSc = 'BORRADOR' | 'PENDIENTE' | 'APROBADA' | 'RECHAZADA' | 'ANULADA';
type EstadoOc = 'BORRADOR' | 'EMITIDA' | 'COMPLETADA' | 'CON_PROBLEMAS' | 'CANCELADA';
type Rol = 'SOLICITANTE' | 'GESTOR_SC' | 'COMPRADOR' | 'INVENTARIO' | 'ADMIN';

interface EmpleadoRef { idEmpleado: number; nombre: string }
interface UsuarioActual extends EmpleadoRef { roles: Rol[] }

interface Producto {
  idProducto: number; sku: string; nombre: string; coleccion: string;
  cantPiezas: number; activo: boolean; precioReferencia: number | null;
}

interface Proveedor {
  idProveedor: number; rutNit: string; razonSocial: string; email: string | null;
  telefono: string | null; direccion: string | null; estado: 'ACTIVO' | 'INACTIVO';
}

interface ProveedorDetalle extends Proveedor {   // GET /proveedores/:id
  resumenOc: {
    cantidadPorEstado: Record<EstadoOc, number>;  // todas las claves presentes (0 si no hay)
    montoComprado: number;                        // Σ total de OC EMITIDA/COMPLETADA
    ultimaEmision: FechaHora | null;
  };
}

interface LineaSc { idScDetalle: number; producto: Producto; cantidad: number; folioOc: string | null }  // folioOc: OC no cancelada (incluye BORRADOR)

interface SolicitudResumen {
  idSolicitud: number; folio: string; solicitante: EmpleadoRef; fechaSolicitud: FechaHora;
  motivo: string | null; estado: EstadoSc; cantidadLineas: number;
}
interface SolicitudDetalle extends SolicitudResumen {
  lineas: LineaSc[]; motivoRechazo: string | null; gestor: EmpleadoRef | null;
  fechaResolucion: FechaHora | null; historial: HistorialItem[];
}

interface LineaDisponible {            // GET /solicitudes/lineas-disponibles
  idScDetalle: number; folioSc: string; solicitante: EmpleadoRef; producto: Producto; cantidadSolicitada: number;
}

interface LineaOc {
  idDetalle: number; idScDetalle: number; folioSc: string; producto: Producto;
  cantidad: number; precioUnitario: number; subtotalLinea: number;
}

interface OrdenResumen {
  idOc: number; folio: string; proveedor: Pick<Proveedor, 'idProveedor' | 'rutNit' | 'razonSocial'>;
  comprador: EmpleadoRef; estado: EstadoOc; fechaCreacion: FechaHora; fechaEmision: FechaHora | null;
  fechaEntregaEsperada: Fecha | null; total: number;
}
interface OrdenDetalle extends OrdenResumen {
  lineas: LineaOc[]; subtotal: number; impuesto: number; fechaRecepcionReal: Fecha | null;
  motivoCancelacion: string | null; historial: HistorialItem[];
}

interface HistorialItem {
  idHistorial: number; estadoAnterior: string | null; estadoNuevo: string;
  usuario: EmpleadoRef; fecha: FechaHora; comentario: string | null;
}

interface DuplicadoSc { idSolicitud: number; folio: string; estado: EstadoSc; producto: Producto; cantidad: number }
// 409 SC_POSIBLE_DUPLICADO → details: { duplicados: DuplicadoSc[] }


interface AlertaStock {
  producto: Producto; deficitTotal: number; esQuiebre: boolean; cantidadEnTransito: number; cantidadSugerida: number;
  bodegas: { idBodega: number; nombreBodega: string; cantidadDisponible: number; cantidadMinima: number; deficit: number; esQuiebre: boolean }[];
}

interface OrdenFinanzas {          // contrato con Finanzas: snake_case
  id_oc: number; folio: string; estado: EstadoOc; habilitada_pago: boolean; id_proveedor: number;
  rut_proveedor: string; razon_social: string; subtotal: number; impuesto: number; monto_total: number;
  moneda: 'CLP'; fecha_emision: FechaHora | null; fecha_recepcion_real: Fecha | null;
}

interface PanelResumen { scPendientes: number; ocEmitidas: number; ocConProblemas: number; gastoMesActual: number }

interface Paginado<T> { items: T[]; total: number; page: number; pageSize: number }
```

`GET /ordenes/:id/documento` devuelve `OrdenDetalle` + `proveedor` completo (`Proveedor`). Los listados devuelven `Paginado<...Resumen>`; los detalles, el objeto `...Detalle`. Las acciones (`enviar`, `aprobar`, `emitir`, etc.) devuelven el `...Detalle` actualizado.

## 6. KPIs (Power BI, vía vistas de solo lectura)

| KPI | Cálculo | Fuente |
|---|---|---|
| Cumplimiento de plazos | % OC COMPLETADA con `fecha_recepcion_real ≤ fecha_entrega_esperada` | `compras_oc` |
| Gasto por proveedor | Σ `total` de OC EMITIDA/COMPLETADA por proveedor y mes | `compras_oc` + `compras_proveedor` |
| Tiempo de ciclo SC → OC | Días entre envío de la SC (historial → PENDIENTE) y emisión de la OC que la incluye; también tiempo de aprobación | `compras_historial_estado`, `compras_detalle` |
| Tasa de rechazo / problemas | % SC RECHAZADA sobre SC resueltas; % OC que pasaron por CON_PROBLEMAS | `compras_sc`, `compras_historial_estado` |

Vista táctica: cumplimiento y problemas por proveedor, SC pendientes por antigüedad. Vista estratégica: gasto mensual, tendencia de tiempos de ciclo.

Vistas creadas el 09/12 con `database/analitica/01_vistas_kpi.sql`: `compras.v_kpi_oc`, `v_kpi_oc_detalle`, `v_kpi_gasto_proveedor_mes`, `v_kpi_cumplimiento_plazos`, `v_kpi_ciclo_sc_oc`, `v_kpi_tasas_mes` y `v_kpi_sc_pendientes`.
- Power BI usa el usuario del equipo, decidido el 09/12: no se crea un usuario de solo lectura. Solo lee las vistas `v_kpi_*`.
- Guía para armar el tablero: `docs/powerbi/GUIA_POWERBI.md`.

## 7. Datos

- ≥ 10 registros por tabla (Sprint 2).
- ≥ 100 registros en tabla crítica: **`compras_oc` + `compras_detalle`** con OC históricas generadas por script (fechas en los últimos 12 meses, estados variados), lo que además alimenta los KPIs (Sprint 4).
  - Hecho el 09/12 con `database/seeds/02_seed_historico.sql`: 110 OC entre diciembre de 2025 y noviembre de 2026. Con eso hay 124 OC y 293 líneas en total.
  - Ninguna OC histórica queda EMITIDA, CON_PROBLEMAS ni BORRADOR, para no aparecer en Logística ni en las líneas disponibles. Las COMPLETADA sí aparecen como habilitadas para pago en Finanzas.
- Scripts DDL en `database/schema/`, DML en `database/seeds/`, vistas en `database/analitica/`.
- Todo el equipo trabaja directo sobre la BD compartida del profesor: los scripts de esquema y seeds los ejecuta **una sola persona, avisando al equipo**; ningún script borra datos existentes (seeds idempotentes con `ON CONFLICT DO NOTHING`).

## 8. Plan por sprint

| Sprint | Entrega | Alcance |
|---|---|---|
| 2 | 28/10 | Proveedores (form + listado), SC (crear/editar/enviar/listar/detalle), catálogo en lectura, seeds ≥ 10, validaciones V1–V3. Usuario actual por selector de empleado (sin login) |
| 3 | 18/11 | Login con RRHH + roles (V11), aprobación/rechazo (V4–V6), OC completa (V7–V10), historial, integración con recepciones de Logística |
| 4 | 09/12 | OC imprimible, panel, ≥ 100 OC, vistas analíticas + usuario de solo lectura, Power BI, pruebas de integración documentadas |

## 9. Cambios pendientes en el informe (anteproyecto → Sprint 2/3)

1. MER: agregar `compras_sc_detalle` y `compras_historial_estado`; mover la referencia a SC desde `compras_oc` a `compras_detalle.id_sc_detalle`; agregar `folio`, `fecha_recepcion_real`, `motivo_rechazo`, `motivo_cancelacion`; actualizar los estados.
2. BPMN: "En tránsito" va **después de emitir/enviar** la OC, no después de la recepción; "Rechazado" pasa a "Cancelada"; Logística registra la recepción (`log_recepcion`), Compras actualiza el estado de la OC y Logística confirma el ingreso a Inventario.
3. HU1.1 y HU1.2: reescribir como consulta del catálogo de Inventario (Compras no lo administra).
4. HU6.3: reasignar a Logística/Inventario; para Compras queda "la OC actualiza su estado al registrarse la recepción".
5. Corregir la nota "R02" (no existe ese ID; probablemente es RF2).
6. Agregar las secciones que exige el curso: KPIs, diagrama de arquitectura por capas (React → NestJS → PostgreSQL → Power BI), diagrama modular por perfil de usuario y capturas del tablero Notion.
