# Auditoría de la integración Compras ↔ Logística (recepción de OC)

**Fecha:** 08/12/2026 · **MVP:** 10/12/2026

**Qué se revisó**

| Fuente | Versión |
|---|---|
| Logística (`ElMatsiii/ERP-Logistica`) | `master` @ `9dd4db7` (07/12/2026, "usar maestros reales de RRHH y Compras") |
| Compras, flujo SC→OC | `feat/flujo-sc-oc` @ `b673060` |
| Compras, plan de vistas | `feat/vistas-logistica` @ `877490c` (`04_vistas_logistica.sql`, `docs/integracion-logistica.md`) |
| Contrato acordado | Documento "Compras <-> Logística: Recepción de mercadería de proveedores" y `docs/decisiones.md` §1.1 |
| BD compartida | Consultas de solo lectura (`default_transaction_read_only=on`) el 08/12/2026 |

**Cómo se hizo:** se leyó el código. En el repo de Logística no se modificó nada y sus tests no se ejecutaron. Cada hallazgo cita el archivo y la línea, o la consulta a la BD que lo prueba.

---

## 1. Resumen

Logística avanzó más de lo que supone nuestro plan. **Ya no usa tablas de prueba para las OC:** lee directo `compras.compras_oc`, `compras_detalle` y `compras_proveedor` con SQL. Tampoco escribe en el schema `compras`. Las reglas básicas ya coinciden con las nuestras: solo se reciben OC `EMITIDA` o `CON_PROBLEMAS`, las líneas se agrupan por producto y el proveedor sale de la OC.

Los problemas de fondo son tres:

1. **Entregas parciales.** Logística valida cada entrega por separado contra el total de la OC. Compras suma todas las entregas. Si la segunda entrega trae el resto, Logística le propone recibir de nuevo el total, y la OC terminaría marcada como "llegó de más" (I-1).
2. **Daños.** Con nuestra regla actual, una OC que tuvo una unidad dañada nunca llega sola a `COMPLETADA`, aunque el proveedor reponga la unidad (I-2).
3. **La BD compartida no tiene lo que dice el repo de Logística.** Su DDL 004 no está aplicado y no existe ninguna recepción contra una OC real nuestra (I-3, I-4).

Nuestra rama de vistas quedó **obsoleta en su forma actual**: da instrucciones de Prisma que Logística ya no usa y propone un endpoint que contradice el contrato (I-5).

---

## 2. Cómo funciona hoy la recepción en Logística

`POST /api/logistica/recepciones` (`server/src/services/logistica.service.ts:785`), en este orden:

1. Valida que vengan el receptor, la guía del proveedor (≤ 50 caracteres, se guarda en mayúsculas) y al menos una línea.
2. Lee la OC desde `compras.compras_oc` (`logistica.repository.ts:112`, `SQL_OC_COMPRAS`). Si no existe responde 404. Si no está en `EMITIDA` o `CON_PROBLEMAS` responde 409 (`:818`).
3. Rechaza los productos que no están en la OC (`:828`).
4. Valida que el receptor esté activo en `rrhh.empleado`.
5. Valida cada línea **por separado**: `dañada ≤ recibida ≤ esperada` (`domain/cubicacion.ts:316-346`). Calcula el estado del acta (`CONFORME`, `CON_OBSERVACIONES` o `PARCIAL`).
6. Rechaza la recepción si esa guía ya se registró para la OC (único `(id_oc, nro_guia_proveedor)`).
7. Llama a Inventario (`POST /movimientos/recepcion`) con las unidades aptas (recibidas − dañadas) por producto y bodega. Si Inventario falla, no se guarda nada.
8. Guarda `log_recepcion` + `log_recepcion_detalle` en una transacción. **No toca la OC** (`logistica.repository.ts:889`).

---

## 3. Lo que ya es compatible (no hay que tocarlo)

| Punto | Evidencia |
|---|---|
| Solo se reciben OC `EMITIDA` o `CON_PROBLEMAS` (Inventario aplica la misma regla) | `logistica.repository.ts:92` |
| Logística nunca escribe en `compras`; el `UPDATE` a la OC que pedía quitar nuestra rama **ya no existe** | `logistica.repository.ts:106-108, 889` |
| Si la OC repite un producto, las cantidades se suman (igual que nuestra vista) | `logistica.repository.ts:131-136` |
| El `id_proveedor` de la recepción se toma de la OC | `logistica.service.ts:813` |
| Varias recepciones por OC, cada guía una sola vez | `prisma/schema.prisma:302` |
| `observacion` en la cabecera; `cantidad_recibida`, `cantidad_danada` y `motivo_dano` en el detalle | BD: columnas de `log_recepcion*` |
| `fecha_recepcion_real` la calcula Compras; Logística no la escribe | No hay escritura en `compras` |

