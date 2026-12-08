import { Maquina } from '../common/maquina-estados';
import type { EstadoOc } from './orden.entity';

export type AccionOc =
  'editar' | 'emitir' | 'cancelar' | 'resolverCompletada' | 'resolverCancelada';

/**
 * Máquina de estados de la OC (docs/decisiones.md §2). Cualquier COMPRADOR opera cualquier OC
 * (el contrato no restringe por dueño); el historial registra quién hizo cada acción.
 * `editar` no cambia el estado ni escribe historial; fuera de BORRADOR responde OC_INMUTABLE (V10).
 * Las transiciones por recepción (EMITIDA/CON_PROBLEMAS → COMPLETADA/CON_PROBLEMAS) las hará la
 * integración con Logística.
 */
export const MAQUINA_OC: Maquina<AccionOc, EstadoOc> = {
  editar: {
    desde: ['BORRADOR'],
    hacia: 'BORRADOR',
    roles: ['COMPRADOR'],
    codigoEstado: 'OC_INMUTABLE',
  },
  emitir: { desde: ['BORRADOR'], hacia: 'EMITIDA', roles: ['COMPRADOR'] },
  cancelar: { desde: ['BORRADOR', 'EMITIDA'], hacia: 'CANCELADA', roles: ['COMPRADOR', 'ADMIN'] },
  resolverCompletada: {
    desde: ['CON_PROBLEMAS'],
    hacia: 'COMPLETADA',
    roles: ['COMPRADOR'],
    etiqueta: 'resolver',
  },
  resolverCancelada: {
    desde: ['CON_PROBLEMAS'],
    hacia: 'CANCELADA',
    roles: ['COMPRADOR'],
    etiqueta: 'resolver',
  },
};
