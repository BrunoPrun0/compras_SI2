import type { EstadoOc } from '../../ordenes/orden.entity';

/**
 * Conformidad de una OC según sus recepciones en Logística (docs/decisiones.md §1.1,
 * docs/auditoria-logistica.md P1). Funciones puras: el sincronizador les pasa lo que lee de
 * compras.v_oc_recepcion_detalle (saldo por producto) y de logistica.log_recepcion_detalle.
 */

/** Una fila de compras.v_oc_recepcion_detalle: todas las recepciones de la OC sumadas. */
export interface SaldoProducto {
  idProducto: number;
  esperada: number;
  recibida: number;
  danada: number;
  /** recibida − dañada */
  apta: number;
  /** max(esperada − apta, 0) */
  pendiente: number;
}

/** Producto que llegó y no está en la OC (Logística debería impedirlo; se verifica igual). */
export interface ProductoNoPedido {
  idProducto: number;
  recibida: number;
}

export interface CantidadProducto {
  idProducto: number;
  cantidad: number;
}

export interface Conformidad {
  /** COMPLETADA: todo lo pedido llegó apto y no llegó nada de más. Si no, CON_PROBLEMAS. */
  estado: Extract<EstadoOc, 'COMPLETADA' | 'CON_PROBLEMAS'>;
  faltantes: CantidadProducto[];
  excesos: CantidadProducto[];
  noPedidos: CantidadProducto[];
  /** Unidades dañadas (informativo: si se repusieron, no impiden completar). */
  danadas: CantidadProducto[];
}

/** Estados de OC que todavía reciben mercadería y que el sincronizador reevalúa. */
export const ESTADOS_OC_RECEPCIONABLES: readonly EstadoOc[] = ['EMITIDA', 'CON_PROBLEMAS'];

export function evaluarConformidad(
  saldo: readonly SaldoProducto[],
  noPedidos: readonly ProductoNoPedido[] = [],
): Conformidad {
  const faltantes = saldo
    .filter((s) => s.pendiente > 0)
    .map((s) => ({ idProducto: s.idProducto, cantidad: s.pendiente }));
  const excesos = saldo
    .filter((s) => s.apta > s.esperada)
    .map((s) => ({ idProducto: s.idProducto, cantidad: s.apta - s.esperada }));
  const extra = noPedidos
    .filter((p) => p.recibida > 0)
    .map((p) => ({ idProducto: p.idProducto, cantidad: p.recibida }));
  const danadas = saldo
    .filter((s) => s.danada > 0)
    .map((s) => ({ idProducto: s.idProducto, cantidad: s.danada }));

  const conforme = saldo.length > 0 && !faltantes.length && !excesos.length && !extra.length;
  return {
    estado: conforme ? 'COMPLETADA' : 'CON_PROBLEMAS',
    faltantes,
    excesos,
    noPedidos: extra,
    danadas,
  };
}

/** Estado al que pasa la OC, o null si no cambia (solo se escribe historial cuando cambia). */
export function nuevoEstado(actual: EstadoOc, conformidad: Conformidad): EstadoOc | null {
  if (!ESTADOS_OC_RECEPCIONABLES.includes(actual)) return null;
  return conformidad.estado === actual ? null : conformidad.estado;
}

/** Largo máximo de compras_historial_estado.comentario. */
export const LARGO_COMENTARIO = 300;

/** Comentario del historial con las diferencias, en ≤ 300 caracteres. */
export function comentarioConformidad(
  c: Conformidad,
  nombre: (idProducto: number) => string,
): string {
  const lista = (items: CantidadProducto[]) =>
    items.map((i) => `${i.cantidad} × ${nombre(i.idProducto)}`).join(', ');

  const partes: string[] = [];
  if (c.faltantes.length) partes.push(`faltan ${lista(c.faltantes)}`);
  if (c.excesos.length) partes.push(`llegó de más ${lista(c.excesos)}`);
  if (c.noPedidos.length) partes.push(`no pedido ${lista(c.noPedidos)}`);
  if (c.danadas.length) {
    partes.push(
      `${c.estado === 'COMPLETADA' ? 'dañadas (repuestas)' : 'dañadas'} ${lista(c.danadas)}`,
    );
  }

  const texto =
    c.estado === 'COMPLETADA'
      ? `Recepción completa en Logística${partes.length ? `: ${partes.join('; ')}` : ''}`
      : `Recepción con diferencias en Logística: ${partes.join('; ') || 'sin líneas recibidas'}`;
  return texto.length <= LARGO_COMENTARIO ? texto : `${texto.slice(0, LARGO_COMENTARIO - 1)}…`;
}