---

## 4. Incompatibilidades

Prioridad: **Alta** = la integración no funciona o da estados incorrectos. **Media** = funciona, pero con errores en casos concretos o en la documentación. **Baja** = algo cosmético o un riesgo operativo.

### I-1 · Alta · Las entregas parciales se validan por separado, no en conjunto · *Ambos*

**Evidencia**
- La `cantidad_esperada` que se valida **la manda el cliente**, y el cliente siempre manda el total de la línea de la OC (`RecepcionMuelle.tsx:247`). El servidor no la contrasta con la OC.
- Por defecto el cliente propone recibir el total (`RecepcionMuelle.tsx:140`), también en una OC `CON_PROBLEMAS` que ya recibió una parte.
- La regla `recibida ≤ esperada` se aplica **a cada entrega**. Nadie suma las recepciones anteriores (`cubicacion.ts:342`).
- No se rechazan dos líneas con el mismo producto en un mismo envío: solo se valida que el producto pertenezca a la OC (`logistica.service.ts:828`). Así se puede pasar la cantidad pedida.

**Ejemplo:** la OC pide 10 unidades. Llegan 6: el acta queda `PARCIAL` y Compras pasa la OC a `CON_PROBLEMAS`. Llegan las 4 restantes, pero la pantalla propone 10 y deja registrar hasta 10. Si el operador acepta, Compras suma 16 > 10 y la OC queda `CON_PROBLEMAS` para siempre. Además, Inventario ya ingresó 16 unidades.

**Propuesta:** definir en el contrato la **cantidad pendiente** por producto (pedida − lo ya recibido en recepciones anteriores; ver I-2 sobre qué cuenta como "recibido"). Logística la calcula en el servidor con sus propias tablas y la usa como tope. El cliente muestra lo pendiente en vez del total. Además, Logística rechaza los productos repetidos en una misma recepción.

### I-2 · Alta · Con nuestra regla, una OC con daños no se puede completar sola · *Compras*

**Evidencia:** según `decisiones.md` §1.1 (línea 46), la OC es conforme solo si en el acumulado **recibida = pedida y dañada = 0**.

**Problema:** basta una unidad dañada para que la OC no llegue nunca a `COMPLETADA` por recepción. Si el proveedor repone esa unidad, la suma de recibidas supera lo pedido, que también cuenta como problema. La única salida es `resolver` a mano. Logística, en cambio, ingresa a Inventario solo las unidades **aptas** (recibidas − dañadas).

**Propuesta:** calcular la conformidad con las unidades aptas. Para cada producto, la suma de aptas debe ser igual a lo pedido, y no debe haber productos que no estén en la OC. Las unidades dañadas quedan anotadas en el historial, pero no impiden completar la OC si el proveedor las repuso. Así calculamos lo mismo que entra a Inventario, y la "cantidad pendiente" de I-1 queda como `pedida − Σ aptas`.

### I-3 · Alta · El DDL 004 de Logística no está aplicado en la BD compartida · *Logística*

**Evidencia (BD, 08/12):** `log_recepcion` solo tiene la FK `log_recepcion_id_empleado_receptor_fkey`, y esa FK apunta a `logistica.test_log_rrhh_empleado`. No existen `log_recepcion_id_oc_fkey` ni `log_recepcion_id_proveedor_fkey`. Las tres están definidas en `db/ddl/004_maestros_rrhh_compras.sql:84-98`.

**Impacto:** la BD no garantiza que una recepción apunte a una OC real. Además, el receptor está validado contra la tabla de prueba, aunque su código ya valida contra `rrhh.empleado`.

**Propuesta:** que Logística ejecute `npm run db:ddl` sobre la BD compartida, avisando antes. Las FK son `NOT VALID`, así que las filas antiguas (OC 8001–8010) no bloquean el script.

### I-4 · Alta · No hay ninguna recepción contra una OC real · *Ambos (coordinación)*

**Evidencia (BD, 08/12):** las 12 filas de `log_recepcion` apuntan a `id_oc` 8001–8010, y ninguna existe en `compras_oc` (nuestras OC van del 1 al 14). Las filas 1, 11 y 12 son recepciones repetidas de la OC 8001. Ninguna tiene `nro_guia_proveedor`.

