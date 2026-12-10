# Pruebas de integración: módulo Compras

**Última ejecución:** 09/12/2026, contra la BD compartida (Neon) con el backend en `AUTH_MODE=jwt`. **Resultado: 14 de 14 casos OK.**

Este documento registra cómo se probó cada integración de Compras con los demás módulos: qué se probó, cómo repetirlo, qué se esperaba y qué resultó. También deja listas las pruebas extremo a extremo que se hacen en el ensayo conjunto con los otros grupos (§5).

---

## 1. Alcance y método

Compras se integra de dos formas, y las dos se pueden probar desde nuestro lado sin levantar las aplicaciones de los otros módulos:

| Módulo | Dirección | Mecanismo | Qué probamos nosotros |
|---|---|---|---|
| **RRHH** | RRHH → Compras | JWT del portal de RRHH (HS256, secreto compartido) y lectura de `rrhh.empleado`, `rrhh.empleado_rol`, `rrhh.rol` y `rrhh.usuario` | Aceptación del token de RRHH, roles vigentes leídos de la BD y rechazo de tokens inválidos |
| **Inventario** | Inventario → Compras | Lectura de `inventario.inv_producto`, `inventario.v_kpi_stock_bajo_bodega` e `inventario.inv_recepciones_compra` | Catálogo, alerta de stock bajo mínimo y bloqueo de cancelación |
| **Logística** | Compras ↔ Logística | Logística lee nuestras vistas `compras.v_oc_recepcion*`; Compras lee `logistica.log_recepcion*` | Contenido de las vistas, sincronización a pedido y permisos |
| **Finanzas** | Compras → Finanzas | REST: Finanzas llama a `GET /api/integracion/finanzas/ordenes` con `X-Api-Key` | Autenticación por clave, contenido y reglas del contrato |

Las pruebas se hacen en tres niveles:
1. **Pruebas unitarias** (Jest, 221 casos): las reglas de cada integración, sin BD. Ver §4.
2. **Prueba de humo automatizada** (`backend/scripts/smoke-integracion.mjs`): llama a la API real contra la BD compartida. **No modifica datos.** Solo lee y comprueba rechazos; la única llamada que puede escribir es la sincronización con Logística, que hace lo mismo que el timer de cada 5 minutos. Ver §2 y §3.
3. **Pruebas extremo a extremo con los otros módulos**, en el ensayo conjunto (§5).

Los contratos de cada integración están en `docs/decisiones.md` §1 y §5 y en `docs/integracion-logistica.md`.

---

## 2. Cómo ejecutar la prueba de humo

Requisitos:
- El backend levantado con `AUTH_MODE=jwt`, `FUENTE_EMPLEADOS=rrhh` y `API_KEY_FINANZAS` configurada.
- El `JWT_SECRET` del backend igual al del portal de RRHH.
- El token de un usuario con rol de comprador. Se obtiene iniciando sesión en el portal de RRHH y entrando a Compras: es lo que aparece en la URL como `#token=...` antes de que el frontend lo borre. También queda en `localStorage`, clave `compras.token`.

Desde `backend/`:

```bash
SMOKE_URL=http://localhost:3000/api \
SMOKE_TOKEN=<token del portal de RRHH de un ANALISTA o JEFE de Compras> \
SMOKE_API_KEY=<API_KEY_FINANZAS del .env> \
SMOKE_ADMIN_TOKEN=<token de un ADMIN> \
SMOKE_OC_RECIBIDA=14 \
npm run smoke:integracion
```

- `SMOKE_ADMIN_TOKEN` y `SMOKE_OC_RECIBIDA` son opcionales: sin ellas, esos casos aparecen como OMITIDO.
- `SMOKE_OC_RECIBIDA` debe ser una OC `EMITIDA` con alguna recepción de Logística o de Inventario. La prueba intenta cancelarla y espera el rechazo, así que no cambia nada.
- Los tokens y la clave se pasan por la terminal. **No se escriben en ningún archivo.**
- El script sale con código 1 si algún caso falla.

---

## 3. Casos y resultados (10/12/2026)

Condiciones de la ejecución:
- Backend local en `AUTH_MODE=jwt`, `FUENTE_EMPLEADOS=rrhh` y sincronización automática apagada, para controlar cuándo se sincroniza.
- Usuario comprador: Adrián Elgueta (id 31, `ANALISTA_COMPRAS`).
- Usuario ADMIN: Tomás Navarro (id 10, rol Administrador en RRHH), sin roles inyectados.
- Tokens: el 10/12 se acordó con RRHH usar su JWT, y Compras dejó de tener login propio. Como el portal de RRHH no estaba levantado, los tokens se firmaron localmente con el secreto de demostración de RRHH y **exactamente el formato que especificó RRHH**: HS256; `sub` = `employeeId`; `username`, `role` y `roles`; `source: "db"`; `exp` de 8 h. La prueba con el portal real queda en E2E-0 (§5).
- Historial: la primera versión (09/12, con login propio) también dio 14 de 14.

### RRHH

