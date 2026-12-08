# Corrección del BPMN del proceso de compras

Revisión de `docs/diagramas/bpmn-proceso-compras-v2.bpmn` (y su `.png`) contra
`docs/decisiones.md`, el backend y el frontend del repositorio, y el acuerdo con Logística.
Fecha de la revisión: 07/12/2026.

Cada observación indica **dónde** está en el diagrama (nombres tal como aparecen en el `.bpmn`),
**qué** está mal o incompleto, **por qué** importa y **qué** se propone cambiar.
Están ordenadas de mayor a menor impacto.

| # | Observación | Impacto | Estado |
|---|---|---|---|
| 1 | Relación SC → OC modelada como 1 a 1 | Alto | Propuesta |
| 2 | "Esperar reposición" no tiene salida | Alto | Propuesta |
| 3 | Cancelar una OC en borrador no pide motivo | Medio | Propuesta |
| 4 | No existe el borrador de OC (ni el de SC) | Medio | Propuesta |
| 5 | Fecha de recepción al "Aceptar lo recibido" | Medio | **Acordado** |
| 6 | Anular una SC pendiente no tiene camino | Medio | Propuesta |
| 7 | Cancelar una OC con recepciones parciales | Medio | Propuesta (decidir con Logística) |
| 8 | Comunicación con Logística | Bajo | Propuesta |
| 9 | Detalles menores | Bajo | Propuesta |

---

## 1. Relación SC → OC modelada como 1 a 1

