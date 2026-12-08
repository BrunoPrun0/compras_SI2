import {
  comentarioConformidad,
  evaluarConformidad,
  LARGO_COMENTARIO,
  nuevoEstado,
  SaldoProducto,
} from './recepcion.reglas';

/** Fila de saldo como la calcula compras.v_oc_recepcion_detalle. */
const saldo = (
  idProducto: number,
  esperada: number,
  recibida: number,
  danada = 0,
): SaldoProducto => {
  const apta = recibida - danada;
  return { idProducto, esperada, recibida, danada, apta, pendiente: Math.max(esperada - apta, 0) };
};
const nombre = (id: number) => `P${id}`;

describe('evaluarConformidad (P1: unidades aptas)', () => {
  it('todo lo pedido llegó apto → COMPLETADA', () => {
    const c = evaluarConformidad([saldo(15, 3, 3), saldo(31, 4, 4)]);
    expect(c.estado).toBe('COMPLETADA');
    expect(c.faltantes).toEqual([]);
  });

  it('entrega parcial → CON_PROBLEMAS con lo que falta', () => {
    const c = evaluarConformidad([saldo(15, 3, 2), saldo(31, 4, 4)]);
    expect(c.estado).toBe('CON_PROBLEMAS');
    expect(c.faltantes).toEqual([{ idProducto: 15, cantidad: 1 }]);
  });

  it('I-2: una dañada sin reponer deja la OC CON_PROBLEMAS', () => {
    const c = evaluarConformidad([saldo(31, 4, 4, 1)]);
    expect(c.estado).toBe('CON_PROBLEMAS');
    expect(c.faltantes).toEqual([{ idProducto: 31, cantidad: 1 }]);
    expect(c.danadas).toEqual([{ idProducto: 31, cantidad: 1 }]);
  });

  it('I-2: si el proveedor repone la dañada, la OC se completa sola', () => {
    // 4 recibidas (1 dañada) + 1 de reposición = 5 recibidas, 4 aptas
    const c = evaluarConformidad([saldo(31, 4, 5, 1)]);
    expect(c.estado).toBe('COMPLETADA');
    expect(c.danadas).toEqual([{ idProducto: 31, cantidad: 1 }]);
  });

  it('I-1: llegó de más (aptas > pedidas) → CON_PROBLEMAS', () => {
    const c = evaluarConformidad([saldo(21, 5, 7)]);
    expect(c.estado).toBe('CON_PROBLEMAS');
    expect(c.excesos).toEqual([{ idProducto: 21, cantidad: 2 }]);
  });

  it('llegó un producto que no está en la OC → CON_PROBLEMAS', () => {
    const c = evaluarConformidad([saldo(15, 3, 3)], [{ idProducto: 99, recibida: 2 }]);
    expect(c.estado).toBe('CON_PROBLEMAS');
    expect(c.noPedidos).toEqual([{ idProducto: 99, cantidad: 2 }]);
  });

  it('una OC sin líneas nunca queda COMPLETADA', () => {
    expect(evaluarConformidad([]).estado).toBe('CON_PROBLEMAS');
  });
});

describe('nuevoEstado', () => {
  const completa = evaluarConformidad([saldo(1, 2, 2)]);
  const parcial = evaluarConformidad([saldo(1, 2, 1)]);

  it.each([
    ['EMITIDA', completa, 'COMPLETADA'],
    ['EMITIDA', parcial, 'CON_PROBLEMAS'],
    ['CON_PROBLEMAS', completa, 'COMPLETADA'],
    ['CON_PROBLEMAS', parcial, null],
  ] as const)('%s + %p → %p', (actual, c, esperado) => {
    expect(nuevoEstado(actual, c)).toBe(esperado);
  });

  it.each(['BORRADOR', 'COMPLETADA', 'CANCELADA'] as const)(
    'una OC %s no cambia por recepciones',
    (actual) => {
      expect(nuevoEstado(actual, completa)).toBeNull();
      expect(nuevoEstado(actual, parcial)).toBeNull();
    },
  );
});

describe('comentarioConformidad', () => {
  it('describe faltantes, excesos, no pedidos y dañadas', () => {
    const c = evaluarConformidad(
      [saldo(1, 4, 3, 1), saldo(2, 2, 3)],
      [{ idProducto: 9, recibida: 1 }],
    );
    expect(comentarioConformidad(c, nombre)).toBe(
      'Recepción con diferencias en Logística: faltan 2 × P1; llegó de más 1 × P2; no pedido 1 × P9; dañadas 1 × P1',
    );
  });

  it('completa con reposición: lo informa', () => {
    const c = evaluarConformidad([saldo(1, 4, 5, 1)]);
    expect(comentarioConformidad(c, nombre)).toBe(
      'Recepción completa en Logística: dañadas (repuestas) 1 × P1',
    );
  });

  it('completa sin novedades', () => {
    expect(comentarioConformidad(evaluarConformidad([saldo(1, 2, 2)]), nombre)).toBe(
      'Recepción completa en Logística',
    );
  });

  it('nunca supera el largo de la columna del historial', () => {
    const muchas = Array.from({ length: 40 }, (_, i) => saldo(i, 10, 1));
    const texto = comentarioConformidad(evaluarConformidad(muchas), (id) => `Producto largo ${id}`);
    expect(texto.length).toBe(LARGO_COMENTARIO);
    expect(texto.endsWith('…')).toBe(true);
  });
});