**Impacto:** no hay datos para probar la sincronización ni para mostrarla en el MVP.

**Decidido (08/12):** al terminar la integración se limpian los datos de prueba y se carga un seed para la demo. Propuesta original: después de I-1 y del DDL 004, Logística registra desde su pantalla recepciones de prueba contra OC reales: una conforme, una parcial y su complemento, y una con daño. Hoy están en `EMITIDA` las OC 4, 6, 8, 11 y 14, y en `CON_PROBLEMAS` la 3. Compras sincroniza y verifica. Nuestro sincronizador ignora las recepciones de OC que no existen en Compras (8001–8010).

### I-5 · Media · Nuestra rama de vistas no sirve en su forma actual · *Compras (y Logística, según la decisión)*

**Evidencia:**
- Logística ya no modela las OC en Prisma (`schema.prisma:378-380`). Lee nuestras **tablas** con SQL (`logistica.repository.ts:112-137`). Las instrucciones `@@map` / `@@schema` de `docs/integracion-logistica.md` ya no aplican.
- Lo que les falta a nuestras vistas para lo que usa su SQL: `fecha_emision` y `fecha_entrega_esperada` (nuestra vista solo tiene `fecha`). El contrato pide además `folio` y `rut_nit`.
- El paso 1 del doc ("quitar `tx.comprasOc.update`") ya lo hicieron.
- La sección "Pendiente" del doc propone un endpoint con API key. Eso **contradice el contrato**, que dice que Logística no llama a Compras.
- Según la sesión del 07/12, el usuario `neondb_owner` no tiene permiso para crear objetos en el schema `compras`. El script tiene que ejecutarlo quien ejecutó los scripts 01–03.

**Impacto:** si Logística lee nuestras tablas directamente, cualquier cambio de columna en `compras_oc` o `compras_detalle` rompe su módulo sin aviso.

**Propuesta (recomendada):** mantener las vistas como contrato estable, corregir sus columnas para que coincidan con lo que Logística consume hoy (`id_oc, folio, id_proveedor, proveedor, rut_nit, estado, fecha_emision, fecha_entrega_esperada` y el detalle por producto) y que Logística cambie el `FROM` de `SQL_OC_COMPRAS` a las vistas. Para ellos el cambio es pequeño. **Alternativa:** borrar las vistas y aceptar que Logística lea nuestras tablas; entonces esas columnas pasan a ser contrato y no se pueden renombrar.

### I-6 · Media · Estados de `log_recepcion` y anulación · *Logística*

**Evidencia:**
- Su documento de requerimientos (`DOCUMENTO_REQUERIMIENTOS_MODULO_LOGISTICA.md:155`) lista `COMPLETA / PARCIAL_CON_FALTANTE / RECHAZADA_POR_DANO`. El código y la BD usan `CONFORME / CON_OBSERVACIONES / PARCIAL` (`cubicacion.ts:366`; en la BD hay 9 `CONFORME`, 2 `CON_OBSERVACIONES` y 1 `PARCIAL`).
- **No existe ninguna forma de anular un acta:** ni endpoint ni estado de anulación. Las actas no se modifican después de creadas.
- El estado describe **esa entrega**, no la OC.

**Propuesta:** Logística corrige su documento para que coincida con el código. Queda acordado que las actas no se anulan. Si algún día se agrega la anulación, el nuevo valor de `estado` se avisa a Compras y se agrega a `RECEPCION_ESTADOS_IGNORADOS`. Compras no usa `estado` para decidir (ya está en el contrato).

### I-7 · Media · `fecha_recepcion` se guarda en UTC, no en hora de Chile · *Compras*

**Evidencia:** `log_recepcion.fecha_recepcion` es `timestamp without time zone` con `DEFAULT CURRENT_TIMESTAMP`, y la BD está en `GMT` (`SHOW timezone`). Prisma también escribe en UTC. En cambio, `decisiones.md:48` dice "sin zona; se interpreta en `America/Santiago`".

**Impacto:** una recepción hecha entre las 21:00 y las 24:00 en Chile quedaría con `fecha_recepcion_real` del **día siguiente**. Eso afecta el KPI de cumplimiento de plazos.

**Propuesta:** interpretar `fecha_recepcion` como UTC y convertirla a `America/Santiago` antes de quedarse con la fecha. Es el mismo criterio que ya usamos para nuestros `timestamp`. Hay que corregir `decisiones.md`.