**Dónde:** anotación junto a "Armar OC: proveedor, cantidades, precios y fecha comprometida"
("Cada SC aprobada se convierte en una OC. Una OC también puede agrupar líneas de varias SC
aprobadas; cada línea conserva su SC de origen") y el flujo de secuencia directo
"Aprobar SC" → compuerta previa a "Armar OC".

**Problema:** la primera frase de la anotación dice que cada SC se convierte en una OC, y la
flecha directa refuerza la idea de que al aprobar una SC se arma de inmediato *su* OC.
El sistema no funciona así:

- La relación es **por línea**: cada línea de OC (`compras_detalle`) apunta a una línea de SC
  (`compras_detalle.id_sc_detalle`), no a la SC completa (`decisiones.md` §2 y V7).
- Las líneas de una misma SC pueden terminar en **OC distintas**, por ejemplo, si cada producto
  se compra a un proveedor diferente.
- Una OC puede reunir líneas de **varias SC** (la segunda frase de la anotación sí lo dice, y
  contradice a la primera).
- El comprador no arma la OC en el momento de la aprobación: consulta las líneas disponibles
  (`GET /solicitudes/lineas-disponibles`) cuando decide comprar.

**Por qué importa:** quien lea el diagrama esperará una OC por SC y no entenderá la pantalla
de "Nueva orden", donde se eligen líneas sueltas de distintas solicitudes.

**Propuesta:**
- Reescribir la anotación: *"Cada línea de una SC aprobada se compra en una OC. Una OC puede
  reunir líneas de varias SC aprobadas y las líneas de una SC pueden repartirse en varias OC;
  cada línea conserva su SC de origen."*
- Reemplazar el flujo de secuencia directo por algo que refleje la espera: por ejemplo, terminar
  el carril del gestor en un evento de fin "SC aprobada" y empezar el del comprador con un
  evento de inicio "Hay líneas aprobadas por comprar", o un almacén de datos "SC aprobadas"
  entre ambos.

---

## 2. "Esperar reposición" no tiene salida

**Dónde:** compuerta "¿Cómo se resuelve?" → rama "Esperar reposición" → evento intermedio
"Reposición recibida" → vuelve a la compuerta previa a "Comparar lo recibido con lo pedido".

**Problema:** una vez tomada la rama "Esperar reposición", la única salida es que llegue el
mensaje "Reposición recibida". Si el proveedor nunca repone, el proceso queda detenido para
siempre: el diagrama no permite que el comprador cambie de opinión y acepte lo recibido o
cancele.

El sistema sí lo permite: mientras la OC está en `CON_PROBLEMAS`, el comprador puede resolverla
en cualquier momento (`POST /ordenes/:id/resolver` con `COMPLETADA` o `CANCELADA`). Además,
"esperar" no es una acción en el sistema, sino simplemente *no resolver todavía*; la pantalla de
la OC lo explica así ("Mientras no la resuelvas, la orden sigue esperando: si Logística registra
la entrega que falta, se completa sola").

**Por qué importa:** es un camino sin salida en el modelo (lo menciona `trabajo-futuro.md` §3.6)
y describe un comportamiento distinto al que se va a mostrar en la presentación.

**Propuesta:** reemplazar el evento "Reposición recibida" por una **compuerta basada en eventos**
con dos salidas:
- Evento de mensaje "Reposición recibida" → vuelve a "Comparar lo recibido con lo pedido"
  (como hoy).
- Evento condicional o de mensaje "El comprador resuelve" → vuelve a "Definir solución para las
  diferencias".

Opcionalmente, una tercera salida con un **evento de temporizador** ("Plazo de reposición
vencido") que lleve también a "Definir solución para las diferencias".

---

## 3. Cancelar una OC en borrador no pide motivo

**Dónde:** compuerta "¿Emitir o cancelar?" → rama "Cancelar" → evento de fin "OC cancelada".

**Problema:** en esa rama la OC se cancela sin ninguna tarea intermedia. Las otras dos
cancelaciones del diagrama pasan por una tarea que exige motivo: "Cancelar OC indicando motivo"
(proveedor no despachará) y la rama "Cancelar OC" de "¿Cómo se resuelve?". El contrato exige
motivo **siempre**: `POST /ordenes/:id/cancelar` recibe `{motivo}`, se guarda en
`compras_oc.motivo_cancelacion` y en el comentario del historial.

**Propuesta:** que la rama "Cancelar" pase por la tarea de usuario "Cancelar OC indicando motivo"
antes del fin "OC cancelada". Puede ser la misma tarea que ya existe, llegando a ella por un
segundo flujo de entrada.

---

## 4. No existe el borrador de OC (ni el de SC)

**Dónde:** "Armar OC: …" → "¿Emitir o cancelar?". Del lado del solicitante, "Registrar SC: …"
→ "¿Enviar o anular?".

**Problema:** el diagrama da a entender que la OC se arma y en el mismo momento se decide si se
emite o se cancela. En el sistema la OC nace en estado `BORRADOR` (`POST /ordenes`), se puede
guardar, salir, volver y editar (`PATCH /ordenes/:id`) cuantas veces se quiera, y solo después
se emite. Lo mismo ocurre con la SC: nace en `BORRADOR` y se edita antes de enviarse.

**Por qué importa:** el estado `BORRADOR` es parte de los estados oficiales
(`decisiones.md` §2) y no aparece en ningún lugar del proceso.

**Propuesta:** agregar en ambas compuertas una tercera salida "Guardar y continuar después",
que vuelva a la compuerta de entrada de la tarea de registro ("Registrar SC" / "Armar OC").
Alternativa mínima: una anotación en cada tarea ("Se guarda como borrador y se puede editar
antes de enviar/emitir").

---

## 5. Fecha de recepción al "Aceptar lo recibido" — **ACORDADO**

**Dónde:** "¿Cómo se resuelve?" → "Aceptar lo recibido" → "Registrar OC completada y fecha de
recepción" → "OC completada".

**Problema:** la tarea dice que se registra la fecha de recepción, pero no dice *cuál*. Cuando la
OC se completa sola (recepción conforme), la regla está definida en `decisiones.md` §1.1:
`fecha_recepcion_real = MAX(log_recepcion.fecha_recepcion)` de sus recepciones. Cuando el
comprador la completa a mano desde `CON_PROBLEMAS`, no estaba definido (supuesto abierto en
`trabajo-futuro.md` §2, fila "`fecha_recepcion_real` en resolución manual"). Sin esa fecha,
el KPI de cumplimiento de plazos excluye esas OC.

**Decisión:** al aceptar lo recibido se guarda **la fecha de la última recepción registrada por
Logística para esa OC** (`MAX(log_recepcion.fecha_recepcion)`, interpretada en
`America/Santiago`). Es la misma regla de la recepción conforme, así que ambos caminos quedan
coherentes.

**Implementación:**
- Fase actual (flujo SC-OC, sin la integración con Logística): se guarda temporalmente la fecha
  de hoy en Chile, como hace el mock del frontend.
- Fase de integración con Logística: se reemplaza por `MAX(log_recepcion.fecha_recepcion)`.
  Una OC solo llega a `CON_PROBLEMAS` por una recepción, así que siempre habrá al menos una.

**Cambio en el diagrama:** agregar una anotación a "Registrar OC completada y fecha de
recepción": *"Fecha de recepción = fecha de la última entrega registrada por Logística, tanto
si la recepción fue conforme como si el comprador aceptó lo recibido."*

---

## 6. Anular una SC pendiente no tiene camino

**Dónde:** anotación junto a "Revisar SC" ("Mientras la SC está pendiente, el solicitante aún
puede anularla. El gestor nunca resuelve una SC propia").

**Problema:** el único camino hacia "SC anulada" sale de "¿Enviar o anular?", es decir, desde el
borrador. La anulación de una SC `PENDIENTE` solo está en la anotación; ningún flujo lo modela.
En el sistema existe (`MAQUINA_SC.anular` desde `BORRADOR` o `PENDIENTE`; además ADMIN puede
anular SC ajenas, lo que el diagrama tampoco muestra).

**Propuesta:** después de "Registrar SC pendiente", modelar la espera del solicitante con una
compuerta basada en eventos:
- "SC resuelta por el gestor" → continúa el flujo normal.
- "El solicitante anula" → tarea "Anular SC" → fin "SC anulada" (el mismo evento de fin que
  ya existe).

Si se prefiere no complicar el diagrama, basta con mantener la anotación, pero agregarle
*"(también ADMIN puede anularla)"*.

---

## 7. Cancelar una OC con recepciones parciales

**Dónde:** compuerta basada en eventos después de "Enviar OC al proveedor" (salidas "Proveedor no
despachará" y "Recepción registrada").

**Problema:** en el diagrama una OC emitida solo se puede cancelar *antes* de la primera
recepción (evento "Proveedor no despachará" → "Cancelar OC indicando motivo"). Una vez que
llega mercadería, la única forma de cancelar es pasar por `CON_PROBLEMAS` → "¿Cómo se
resuelve?" → "Cancelar OC". En cambio, `decisiones.md` §2 permite `EMITIDA → CANCELADA` sin
condiciones, aunque ya haya recepciones registradas (lo menciona `trabajo-futuro.md` §2, fila
"Cancelar una OC EMITIDA con recepciones parciales").

**Por qué importa:** si se cancela una OC con mercadería ya recibida, Inventario tiene stock
de una compra que figura como cancelada, y el KPI de gasto lo omite.

**Propuesta:** que manden el diagrama y la regla más estricta: **no se puede cancelar una OC
`EMITIDA` que ya tiene recepciones en `log_recepcion`**; en ese caso se resuelve por el camino
de `CON_PROBLEMAS`. Se implementa junto con la integración con Logística (en la fase actual el
backend aún no lee `log_recepcion`). Hay que actualizar `decisiones.md` §2 cuando se acuerde.

---

## 8. Comunicación con Logística

**Dónde:** flujos de mensaje "Recepción registrada" y "Recepción de la reposición" (desde
"Registrar cantidades recibidas y dañadas" hacia Compras) y tarea "Verificar mercadería contra
guía y OC".

**Problemas:**
1. Los flujos de mensaje dan a entender que Logística *envía* un aviso a Compras. Lo acordado es
   lo contrario: **Logística no llama a Compras**; Compras **lee** `logistica.log_recepcion` y
   `log_recepcion_detalle` periódicamente y actualiza el estado de la OC. Como abstracción BPMN
   es aceptable, pero sin aclararlo induce a pensar en un endpoint o una notificación.
2. "Verificar mercadería contra guía y OC" necesita la OC, pero el único flujo que lleva la OC
   ("Orden de compra") va hacia el Proveedor. No se muestra de dónde obtiene Logística la OC
   contra la que verifica: son las vistas de solo lectura `compras.v_oc_recepcion` y
   `compras.v_oc_recepcion_detalle`.

**Propuesta:**
- Anotación en los eventos "Recepción registrada" y "Reposición recibida": *"Compras detecta la
  recepción leyendo `log_recepcion` (sin llamadas entre módulos)"*.
- Agregar un almacén de datos "OC emitidas (vistas de Compras)" con una asociación de datos
  hacia "Verificar mercadería contra guía y OC".

---

## 9. Detalles menores

1. **V3 (posibles duplicados) también se revisa al crear la SC.** El diagrama la muestra solo
   en "Validar SC: datos obligatorios y duplicados", que ocurre al enviar. En el sistema el aviso
   aparece también al crear el borrador (`POST /solicitudes` → 409 `SC_POSIBLE_DUPLICADO` salvo
   `confirmarDuplicado`). Basta con una anotación en "Registrar SC: …".
2. **"Comparar lo recibido con lo pedido" y "Registrar OC con problemas" están en el carril del
   Comprador**, pero son tareas de servicio automáticas: no las hace el comprador. Opciones:
   moverlas a un carril "Sistema de Compras" o agregar una anotación que lo aclare.
3. **"Validar OC y calcular totales" ocurre solo al emitir** en el diagrama; en el sistema los
   totales (subtotal, IVA 19 %, total) se recalculan cada vez que se guarda el borrador y se
   vuelven a validar al emitir. No requiere cambio si se acepta como simplificación.
4. **"SC rechazada" es definitivo.** No hay camino para devolver la SC a corrección; el
   solicitante debe crear una nueva. Es coherente con `decisiones.md`, pero conviene una
   anotación para que no parezca un olvido (`trabajo-futuro.md` §2, fila "Rechazo con
   corrección").