| ID | Caso | Esperado | Resultado |
|---|---|---|---|
| RRHH-1 | `GET /auth/config` | `{modo: "jwt"}` | ✅ `modo = jwt` |
| RRHH-2 | `GET /auth/me` con el token de RRHH | 200 con los roles **vigentes en RRHH** traducidos con `ROLES_DESDE_RRHH`, no los del payload | ✅ Adrián Elgueta (31): `SOLICITANTE, COMPRADOR` (`ANALISTA_COMPRAS` → COMPRADOR), aunque el payload traía otro rol |
| RRHH-3 | Token con la firma alterada | 401 | ✅ 401 "Sesión inválida. Vuelve a iniciar sesión en el portal de RRHH" |
| RRHH-4 | Sin token; solo con `X-Empleado-Id`; `POST /auth/login` | 401; 401; 404 (no hay login propio) | ✅ 401 / 401 / 404 |

Comprobaciones adicionales:
- Un token con `source: "mock"` y otro con `sub` distinto de `employeeId` → 401.
- Con login propio (09/12) se probó a los cinco integrantes, ids 31–34 y 36. El cálculo de roles no cambió con el token de RRHH. Cada uno recibe los roles de su cargo en RRHH:
- JEFE_COMPRAS → GESTOR_SC + COMPRADOR
- ANALISTA_COMPRAS → COMPRADOR
- ASISTENTE_COMPRAS → solo SOLICITANTE

### Inventario

| ID | Caso | Esperado | Resultado |
|---|---|---|---|
| INV-1 | `GET /catalogo/productos` | Productos leídos de `inventario.inv_producto` | ✅ 129 productos |
| INV-2 | `GET /integracion/stock-bajo-minimo` | Una fila por producto bajo mínimo, con sus bodegas y `cantidadSugerida ≥ 0` | ✅ 55 productos bajo mínimo, 4 en quiebre (la vista tenía 55 filas) |
| INV-3 | Cancelar la OC 14, que está EMITIDA y tiene un ingreso en `inventario.inv_recepciones_compra` | 409 `TRANSICION_INVALIDA`; la OC sigue EMITIDA | ✅ 409: "Inventario ya registró 1 ingreso(s) de stock contra esta orden y no se puede cancelar…" |

Comprobación en la BD: las FK de `compras_sc_detalle` y `compras_detalle` hacia `inventario.inv_producto` existen y están **validadas** (`convalidated = true`).

### Logística

| ID | Caso | Esperado | Resultado |
|---|---|---|---|
| LOG-1 | `compras.v_oc_recepcion` | Solo OC EMITIDA o CON_PROBLEMAS, con folio, proveedor y fechas | ✅ 6 OC (3, 4, 6, 8, 11 y 14). Ninguna de las 110 OC históricas aparece |
| LOG-2 | `compras.v_oc_recepcion_detalle` | Una fila por producto; sin recepciones, `pendiente = esperada` | ✅ 12 filas, todas con `recibida = 0` y `pendiente = esperada` |
| LOG-3 | `POST /integracion/recepciones/sincronizar` como ADMIN (Tomás Navarro) | 200 con el resumen `{revisadas, cambios, errores}` | ✅ `{"revisadas":0,"cambios":[],"errores":[]}` (no había actas, ver nota) |
| LOG-4 | Cancelar una OC con recepciones | 409 | ✅ Cubierto por INV-3: la misma regla revisa `log_recepcion` e `inv_recepciones_compra` |
| LOG-5 | Sincronizar con un usuario sin ADMIN | 403 `SIN_PERMISO` | ✅ 403 |

Consultas usadas para LOG-1 y LOG-2:
```sql
SELECT id_oc, folio, estado, fecha_ultima_recepcion FROM compras.v_oc_recepcion ORDER BY id_oc;
SELECT * FROM compras.v_oc_recepcion_detalle ORDER BY id_oc, id_producto;
```

Comprobación en la BD: las FK de `logistica.log_recepcion` hacia `compras.compras_oc`, `compras.compras_proveedor` y `rrhh.empleado` existen, como `NOT VALID`.

**Nota:** al 09/12, `logistica.log_recepcion` está **vacía**: Logística borró sus actas de prueba. Por eso la sincronización revisó 0 OC. La lógica de evaluación de recepciones tiene pruebas unitarias (§4), pero el cambio de estado con un acta real queda para el ensayo conjunto (§5, E2E-1 y E2E-2). La OC 14 tiene un ingreso en Inventario y no tiene acta; Logística debe registrarla con la misma guía (`GP-PRUEBA-OC14-01`).

### Finanzas

| ID | Caso | Esperado | Resultado |
|---|---|---|---|
| FIN-1 | Llamar sin `X-Api-Key`, con una clave incorrecta y con el token de un usuario | 401 en los tres | ✅ 401 / 401 / 401 |
| FIN-2 | `GET /integracion/finanzas/ordenes` | Sin BORRADOR; `habilitada_pago = true` solo si la OC está COMPLETADA; moneda CLP | ✅ 122 OC, 103 habilitadas |
| FIN-3 | `?habilitada=true` | Solo OC COMPLETADA | ✅ 103 OC, todas COMPLETADA |
| FIN-4 | `GET /integracion/finanzas/ordenes/:id_oc` | Los 13 campos acordados; `subtotal + impuesto = monto_total` | ✅ OC-2026-00001: COMPLETADA, CLP 1.132.880 |
| FIN-5 | Pedir una OC en BORRADOR, y una inexistente | 404 en ambos | ✅ OC 12 (BORRADOR) 404; inexistente 404 |