### I-8 · Media · Se puede cancelar una OC EMITIDA que ya recibió mercadería · *Compras*

**Evidencia:** `cancelar` se permite desde `BORRADOR` y `EMITIDA` (`backend/src/ordenes/oc.maquina.ts:22`). Entre dos ejecuciones del sincronizador (cada 5 minutos) una OC puede tener recepciones y seguir en `EMITIDA`.

**Impacto:** la OC queda `CANCELADA`, pero Inventario ya ingresó el stock. Logística e Inventario rechazan las entregas siguientes con 409.

**Propuesta:** al cancelar, revisar `log_recepcion`. Si la OC tiene recepciones, rechazar con `TRANSICION_INVALIDA` y un mensaje que pida esperar la sincronización y usar `resolver`. La otra opción es sincronizar esa OC antes de cancelar.

### I-9 · Baja · Logística muestra `OC-14` y no el folio `OC-2026-00014` · *Logística*

**Evidencia:** `RecepcionMuelle.tsx:438` y `:889` arman `OC-{id_oc}`. `SQL_OC_COMPRAS` no lee `folio`.

**Impacto:** el operador de muelle y el comprador hablan de la misma OC con nombres distintos. La guía del proveedor trae el folio.

**Propuesta:** leer y mostrar `folio`, que viene en la vista de I-5.

### I-10 · Baja · Estados de OC que no existen · *Logística*

**Evidencia:** el cliente compara con `'RECIBIDA'` y `'PARCIAL'` (`RecepcionMuelle.tsx:97, 464`). Su documento dice `'EMITIDA' / 'APROBADA'` (`DOCUMENTO_REQUERIMIENTOS…:144`). El mismo documento lista `fecha_recepcion_real` como input de Logística y "REST API" como mecanismo (`:156, :309`).

**Propuesta:** usar solo `EMITIDA` y `CON_PROBLEMAS`, y actualizar el documento: Compras calcula `fecha_recepcion_real` y la comunicación es solo por lectura de la BD.

### I-11 · Riesgo · El seed de Logística borra todas las recepciones · *Logística*

**Evidencia:** `prisma/seed.ts:16-17` ejecuta `log_recepcion_detalle.deleteMany({})` y `log_recepcion.deleteMany({})`, y `db:setup` corre el seed.

**Impacto:** si alguien lo corre contra la BD compartida después de la demo, se borra el respaldo de los cambios de estado de nuestras OC. Las OC quedan `COMPLETADA` sin ninguna recepción que lo justifique.

**Propuesta:** que el seed no borre `log_recepcion*` en la BD compartida, o que no se ejecute nunca contra ella.

### I-12 · Riesgo · Recepciones "en memoria" si se cae la conexión · *Logística*

**Evidencia:** si hay un error de conexión, `registrarRecepcionTransaccional` guarda el acta en memoria y responde con éxito (`logistica.repository.ts:929-951`).

**Impacto:** el operador ve "recepción registrada", pero Compras nunca la ve y se pierde al reiniciar el servidor.

**Propuesta:** desactivar el fallback cuando se trabaja contra la BD compartida, al menos en la demo.

### I-13 · Fuera de la recepción, pero detectado · Empleados de RRHH · *Compras*

**Evidencia (BD, 08/12):** `rrhh.empleado` ya existe (23 empleados, ids 1–24). Logística e Inventario lo usan. Compras sigue usando `logistica.test_log_rrhh_empleado` (`RRHH_EMPLEADO_TABLE`), y todas nuestras SC, OC e historial apuntan a los ids 301–310, que **no existen** en `rrhh.empleado`.

**Impacto:** no bloquea la recepción. Pero Logística ya declaró que dejará de usar las tablas `test_log_*` (`schema.prisma:380`), y nuestros comprador y gestor no son empleados reales del ERP.

**Propuesta:** decidir si se migra antes o después del MVP. Implica cambiar la variable, los nombres de columnas (`nombre`/`apellido`) y remapear los ids del seed.

---

## 5. Comparación con nuestro plan

