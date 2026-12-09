import { ErrorDominio } from '../common/errores';
import {
  calcularTotales,
  DatosEmision,
  LineaOcEntrada,
  RespaldoLinea,
  revisarEmision,
  revisarLineas,
} from './oc.reglas';

const codigo = (fn: () => unknown): string | null => {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ErrorDominio ? e.codigo : 'OTRO';
  }
};

const respaldo = (r: Partial<RespaldoLinea> & { idScDetalle: number }): RespaldoLinea => ({
  idProducto: 1,
  cantidadSolicitada: 10,
  estadoSc: 'APROBADA',
  folioSc: 'SC-2026-00001',
  folioOcActiva: null,
  ...r,
});

const mapa = (...rs: RespaldoLinea[]) => new Map(rs.map((r) => [r.idScDetalle, r]));
const linea = (idScDetalle: number, cantidad = 5, precioUnitario = 1000): LineaOcEntrada => ({
  idScDetalle,
  cantidad,
  precioUnitario,
});

describe('Totales de la OC (IVA 19 %)', () => {
  it('subtotal, impuesto redondeado y total', () => {
    expect(
      calcularTotales([
        { cantidad: 10, precioUnitario: 58000 },
        { cantidad: 6, precioUnitario: 62000 },
      ]),
    ).toEqual({ subtotal: 952000, impuesto: 180880, total: 1132880 });
  });

  it('el IVA se redondea al peso', () => {
    // 1.005 × 0,19 = 190,95 → 191
    expect(calcularTotales([{ cantidad: 1, precioUnitario: 1005 }])).toEqual({
      subtotal: 1005,
      impuesto: 191,
      total: 1196,
    });
  });

  it('sin líneas, todo en 0', () => {
    expect(calcularTotales([])).toEqual({ subtotal: 0, impuesto: 0, total: 0 });
  });
});

describe('V7 y V8: líneas de la OC', () => {
  const base = mapa(respaldo({ idScDetalle: 1 }), respaldo({ idScDetalle: 2, idProducto: 2 }));

  it('líneas válidas de dos SC distintas', () => {
    const dos = mapa(
      respaldo({ idScDetalle: 1 }),
      respaldo({ idScDetalle: 7, folioSc: 'SC-2026-00002' }),
    );
    expect(codigo(() => revisarLineas([linea(1), linea(7)], dos))).toBeNull();
  });

  it('sin líneas → OC_INCOMPLETA', () => {
    expect(codigo(() => revisarLineas([], base))).toBe('OC_INCOMPLETA');
  });

  it('línea repetida → VALIDACION', () => {
    expect(codigo(() => revisarLineas([linea(1), linea(1)], base))).toBe('VALIDACION');
  });

  it('línea inexistente → OC_LINEA_SIN_RESPALDO', () => {
    expect(codigo(() => revisarLineas([linea(99)], base))).toBe('OC_LINEA_SIN_RESPALDO');
  });

  it.each(['BORRADOR', 'PENDIENTE', 'RECHAZADA', 'ANULADA'] as const)(
    'línea de SC %s → OC_LINEA_SIN_RESPALDO',
    (estadoSc) => {
      const r = mapa(respaldo({ idScDetalle: 1, estadoSc }));
      expect(codigo(() => revisarLineas([linea(1)], r))).toBe('OC_LINEA_SIN_RESPALDO');
    },
  );

  it('línea en otra OC activa → OC_LINEA_YA_USADA', () => {
    const r = mapa(respaldo({ idScDetalle: 1, folioOcActiva: 'OC-2026-00004' }));
    expect(codigo(() => revisarLineas([linea(1)], r))).toBe('OC_LINEA_YA_USADA');
  });

  it.each([0, -1, 11, 2.5])('cantidad %p (solicitado 10) → OC_CANTIDAD_INVALIDA', (cantidad) => {
    expect(codigo(() => revisarLineas([linea(1, cantidad)], base))).toBe('OC_CANTIDAD_INVALIDA');
  });

  it('cantidad menor o igual a lo solicitado es válida', () => {
    expect(codigo(() => revisarLineas([linea(1, 1), linea(2, 10)], base))).toBeNull();
  });

  it.each([0, -100, Number.NaN])('precio %p → OC_PRECIO_INVALIDO', (precio) => {
    expect(codigo(() => revisarLineas([linea(1, 5, precio)], base))).toBe('OC_PRECIO_INVALIDO');
  });
});

describe('V9: emitir la OC', () => {
  const ok: DatosEmision = {
    razonSocial: 'Proveedor SpA',
    estadoProveedor: 'ACTIVO',
    cantidadLineas: 2,
    fechaEntregaEsperada: '2026-12-20',
    hoy: '2026-12-08',
    productosInactivos: [],
  };

  it('producto dado de baja por Inventario → OC_INCOMPLETA con sus ids', () => {
    const emitir = () =>
      revisarEmision({ ...ok, productosInactivos: [{ idProducto: 31, nombre: 'Set 31' }] });
    expect(codigo(emitir)).toBe('OC_INCOMPLETA');
    expect(emitir).toThrow(
      expect.objectContaining({ detalles: { productosInactivos: [31] } }) as unknown as Error,
    );
  });

  it('completa → sin error', () => {
    expect(codigo(() => revisarEmision(ok))).toBeNull();
  });

  it('entrega comprometida para hoy es válida', () => {
    expect(codigo(() => revisarEmision({ ...ok, fechaEntregaEsperada: '2026-12-08' }))).toBeNull();
  });

  it('proveedor inactivo → OC_PROVEEDOR_INACTIVO', () => {
    expect(codigo(() => revisarEmision({ ...ok, estadoProveedor: 'INACTIVO' }))).toBe(
      'OC_PROVEEDOR_INACTIVO',
    );
  });

  it('sin líneas o sin fecha → OC_INCOMPLETA', () => {
    expect(codigo(() => revisarEmision({ ...ok, cantidadLineas: 0 }))).toBe('OC_INCOMPLETA');
    expect(codigo(() => revisarEmision({ ...ok, fechaEntregaEsperada: null }))).toBe(
      'OC_INCOMPLETA',
    );
  });

  it('fecha anterior a hoy → OC_INCOMPLETA', () => {
    expect(codigo(() => revisarEmision({ ...ok, fechaEntregaEsperada: '2026-12-07' }))).toBe(
      'OC_INCOMPLETA',
    );
  });
});