---

## 4. Pruebas unitarias que respaldan las integraciones

Se ejecutan con `npm test` en `backend/`. Al 10/12 son 221 casos, todos OK.

| Integración | Archivo | Qué cubre |
|---|---|---|
| RRHH | `auth/auth.guard.spec.ts` | Token de RRHH: válido (roles del payload ignorados), `sub` como texto, `source` distinto de `db`, `employeeId` distinto, sin `exp`, otro secreto, expirado, mal formado, empleado desactivado y cuenta bloqueada. Modo dev. `@SoloServicio` con API key |
| RRHH | `auth/roles.spec.ts`, `auth/empleados.repository.spec.ts` | Traducción de los roles de RRHH a roles internos y fuente de empleados |
| Logística | `integracion/logistica/recepcion.reglas.spec.ts` | Evaluación acumulada de las entregas: conforme, faltantes, excesos, dañadas, no pedidos y entregas parciales |
| Logística e Inventario | `ordenes/oc.maquina.spec.ts`, `ordenes/oc.reglas.spec.ts` | Transiciones de la OC (EMITIDA → COMPLETADA / CON_PROBLEMAS) y V9 (productos activos al emitir) |
| Configuración | `common/config.spec.ts` | Validación de `API_KEY_FINANZAS`, `JWT_SECRET` y `RRHH_ROLES_PRUEBA` |

---

## 5. Pruebas extremo a extremo para el ensayo conjunto

Para estas pruebas se necesita que los otros módulos estén levantados. Se hacen en el ensayo antes de la entrega. Por cada caso, guardar la captura de ambas pantallas y anotar el resultado.

| ID | Pasos | Esperado | Resultado |
|---|---|---|---|
| E2E-0 | Iniciar sesión en el portal de RRHH (`http://localhost:8081/`) y elegir Compras | Compras abre con el usuario y sus roles, sin pedir login; el `#token=` desaparece de la URL. Con el token vencido o borrado, aparece el enlace "Ir al portal de RRHH" | ☐ |
| E2E-1 | Compras emite una OC con 2 productos (p. ej. 3 de A y 4 de B). Logística registra una entrega parcial con daño (2 de A, 4 de B, 1 de B dañada). Un ADMIN sincroniza o se esperan 5 minutos | La OC pasa a **CON_PROBLEMAS**; el historial dice "faltan 1 × A, 1 × B; dañadas 1 × B"; la vista muestra pendiente 1 y 1 | ☐ |
| E2E-2 | Logística registra el complemento (1 de A, 1 de B); su pantalla debe proponer 1 y 1. Se sincroniza | La OC pasa a **COMPLETADA**; `fecha_recepcion_real` es hoy; la OC desaparece de las vistas | ☐ |
| E2E-3 | Inventario muestra el ingreso de las unidades aptas de E2E-1 y E2E-2 | El stock aumenta solo en las unidades aptas | ☐ |
| E2E-4 | Finanzas consulta la OC de E2E-2 desde su sistema | Aparece con `habilitada_pago = true` y crea su cuenta por pagar | ☐ |
| E2E-5 | Con una recepción ya registrada, Compras intenta cancelar la OC | 409; la OC no cambia | ☐ |
| E2E-6 | En el panel de Compras, revisar la alerta de stock bajo mínimo | Coincide con lo que muestra Inventario en su pantalla de stock | ☐ |
| E2E-7 | RRHH desactiva a un integrante (o le quita su rol) mientras tiene la sesión abierta | La siguiente acción en Compras responde 401 (o 403 si solo se quitó el rol) | ☐ (opcional) |

---

## 6. Observaciones

1. **ADMIN real:** resuelto el 09/12. RRHH creó el usuario de Tomás Navarro (id 10), que inicia sesión con el rol ADMIN.
2. **Actas de Logística:** `logistica.log_recepcion` está vacía. Sin actas no hay evidencia real del paso EMITIDA → COMPLETADA o CON_PROBLEMAS. Se cubre en el ensayo con E2E-1 y E2E-2.
3. **Historial del seed de Sprint 2:** las recepciones de las OC 1, 2, 3 y 7 aparecen registradas por Abraham Sepúlveda (34). En el seed original las había registrado el empleado de prueba 304 (Logística), que se remapeó a 34 junto con el resto. Es un dato de prueba sin efecto en los KPIs. No se corrige a mano, porque la regla es no editar filas de `compras_*` fuera de scripts.
4. **`GET /empleados` es público:** responde sin iniciar sesión, también en modo jwt. Se necesitaba así para el selector del modo dev. Expone nombres e ids de los empleados de RRHH, y el contrato (`decisiones.md` §5) dice "autenticado". Corregirlo es pedir sesión cuando `AUTH_MODE=jwt`.