| Plan actual (rama `feat/vistas-logistica` y plan del 07/12) | Situación real | Qué hacer |
|---|---|---|
| Vistas con las mismas columnas que `test_log_compras_oc*` para cambiar solo `@@map` | Logística ya no usa Prisma para las OC; lee nuestras tablas | Rehacer las vistas con las columnas de su SQL (I-5) |
| Pedir a Logística que quite el `UPDATE` a la OC | Ya lo quitaron | Borrar ese punto |
| Endpoint de Compras para que Logística informe la recepción | Contradice el contrato | Borrar ese punto; Compras sincroniza leyendo `log_recepcion` |
| Equivalencia de estados `CONFORME → COMPLETADA`, etc. | Compras no usa `estado`; decide por cantidades | Borrar; la regla es por cantidades (I-2) |
| Conformidad: recibida = pedida y dañada = 0 | Con reposiciones nunca se cumple | Cambiar a unidades aptas (I-2) |
| `fecha_recepcion` en hora de Chile | Está en UTC | Corregir (I-7) |
| Sincronizador cada `RECEPCIONES_SYNC_MINUTOS` + `POST /integracion/recepciones/sincronizar` | Sigue vigente | Mantener |
| Ignorar recepciones de OC inexistentes | Necesario: hay 12 filas con OC 8001–8010 | Mantener |
| Merge de `feat/vistas-logistica` tal cual | El SQL y el doc están obsoletos | No hacer merge tal cual: rehacer el SQL y el doc |

---

## 6. Plan reformulado (actualizado 08/12)

### 6.1 Decisiones tomadas

| # | Decisión | Resuelve |
|---|---|---|
| D1 | Logística lee las OC a través de vistas de Compras (contrato estable), no de nuestras tablas | I-5 |
| D2 | Al terminar la integración se limpian los datos de prueba y se carga un seed para la demo | I-4 |
| D3 | Los roles de Compras vienen de RRHH (`JEFE_COMPRAS`, `ANALISTA_COMPRAS`, `ASISTENTE_COMPRAS`, `Administrador`), asignados en `rrhh.empleado_rol`. No hay tabla propia ni triggers | I-13 |
| D4 | El mapa de rol de RRHH → rol interno es una constante en `backend/src/auth/roles.ts`, no `ROLES_MAP` en el `.env` | I-13 |

### 6.2 Decisiones pendientes

| # | Decisión | Resuelve | Recomendación |
|---|---|---|---|
| P1 | Saldo común: una vista calcula, por OC y producto, `apta = recibida − dañada` y `pendiente = pedida − Σ aptas`, más la fecha de la última recepción en hora de Chile. Logística recibe hasta lo pendiente y Compras completa la OC cuando todo lo pendiente llega a 0 | I-1, I-2, I-7 | Sí (lo pendiente lo calcula Compras, en un solo lugar) |
| P2 | Cancelar una OC EMITIDA que ya tiene recepciones | I-8 | **Decidido (08/12): rechazar** con `TRANSICION_INVALIDA`; usar `resolver` |
| P3 | ¿Las OC `COMPLETADA` aparecen en las vistas? | Pendiente de la reunión anterior | **Decidido (08/12): no.** La vista muestra solo `EMITIDA` y `CON_PROBLEMAS` |
| P4 | ¿Quién ejecuta el script de vistas? `neondb_owner` no puede crear objetos en `compras` (el dueño es `si2_22026`) | I-5 | Quien ejecutó los scripts 01–03 |
| P5 | Sincronización: cada cuánto, y quién puede forzarla | Contrato §5 | **Decidido (08/12): cada 5 min; forzar solo ADMIN** |
| P6 | Migración a `rrhh.empleado` y a los roles de RRHH: ¿antes o después del MVP? | I-13 | **Decidido (08/12): en este sprint** |

### 6.3 Cambios de Compras

Estado al 08/12/2026, rama `feat/integracion-logistica` (sin commits):

