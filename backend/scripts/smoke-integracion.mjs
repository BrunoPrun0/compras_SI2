// Prueba de humo de las integraciones de Compras (docs/pruebas-integracion.md).
// Corre contra un backend levantado y NO modifica datos: solo lee, y comprueba rechazos.
// La única llamada que puede escribir es la sincronización con Logística (opcional, ADMIN),
// que hace lo mismo que el timer de cada 5 minutos.
//
// Uso (desde backend/):
//   SMOKE_EMAIL=... SMOKE_PASSWORD=... SMOKE_API_KEY=... node scripts/smoke-integracion.mjs
//
// Variables:
//   SMOKE_URL             Base de la API (por defecto http://localhost:3000/api)
//   SMOKE_EMAIL           Email de un usuario de RRHH con rol de comprador (ANALISTA/JEFE_COMPRAS)
//   SMOKE_PASSWORD        Su contraseña. No se guarda en ningún archivo.
//   SMOKE_API_KEY         La API_KEY_FINANZAS del backend (para los casos de Finanzas)
//   SMOKE_ADMIN_EMAIL     Opcional: usuario ADMIN para forzar la sincronización con Logística
//   SMOKE_ADMIN_PASSWORD  Su contraseña
//   SMOKE_OC_RECIBIDA     Opcional: id de una OC EMITIDA con recepción de Logística o de
//                         Inventario; se intenta cancelar y se espera 409 (no cambia nada)
//
// Requiere AUTH_MODE=jwt en el backend. Sale con código 1 si algún caso falla.

const BASE = (process.env.SMOKE_URL ?? 'http://localhost:3000/api').replace(/\/$/, '');
const env = (n) => (process.env[n] ?? '').trim();

const resultados = [];

async function llamar(metodo, ruta, { token, apiKey, cuerpo } = {}) {
  const headers = {};
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (apiKey) headers['X-Api-Key'] = apiKey;
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers,
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    datos = texto;
  }
  return { status: r.status, datos };
}

async function caso(id, descripcion, fn) {
  try {
    const detalle = await fn();
    resultados.push({ id, descripcion, ok: true, detalle: detalle ?? '' });
  } catch (e) {
    resultados.push({ id, descripcion, ok: false, detalle: e instanceof Error ? e.message : String(e) });
  }
}

function omitir(id, descripcion, motivo) {
  resultados.push({ id, descripcion, ok: null, detalle: motivo });
}

function exigir(condicion, mensaje) {
  if (!condicion) throw new Error(mensaje);
}

async function iniciarSesion(email, password) {
  const r = await llamar('POST', '/auth/login', { cuerpo: { usuario: email, password } });
  exigir(r.status === 200 && r.datos?.token, `login ${email} → ${r.status} ${JSON.stringify(r.datos)}`);
  return r.datos;
}

// ---------------------------------------------------------------- RRHH
let sesion = null;

await caso('RRHH-1', 'GET /auth/config informa AUTH_MODE=jwt', async () => {
  const r = await llamar('GET', '/auth/config');
  exigir(r.status === 200 && r.datos?.modo === 'jwt', `esperaba modo jwt, llegó ${JSON.stringify(r.datos)}`);
  return 'modo = jwt';
});

if (env('SMOKE_EMAIL') && env('SMOKE_PASSWORD')) {
  await caso('RRHH-2', 'Login con usuario de rrhh.usuario devuelve token y roles traducidos', async () => {
    sesion = await iniciarSesion(env('SMOKE_EMAIL'), env('SMOKE_PASSWORD'));
    exigir(sesion.usuario.roles.includes('SOLICITANTE'), 'todo empleado debe ser SOLICITANTE');
    return `${sesion.usuario.nombre} (id ${sesion.usuario.idEmpleado}): ${sesion.usuario.roles.join(', ')}`;
  });

  await caso('RRHH-3', 'Contraseña incorrecta → 401 sin revelar si el email existe', async () => {
    const mala = await llamar('POST', '/auth/login', {
      cuerpo: { usuario: env('SMOKE_EMAIL'), password: 'clave-incorrecta-smoke' },
    });
    const inexistente = await llamar('POST', '/auth/login', {
      cuerpo: { usuario: 'no-existe-smoke@lesgo.cl', password: 'x' },
    });
    exigir(mala.status === 401 && inexistente.status === 401, `${mala.status} / ${inexistente.status}`);
    exigir(mala.datos?.message === inexistente.datos?.message, 'los mensajes difieren');
    return `401 y mismo mensaje: "${mala.datos?.message}"`;
  });

  await caso('RRHH-4', 'GET /auth/me con token = mismo usuario; sin token o con X-Empleado-Id → 401', async () => {
    const yo = await llamar('GET', '/auth/me', { token: sesion?.token });
    exigir(yo.status === 200 && yo.datos.idEmpleado === sesion.usuario.idEmpleado, `me → ${yo.status}`);
    const sin = await llamar('GET', '/auth/me');
    const r = await fetch(`${BASE}/auth/me`, { headers: { 'X-Empleado-Id': String(sesion.usuario.idEmpleado) } });
    exigir(sin.status === 401 && r.status === 401, `sin token ${sin.status}, header ${r.status}`);
    return 'con token 200; sin token 401; X-Empleado-Id 401';
  });
} else {
  for (const id of ['RRHH-2', 'RRHH-3', 'RRHH-4']) omitir(id, 'Login con RRHH', 'faltan SMOKE_EMAIL / SMOKE_PASSWORD');
}

