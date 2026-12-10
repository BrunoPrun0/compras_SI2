# Guía Power BI: módulo Compras

Esta guía es para quien arma el tablero de Power BI del módulo Compras para la entrega final del viernes 11/12/2026. La base de datos ya tiene las vistas y los datos. Falta construir el tablero, publicarlo y poner el enlace en la app.

---

## 1. Estado del proyecto (09/12/2026)

| Área | Estado |
|---|---|
| Proveedores, SC y OC (todo el ciclo) | ✅ Funciona en la app, con las validaciones V1 a V11 |
| Login | ✅ Con los usuarios reales de RRHH (`AUTH_MODE=jwt`) y roles leídos desde RRHH |
| Integración con Logística | ✅ Las recepciones cambian el estado de la OC; se sincroniza cada 5 min |
| Integración con Inventario | ✅ Catálogo, alerta de stock bajo mínimo y bloqueo de cancelación |
| Integración con Finanzas | ✅ Endpoints con API key; Finanzas lee las OC habilitadas para pago |
| Documento imprimible de la OC | ✅ Botón "Documento" en el detalle de la OC |
| ≥ 100 OC (tabla crítica) | ✅ 124 OC, 293 líneas, 141 SC, 778 filas de historial (diciembre 2025 a diciembre 2026) |
| Vistas analíticas | ✅ Las 7 vistas `compras.v_kpi_*` ya están creadas en la BD |
| Usuario de BD para Power BI | ✅ Decisión: se usa el usuario del equipo (no se crea uno de solo lectura), ver §3 |
| **Tablero de Power BI** | ⏳ **Esta tarea** |
| Página "Reportes" de la app | ✅ Lista: muestra el tablero apenas se configure su URL (§6) |

Contexto sobre los datos:
- Las OC de diciembre 2025 a noviembre 2026 vienen de un **script histórico** (`database/seeds/02_seed_historico.sql`). Son datos de prueba coherentes: respetan las reglas del sistema, tienen fechas realistas y algunos atrasos y problemas.
- Las OC de septiembre a diciembre 2026 son las de la demo y las que se creen en la app.
- Hay que **avisarlo en el informe**: los datos históricos son de prueba.

---

## 2. Qué hay que entregar

1. Un archivo `.pbix` con dos páginas:
   - **Vista táctica**, para la operación diaria: cumplimiento y problemas por proveedor, SC pendientes por antigüedad.
   - **Vista estratégica**, para la gerencia: gasto mensual, tendencias de cumplimiento y del tiempo de ciclo, tasas.
2. El tablero publicado y su enlace en `VITE_POWERBI_URL` (§6).
3. Capturas de ambas páginas para el informe.
4. Guardar el `.pbix` y las capturas en `docs/powerbi/` del repo.

Los KPIs están definidos en `docs/decisiones.md` §6. Si cambia un cálculo, hay que actualizar ese documento.

---

## 3. Conexión a la base de datos

La BD es PostgreSQL en Neon, la compartida del curso. Los datos de conexión están en el `backend/.env` del equipo: `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`. Pídelos por privado. **No los pongas en el repo, en el informe ni en capturas.**

En Power BI Desktop:
1. *Obtener datos* → *Base de datos PostgreSQL*.
2. **Servidor:** el `DB_HOST`. Si el host trae puerto distinto de 5432, va como `host:puerto`.
3. **Base de datos:** el `DB_NAME`.
4. **Modo:** *Importar*. Los datos son pocos, así el tablero es rápido y funciona publicado.
5. Credenciales: *Base de datos*, con usuario y contraseña. Neon exige conexión cifrada (SSL): deja marcada la opción de cifrado.
6. En el navegador de tablas, elige **solo las vistas `compras.v_kpi_*`**. No uses las tablas `compras_*`: si cambia su estructura, las vistas se mantienen.

Problemas comunes:
- **"Endpoint ID is not specified"**: el conector no envía SNI. Según la documentación de Neon, se arregla escribiendo la contraseña así: `endpoint=<id-del-endpoint>$<contraseña>`. El id del endpoint es la primera parte del host, la que empieza con `ep-`.
- **Error de certificado**: actualiza Power BI Desktop. Las versiones recientes traen el conector Npgsql con soporte TLS.

**Usuario:** el del equipo. El equipo decidió no crear un usuario de solo lectura. Power BI solo hace SELECT sobre las vistas `v_kpi_*`, pero este usuario puede escribir, así que:
- No escribas consultas SQL nativas en Power BI: usa solo el navegador de vistas.
- No compartas la contraseña fuera del equipo. Power BI no la guarda dentro del `.pbix`.
- Para el informe: "Power BI consulta solo las vistas analíticas `compras.v_kpi_*`. Se usa el usuario del grupo porque los usuarios de la BD compartida los administra el profesor".