| # | Cambio | Decisión | Hallazgo | MVP | Estado |
|---|---|---|---|---|---|
| C1 | Rehacer `04_vistas_logistica.sql`: cabecera (`id_oc, folio, id_proveedor, proveedor, rut_nit, estado, fecha_emision, fecha_entrega_esperada, fecha_ultima_recepcion`) y detalle con saldo (`id, id_oc, id_producto, cantidad_esperada, cantidad_recibida, cantidad_danada, cantidad_apta, cantidad_pendiente`) | D1, P1, P3, P4 | I-1, I-5, I-7, I-9 | Sí | ✅ Escrito y validado contra la BD en modo solo lectura; **falta ejecutarlo** (P4) |
| C2 | Sincronizador de recepciones: lee la vista de saldo, pasa la OC a `COMPLETADA` o `CON_PROBLEMAS`, escribe el historial con las diferencias y `fecha_recepcion_real`. Timer + `POST /integracion/recepciones/sincronizar` | P1, P5 | I-2, I-7 | Sí | ✅ Hecho (`src/integracion/logistica/`); se activa solo cuando existan las vistas |
| C3 | Impedir cancelar una OC con recepciones | P2 | I-8 | Sí | ✅ Hecho (`ordenes.service.ts`); `resolver` → COMPLETADA ahora usa el día de la última recepción |
| C4 | Reescribir `docs/integracion-logistica.md` (contrato) y `decisiones.md` §1.1 (unidades aptas, UTC, actas sin anulación) | D1, P1 | I-5, I-6, I-7 | Sí | ✅ `decisiones.md` actualizado. El documento para Logística se escribe aparte |
| C5 | Rehacer la rama `feat/vistas-logistica` con C1 y C4 antes de hacer el merge | D1 | I-5 | Sí | ✅ La rama antigua se borró; el script nuevo está en esta rama |
| C6 | Fuente de empleados intercambiable por `.env`: **prueba** (tabla de prueba + roles de RRHH inyectados) mientras RRHH no incorpore al grupo de Compras; **rrhh** (`rrhh.empleado` + `rrhh.empleado_rol`) después. Ambas pasan por la constante de roles. Remapear los ids 301–310 y quitar `ROLES_MAP` de `.env.example` | D3, D4, P6 | I-13 | Lectura de RRHH en este sprint; el remapeo de los ids 301–310 se hace junto con C7 | ✅ Fuente intercambiable hecha; ⏳ el remapeo va con C7 |
| C7 | Limpiar los datos de prueba y cargar el seed de la demo, coordinado con Logística **e Inventario** (`inventario.inv_recepciones_compra` tiene FK validadas hacia `compras_oc` y `compras_proveedor`). Orden de borrado: Inventario → Logística → Compras. Requiere una excepción explícita a la regla del README que prohíbe `DELETE` | D2 | I-4 | Sí (al final) | ⏳ Al final, coordinado |
| C8 | Pedir a RRHH: confirmar los roles 23–25 con su descripción, asignarlos a empleados y avisar si borran empleados de verdad. Mientras tanto: inyectar roles de RRHH de prueba desde el `.env`, sin que el resto del backend lo note | D3 | I-13 | Después de la reunión con RRHH; la inyección, en este sprint | ✅ Inyección hecha; ⏳ falta la reunión con RRHH |

### 6.4 Cambios de Logística (para enviarles)

| # | Cambio | Hallazgo | Depende de | MVP |
|---|---|---|---|---|
| L1 | Ejecutar el DDL 004 en la BD compartida (`npm run db:ddl`, avisando antes) y comprobar las FK | I-3 | — | Sí |
| L2 | Leer `compras.v_oc_recepcion*` en vez de nuestras tablas (cambiar el `FROM` de `SQL_OC_COMPRAS`) | I-5 | C1 | Sí |
| L3 | En el servidor: tomar la cantidad de la vista (no del cliente), validar `recibida ≤ cantidad_pendiente`, rechazar productos repetidos en una recepción y volver a validar dentro de la transacción | I-1 | C1 | Sí |
| L4 | En el cliente: mostrar y proponer `cantidad_pendiente` en vez del total | I-1 | C1 | Sí |
| L5 | En el seed: quitar el borrado, la inserción y el reinicio de ids de `log_recepcion*` (`seed.ts:16-17, 765-799, 895-896`) | I-11 | — | Sí (antes de L1, o el seed falla) |
| L6 | No usar el fallback en memoria al guardar una recepción: si falla la conexión, devolver error para que el operador reintente | I-12 | — | Deseable |
| L7 | Mostrar el `folio` de la OC | I-9 | C1 | Deseable |
| L8 | Quitar los estados `RECIBIDA`, `PARCIAL` y `APROBADA` y alinear su documento (estados del acta, sin anulación, sin REST, `fecha_recepcion_real` la calcula Compras) | I-6, I-10 | — | Deseable |
| L9 | Borrar las recepciones de prueba (OC 8001–8010) y, después, ejecutar `VALIDATE CONSTRAINT log_recepcion_id_oc_fkey` | I-4 | L1, D2 | Sí (al final) |
| L10 | Avisar a Compras antes de cambiar o borrar columnas de `log_recepcion*` que usa la vista (y Compras avisa antes de cambiar `compras_oc` / `compras_proveedor`, a las que apuntan sus FK) | I-5 | C1 | Acuerdo |
| L11 | No borrar `logistica.test_log_rrhh_empleado` hasta que Compras pase a `FUENTE_EMPLEADOS=rrhh` | I-13 | — | Acuerdo |
