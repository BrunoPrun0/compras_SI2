// Funciones de órdenes de compra (contrato en docs/decisiones.md §5).
// Por defecto usa la API real. Con VITE_ORDENES_MOCK=true usa datos de ejemplo en memoria
// (ordenes.mock.ts) con la misma forma, para trabajar la pantalla sin backend.
import type {
  EstadoOc,
  LineaDisponible,
  OrdenDetalle,
  OrdenDocumento,
  OrdenEntrada,
  OrdenResumen,
  Paginado,
  ResultadoResolucion,
} from '../types/api';
import { pedir } from './cliente';
import * as mock from './ordenes.mock';

export interface FiltrosOrdenes {
  page?: number;
  pageSize?: number;
  estado?: EstadoOc | '';
  q?: string;
  idProveedor?: number;
  desde?: string;
  hasta?: string;
}

const real = {
  listarOrdenes: (f: FiltrosOrdenes = {}) =>
    pedir<Paginado<OrdenResumen>>('/ordenes', { query: { ...f } }),

  obtenerOrden: (id: number) => pedir<OrdenDetalle>(`/ordenes/${id}`),

  /** Documento imprimible de la OC (HU4.2): detalle + datos completos del proveedor. */
  obtenerDocumentoOrden: (id: number) => pedir<OrdenDocumento>(`/ordenes/${id}/documento`),

  /** Con `idOc` (OC en edición) también vienen sus propias líneas, con la cantidad solicitada. */
  listarLineasDisponibles: (idOc?: number) =>
    pedir<LineaDisponible[]>('/solicitudes/lineas-disponibles', { query: { idOc } }),

  crearOrden: (datos: OrdenEntrada) =>
    pedir<OrdenDetalle>('/ordenes', { metodo: 'POST', cuerpo: datos }),

  actualizarOrden: (id: number, datos: OrdenEntrada) =>
    pedir<OrdenDetalle>(`/ordenes/${id}`, { metodo: 'PATCH', cuerpo: datos }),

  emitirOrden: (id: number) =>
    pedir<OrdenDetalle>(`/ordenes/${id}/emitir`, { metodo: 'POST', cuerpo: {} }),

  cancelarOrden: (id: number, motivo: string) =>
    pedir<OrdenDetalle>(`/ordenes/${id}/cancelar`, { metodo: 'POST', cuerpo: { motivo } }),

  resolverOrden: (id: number, resultado: ResultadoResolucion, comentario: string) =>
    pedir<OrdenDetalle>(`/ordenes/${id}/resolver`, {
      metodo: 'POST',
      cuerpo: { resultado, comentario },
    }),
};

/** true mientras la pantalla muestra datos de ejemplo en vez de la API. */
export const ordenesSimuladas = import.meta.env.VITE_ORDENES_MOCK === 'true';

const fuente: typeof real = ordenesSimuladas ? mock : real;

export const {
  listarOrdenes,
  obtenerOrden,
  obtenerDocumentoOrden,
  listarLineasDisponibles,
  crearOrden,
  actualizarOrden,
  emitirOrden,
  cancelarOrden,
  resolverOrden,
} = fuente;