---

## 4. Las vistas (fuente de datos)

Todas están en el schema `compras`. Las fechas ya vienen en hora de Chile. Las columnas `mes*` son de tipo fecha (el día 1 de cada mes), así sirven directo como eje de tiempo.

| Vista | Grano | Columnas clave | Para qué |
|---|---|---|---|
| `v_kpi_oc` | 1 fila por OC (todas) | `estado`, `proveedor`, `comprador`, `fecha_emision`, `mes_emision`, `fecha_entrega_esperada`, `fecha_recepcion_real`, `dias_atraso`, `a_tiempo` (bool), `paso_por_problemas` (bool), `subtotal`, `impuesto`, `total` | **Tabla de hechos principal.** Filtrar por `estado` según el KPI |
| `v_kpi_oc_detalle` | 1 fila por línea de OC | `id_oc`, `estado_oc`, `mes_emision`, `producto`, `tema`, `cantidad`, `precio_unitario`, `subtotal_linea` | Gasto por producto y por tema (colección) |
| `v_kpi_gasto_proveedor_mes` | proveedor × mes | `mes`, `proveedor`, `oc`, `monto_neto`, `monto_total` | KPI de gasto (solo OC EMITIDA o COMPLETADA) |
| `v_kpi_cumplimiento_plazos` | proveedor × mes de recepción | `mes_recepcion`, `proveedor`, `oc_completadas`, `oc_a_tiempo`, `pct_a_tiempo`, `promedio_dias_atraso` | KPI de cumplimiento de plazos |
| `v_kpi_ciclo_sc_oc` | 1 fila por par SC → OC | `folio_sc`, `folio_oc`, `mes_emision`, `dias_aprobacion`, `dias_aprobacion_a_oc`, `dias_ciclo_total` | KPI de tiempo de ciclo |
| `v_kpi_tasas_mes` | mes | `sc_resueltas`, `sc_rechazadas`, `pct_rechazo_sc`, `oc_emitidas`, `oc_con_problemas`, `pct_oc_con_problemas` | KPI de tasa de rechazo y de problemas |
| `v_kpi_sc_pendientes` | 1 fila por SC pendiente | `folio`, `solicitante`, `fecha_envio`, `dias_pendiente` | Vista táctica: cola del jefe de compras |

Para referencia, los valores al 09/12:
- 67 % de las OC completadas llegó a tiempo.
- Ciclo promedio SC → OC: 3,9 días, de los cuales 2,1 son de aprobación.
- 124 OC en total.

Si el tablero muestra algo muy distinto, revisa los filtros.

**Ojo con los porcentajes:** no promedies `pct_a_tiempo` ni `pct_rechazo_sc` entre filas, porque daría un promedio de promedios. Crea medidas que sumen numerador y denominador (§5).

---

## 5. Medidas DAX sugeridas

Las tablas se llaman como las vistas. Si Power BI las importa como `compras v_kpi_oc`, renómbralas.

```DAX
-- Cumplimiento de plazos
OC completadas = SUM(v_kpi_cumplimiento_plazos[oc_completadas])
OC a tiempo    = SUM(v_kpi_cumplimiento_plazos[oc_a_tiempo])
% a tiempo     = DIVIDE([OC a tiempo], [OC completadas])

-- Gasto
Gasto total    = SUM(v_kpi_gasto_proveedor_mes[monto_total])
Gasto neto     = SUM(v_kpi_gasto_proveedor_mes[monto_neto])

-- Tiempo de ciclo (promedio por par SC→OC)
Días ciclo SC→OC    = AVERAGE(v_kpi_ciclo_sc_oc[dias_ciclo_total])
Días de aprobación  = AVERAGE(v_kpi_ciclo_sc_oc[dias_aprobacion])

-- Tasas
% rechazo SC         = DIVIDE(SUM(v_kpi_tasas_mes[sc_rechazadas]), SUM(v_kpi_tasas_mes[sc_resueltas]))
% OC con problemas   = DIVIDE(SUM(v_kpi_tasas_mes[oc_con_problemas]), SUM(v_kpi_tasas_mes[oc_emitidas]))

-- Operación
SC pendientes        = COUNTROWS(v_kpi_sc_pendientes)
Días máx. pendiente  = MAX(v_kpi_sc_pendientes[dias_pendiente])
```

Formato: montos en CLP sin decimales; porcentajes con 1 decimal.