// ---------------------------------------------------------------- Inventario
if (sesion) {
  await caso('INV-1', 'Catálogo leído desde inventario.inv_producto', async () => {
    const r = await llamar('GET', '/catalogo/productos?pageSize=100', { token: sesion.token });
    exigir(r.status === 200, `status ${r.status}`);
    const items = r.datos.items ?? r.datos;
    exigir(Array.isArray(items) && items.length > 0, 'catálogo vacío');
    return `${r.datos.total ?? items.length} productos (ej.: ${items[0].sku} ${items[0].nombre})`;
  });

  await caso('INV-2', 'Alerta de stock bajo mínimo desde inventario.v_kpi_stock_bajo_bodega', async () => {
    const r = await llamar('GET', '/integracion/stock-bajo-minimo', { token: sesion.token });
    exigir(r.status === 200 && Array.isArray(r.datos), `status ${r.status}`);
    for (const a of r.datos) {
      exigir(a.producto?.idProducto && Array.isArray(a.bodegas) && a.bodegas.length > 0, 'fila sin producto o bodegas');
      exigir(a.cantidadSugerida >= 0, 'cantidadSugerida negativa');
    }
    const quiebres = r.datos.filter((a) => a.esQuiebre).length;
    return `${r.datos.length} productos bajo mínimo (${quiebres} en quiebre)`;
  });
} else {
  omitir('INV-1', 'Catálogo de Inventario', 'sin sesión');
  omitir('INV-2', 'Alerta de stock bajo mínimo', 'sin sesión');
}

if (sesion && env('SMOKE_OC_RECIBIDA')) {
  await caso('INV-3 / LOG-4', 'Cancelar una OC con recepciones → 409 TRANSICION_INVALIDA', async () => {
    const id = env('SMOKE_OC_RECIBIDA');
    const antes = await llamar('GET', `/ordenes/${id}`, { token: sesion.token });
    exigir(antes.status === 200 && antes.datos.estado === 'EMITIDA', `la OC ${id} debe estar EMITIDA (está ${antes.datos?.estado})`);
    const r = await llamar('POST', `/ordenes/${id}/cancelar`, {
      token: sesion.token,
      cuerpo: { motivo: 'Prueba de integración: debe rechazarse' },
    });
    exigir(r.status === 409 && r.datos?.code === 'TRANSICION_INVALIDA', `esperaba 409, llegó ${r.status} ${JSON.stringify(r.datos)}`);
    return `409: "${r.datos.message}"`;
  });
} else {
  omitir('INV-3 / LOG-4', 'Cancelar una OC con recepciones', 'sin SMOKE_OC_RECIBIDA');
}

// ---------------------------------------------------------------- Logística
if (env('SMOKE_ADMIN_EMAIL') && env('SMOKE_ADMIN_PASSWORD')) {
  await caso('LOG-3', 'Sincronización con Logística a pedido (ADMIN)', async () => {
    const admin = await iniciarSesion(env('SMOKE_ADMIN_EMAIL'), env('SMOKE_ADMIN_PASSWORD'));
    exigir(admin.usuario.roles.includes('ADMIN'), `${admin.usuario.nombre} no es ADMIN`);
    const r = await llamar('POST', '/integracion/recepciones/sincronizar', { token: admin.token, cuerpo: {} });
    exigir(r.status === 200 || r.status === 201, `status ${r.status} ${JSON.stringify(r.datos)}`);
    return JSON.stringify(r.datos);
  });
} else {
  omitir('LOG-3', 'Sincronización con Logística', 'sin SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD');
}

if (sesion) {
  await caso('LOG-5', 'Un usuario sin ADMIN no puede forzar la sincronización → 403', async () => {
    if (sesion.usuario.roles.includes('ADMIN')) return 'omitido: el usuario de prueba es ADMIN';
    const r = await llamar('POST', '/integracion/recepciones/sincronizar', { token: sesion.token, cuerpo: {} });
    exigir(r.status === 403, `esperaba 403, llegó ${r.status}`);
    return '403 SIN_PERMISO';
  });
}

// ---------------------------------------------------------------- Finanzas
const RUTA_FIN = '/integracion/finanzas/ordenes';

