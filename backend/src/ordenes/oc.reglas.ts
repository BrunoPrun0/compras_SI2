import { ErrorDominio } from '../common/errores';
import type { EstadoProveedor } from '../proveedores/proveedor.entity';
import type { EstadoSc } from '../solicitudes/solicitud.entity';

export const IVA = 0.19;

export interface LineaOcEntrada {
  idScDetalle: number;
  cantidad: number;
  precioUnitario: number;
}

/** Lo que dice la BD de una línea de SC que se quiere poner en una OC. */
export interface RespaldoLinea {
  idScDetalle: number;
  idProducto: number;
  cantidadSolicitada: number;
  estadoSc: EstadoSc;
  folioSc: string;
  /** Folio de otra OC no cancelada que ya usa la línea (null si está libre) */
  folioOcActiva: string | null;
}

export interface Totales {
  subtotal: number;
  impuesto: number;
  total: number;
}

const redondear2 = (n: number) => Math.round(n * 100) / 100;

/** IVA 19 % calculado en servidor: impuesto = round(subtotal × 0,19), total = subtotal + impuesto. */
export function calcularTotales(lineas: { cantidad: number; precioUnitario: number }[]): Totales {
  const subtotal = redondear2(lineas.reduce((s, l) => s + l.cantidad * l.precioUnitario, 0));
  const impuesto = Math.round(subtotal * IVA);
  return { subtotal, impuesto, total: redondear2(subtotal + impuesto) };
}

/**
 * V7 y V8 sobre las líneas de una OC (al crear o editar). Lanza el primer error encontrado.
 * `respaldo`: líneas de SC encontradas en la BD, por idScDetalle.
 */
export function revisarLineas(
  lineas: LineaOcEntrada[],
  respaldo: Map<number, RespaldoLinea>,
): void {
  if (lineas.length === 0) {
    throw new ErrorDominio('OC_INCOMPLETA', 'La orden debe tener al menos una línea', {
      faltantes: ['lineas'],
    });
  }

  const vistas = new Set<number>();
  const repetidas = new Set<number>();
  for (const l of lineas) (vistas.has(l.idScDetalle) ? repetidas : vistas).add(l.idScDetalle);
  if (repetidas.size) {
    throw new ErrorDominio('VALIDACION', 'Una línea de solicitud aparece más de una vez', {
      lineasRepetidas: [...repetidas],
    });
  }

  for (const l of lineas) {
    const r = respaldo.get(l.idScDetalle);
    if (!r || r.estadoSc !== 'APROBADA') {
      throw new ErrorDominio(
        'OC_LINEA_SIN_RESPALDO',
        r
          ? `La línea ${l.idScDetalle} es de ${r.folioSc}, que está ${r.estadoSc}: solo se compran líneas de solicitudes aprobadas`
          : `La línea de solicitud ${l.idScDetalle} no existe`,
        { idScDetalle: l.idScDetalle, estadoSc: r?.estadoSc ?? null },
      );
    }
    if (r.folioOcActiva) {
      throw new ErrorDominio(
        'OC_LINEA_YA_USADA',
        `La línea ${l.idScDetalle} de ${r.folioSc} ya está en ${r.folioOcActiva}`,
        { idScDetalle: l.idScDetalle, folioOc: r.folioOcActiva },
      );
    }
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1 || l.cantidad > r.cantidadSolicitada) {
      throw new ErrorDominio(
        'OC_CANTIDAD_INVALIDA',
        `La cantidad de la línea ${l.idScDetalle} (${r.folioSc}) debe estar entre 1 y ${r.cantidadSolicitada}`,
        { idScDetalle: l.idScDetalle, cantidad: l.cantidad, maximo: r.cantidadSolicitada },
      );
    }
    if (!Number.isFinite(l.precioUnitario) || l.precioUnitario <= 0) {
      throw new ErrorDominio(
        'OC_PRECIO_INVALIDO',
        `El precio unitario de la línea ${l.idScDetalle} (${r.folioSc}) debe ser mayor a 0`,
        { idScDetalle: l.idScDetalle, precioUnitario: l.precioUnitario },
      );
    }
  }
}

export interface DatosEmision {
  razonSocial: string;
  estadoProveedor: EstadoProveedor;
  cantidadLineas: number;
  fechaEntregaEsperada: string | null;
  /** Hoy en Chile, "AAAA-MM-DD" */
  hoy: string;
  /** Productos de la OC que Inventario dio de baja (o que ya no existen en su catálogo) */
  productosInactivos: { idProducto: number; nombre: string }[];
}

/**
 * V9: proveedor ACTIVO, ≥ 1 línea, productos activos y fecha comprometida ≥ fecha de emisión (hoy).
 * Productos activos: Inventario rechaza (404) la recepción de un producto inactivo, así que una OC
 * emitida con uno no se podría recibir (acuerdo con Inventario, 06/12/2026).
 */
export function revisarEmision(d: DatosEmision): void {
  if (d.estadoProveedor !== 'ACTIVO') {
    throw new ErrorDominio(
      'OC_PROVEEDOR_INACTIVO',
      `${d.razonSocial} está inactivo. Cambia el proveedor o reactívalo antes de emitir`,
    );
  }
  if (d.productosInactivos.length) {
    throw new ErrorDominio(
      'OC_INCOMPLETA',
      `La orden no se puede emitir: Inventario dio de baja ${d.productosInactivos
        .map((p) => p.nombre)
        .join(', ')}. Quita esas líneas de la orden`,
      { productosInactivos: d.productosInactivos.map((p) => p.idProducto) },
    );
  }
  const faltantes: string[] = [];
  if (d.cantidadLineas === 0) faltantes.push('lineas');
  if (!d.fechaEntregaEsperada) faltantes.push('fechaEntregaEsperada');
  if (faltantes.length) {
    throw new ErrorDominio(
      'OC_INCOMPLETA',
      `La orden no se puede emitir: ${faltantes
        .map((f) => (f === 'lineas' ? 'no tiene líneas' : 'falta la fecha de entrega comprometida'))
        .join(', ')}`,
      { faltantes },
    );
  }
  if (d.fechaEntregaEsperada! < d.hoy) {
    throw new ErrorDominio(
      'OC_INCOMPLETA',
      'La fecha de entrega comprometida debe ser hoy o posterior',
      { fechaEntregaEsperada: d.fechaEntregaEsperada, hoy: d.hoy },
    );
  }
}