**Tabla de fechas:** para que los segmentadores de mes filtren todas las vistas a la vez, crea una tabla calendario y relaciónala con cada columna `mes*`:

```DAX
Calendario = ADDCOLUMNS(CALENDAR(DATE(2025,12,1), DATE(2026,12,31)), "Mes", DATE(YEAR([Date]), MONTH([Date]), 1))
```

Relaciona `Calendario[Mes]` con `mes_emision`, `mes` o `mes_recepcion`, en relación de uno a varios. Para filtrar por proveedor en todas las vistas, puedes hacer una tabla de proveedores a partir de `v_kpi_oc` (`id_proveedor`, `proveedor`) y relacionarla por `id_proveedor`.

---

## 6. Diseño sugerido

**Página 1, Vista estratégica:**
- Tarjetas: Gasto total del período · % a tiempo · Días ciclo SC→OC · % OC con problemas.
- Columnas: gasto mensual (eje `Calendario[Mes]`).
- Líneas: % a tiempo y días de ciclo por mes, para ver la tendencia.
- Barras horizontales: top 10 proveedores por gasto.
- Anillo o barras: gasto por tema (desde `v_kpi_oc_detalle`, solo estados EMITIDA y COMPLETADA).

**Página 2, Vista táctica:**
- Tabla: por proveedor, OC completadas, % a tiempo, promedio de días de atraso y OC con problemas (desde `v_kpi_oc` con `paso_por_problemas`). Formato condicional en rojo si el % a tiempo es menor a 70 %.
- Tabla: SC pendientes ordenadas por `dias_pendiente`, en rojo si superan 3 días.
- Barras: % de rechazo de SC por mes.
- Segmentadores: mes, proveedor, comprador.

Los colores, en lo posible, deben seguir los de la app: rojo `#E52521`, amarillo `#FFD500` y grises.

---

## 7. Publicar y conectar con la app

1. *Publicar* desde Power BI Desktop a tu área de trabajo, con la cuenta institucional.
2. En el servicio de Power BI, sigue una de estas dos opciones:
   - **Opción A, la más simple para la demo:** *Archivo → Insertar informe → Publicar en la Web (público)*. Da un enlace `https://app.powerbi.com/view?r=...` que se ve sin iniciar sesión. Los datos de este tablero son de prueba y no hay datos personales sensibles, pero confírmalo con el equipo antes de publicarlo.
   - **Opción B, si la universidad tiene desactivado "Publicar en la Web":** *Archivo → Insertar informe → Sitio web o portal*. El enlace `https://app.powerbi.com/reportEmbed?...` pide iniciar sesión dentro de la app.
3. Pega el enlace en `frontend/.env`:
   ```
   VITE_POWERBI_URL=https://app.powerbi.com/view?r=...
   ```
   Después reinicia el frontend (`npm run dev`). La página **Reportes** muestra el tablero incrustado y un botón "Abrir en Power BI". Mientras la variable esté vacía, la página muestra el aviso "Tablero no configurado".
4. Si ninguna opción de publicación está disponible, la alternativa es presentar el `.pbix` abierto en Power BI Desktop durante la demo y dejar las capturas en el informe.

**Actualización de datos:** con el modo *Importar*, el tablero muestra los datos del momento en que se actualizó. Antes de la demo, aprieta *Actualizar* en Desktop y vuelve a publicar. Si el servicio pide una puerta de enlace (gateway) para programar la actualización automática, no es necesario configurarla para la entrega.

---

## 8. Reglas que no hay que romper

- **Solo leer.** No crees tablas ni vistas nuevas en la BD sin avisar al equipo. Si falta una columna, se agrega a `database/analitica/01_vistas_kpi.sql` y lo ejecuta una sola persona.
- **No cambies datos** de `compras_*` para "arreglar" un gráfico. Los datos los generan la app y los scripts.
- **Credenciales fuera del repo**, del `.pbix` compartido y de las capturas. El `.pbix` guarda el origen de datos, pero no la contraseña.

---

## 9. Checklist

- [ ] Conectado a Neon y con las 7 vistas importadas
- [ ] Tabla Calendario y relaciones creadas
- [ ] Medidas DAX creadas y comparadas con los valores de referencia de §4
- [ ] Página estratégica lista
- [ ] Página táctica lista
- [ ] Publicado, con `VITE_POWERBI_URL` configurada y probada en la página Reportes
- [ ] `.pbix` y capturas en `docs/powerbi/`
- [ ] Textos para el informe: qué mide cada KPI y aviso de que los datos históricos son de prueba