await caso('FIN-1', 'Sin X-Api-Key (o con token de usuario) → 401', async () => {
  const sin = await llamar('GET', RUTA_FIN);
  exigir(sin.status === 401, `sin clave: ${sin.status}`);
  const mala = await llamar('GET', RUTA_FIN, { apiKey: 'clave-incorrecta-smoke-0000000000' });
  exigir(mala.status === 401, `clave incorrecta: ${mala.status}`);
  if (sesion) {
    const usuario = await llamar('GET', RUTA_FIN, { token: sesion.token });
    exigir(usuario.status === 401, `token de usuario: ${usuario.status}`);
  }
  return 'sin clave 401; clave incorrecta 401' + (sesion ? '; token de usuario 401' : '');
});

if (env('SMOKE_API_KEY')) {
  const key = env('SMOKE_API_KEY');
  let lista = [];

  await caso('FIN-2', 'Listado para Finanzas: sin BORRADOR y habilitada_pago ⇔ COMPLETADA', async () => {
    const r = await llamar('GET', RUTA_FIN, { apiKey: key });
    exigir(r.status === 200 && Array.isArray(r.datos), `status ${r.status}`);
    lista = r.datos;
    exigir(lista.every((o) => o.estado !== 'BORRADOR'), 'aparece un BORRADOR');
    exigir(lista.every((o) => o.habilitada_pago === (o.estado === 'COMPLETADA')), 'habilitada_pago no coincide con el estado');
    exigir(lista.every((o) => o.moneda === 'CLP' && Number(o.monto_total) > 0), 'moneda o monto inválido');
    const hab = lista.filter((o) => o.habilitada_pago).length;
    return `${lista.length} OC (${hab} habilitadas para pago)`;
  });

  await caso('FIN-3', 'Filtro ?habilitada=true devuelve solo COMPLETADA', async () => {
    const r = await llamar('GET', `${RUTA_FIN}?habilitada=true`, { apiKey: key });
    exigir(r.status === 200 && r.datos.length > 0, `status ${r.status}, ${r.datos?.length} filas`);
    exigir(r.datos.every((o) => o.estado === 'COMPLETADA'), 'hay OC no completadas');
    return `${r.datos.length} OC, todas COMPLETADA`;
  });

  await caso('FIN-4', 'Detalle por id_oc con los campos acordados', async () => {
    const primera = lista.find((o) => o.habilitada_pago) ?? lista[0];
    exigir(primera, 'no hay OC para consultar');
    const r = await llamar('GET', `${RUTA_FIN}/${primera.id_oc}`, { apiKey: key });
    exigir(r.status === 200, `status ${r.status}`);
    const campos = ['id_oc', 'folio', 'estado', 'habilitada_pago', 'id_proveedor', 'rut_proveedor', 'razon_social',
      'subtotal', 'impuesto', 'monto_total', 'moneda', 'fecha_emision', 'fecha_recepcion_real'];
    const faltan = campos.filter((c) => !(c in r.datos));
    exigir(faltan.length === 0, `faltan campos: ${faltan.join(', ')}`);
    exigir(Number(r.datos.subtotal) + Number(r.datos.impuesto) === Number(r.datos.monto_total), 'subtotal + impuesto ≠ total');
    return `${r.datos.folio}: ${r.datos.estado}, total ${r.datos.monto_total} CLP`;
  });

  await caso('FIN-5', 'Una OC en BORRADOR o inexistente → 404', async () => {
    let idBorrador = null;
    if (sesion) {
      const b = await llamar('GET', '/ordenes?estado=BORRADOR&pageSize=1', { token: sesion.token });
      idBorrador = b.datos?.items?.[0]?.idOc ?? null;
    }
    const inexistente = await llamar('GET', `${RUTA_FIN}/99999999`, { apiKey: key });
    exigir(inexistente.status === 404, `inexistente: ${inexistente.status}`);
    if (idBorrador) {
      const r = await llamar('GET', `${RUTA_FIN}/${idBorrador}`, { apiKey: key });
      exigir(r.status === 404, `BORRADOR ${idBorrador}: ${r.status}`);
      return `BORRADOR (OC ${idBorrador}) 404; inexistente 404`;
    }
    return 'inexistente 404 (no se encontró un BORRADOR para probar)';
  });
} else {
  for (const id of ['FIN-2', 'FIN-3', 'FIN-4', 'FIN-5']) omitir(id, 'Endpoints de Finanzas', 'sin SMOKE_API_KEY');
}

// ---------------------------------------------------------------- Resumen
const marca = (ok) => (ok === null ? 'OMITIDO' : ok ? 'OK     ' : 'FALLA  ');
console.log(`\nPrueba de humo de integraciones · ${BASE} · ${new Date().toISOString()}\n`);
for (const r of resultados) console.log(`${marca(r.ok)} ${r.id.padEnd(14)} ${r.descripcion}\n${' '.repeat(23)}${r.detalle}`);
const fallas = resultados.filter((r) => r.ok === false).length;
const omitidos = resultados.filter((r) => r.ok === null).length;
console.log(`\n${resultados.length - fallas - omitidos} OK · ${fallas} fallas · ${omitidos} omitidos`);
process.exit(fallas ? 1 : 0);
