/**
 * Fragmentos SQL compartidos entre SC y OC.
 *
 * Una línea de SC está "en una OC activa" si alguna línea de OC no cancelada la usa (V7).
 * Las OC en BORRADOR cuentan: el borrador ya reserva la línea.
 */
export function sqlLineaEnOcActiva(aliasLineaSc: string, excluirOcParam?: string): string {
  const excluir = excluirOcParam ? ` AND o.id_oc <> :${excluirOcParam}` : '';
  return `EXISTS (
    SELECT 1 FROM compras.compras_detalle od
    JOIN compras.compras_oc o ON o.id_oc = od.id_oc
    WHERE od.id_sc_detalle = ${aliasLineaSc}.id_sc_detalle AND o.estado <> 'CANCELADA'${excluir})`;
}
