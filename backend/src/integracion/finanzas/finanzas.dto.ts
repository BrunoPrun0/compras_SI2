import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

/**
 * Contrato acordado con Finanzas (09/12/2026), en snake_case como lo propusieron.
 * Una OC = una cuenta por pagar por su total; la deuda nace cuando la OC queda COMPLETADA.
 */
export class OrdenFinanzasDto {
  id_oc!: number;
  /** OC-AAAA-NNNNN */
  folio!: string;
  /** EMITIDA | COMPLETADA | CON_PROBLEMAS | CANCELADA (las BORRADOR no se exponen) */
  estado!: string;
  /** true solo si estado = COMPLETADA: Finanzas puede generar la cuenta por pagar */
  habilitada_pago!: boolean;
  id_proveedor!: number;
  rut_proveedor!: string;
  razon_social!: string;
  subtotal!: number;
  impuesto!: number;
  /** CLP con IVA, sin decimales */
  monto_total!: number;
  moneda!: 'CLP';
  /** ISO 8601 con zona (hora de Chile) */
  fecha_emision!: string | null;
  /** AAAA-MM-DD: día de la última recepción (hora de Chile) */
  fecha_recepcion_real!: string | null;
}

export class ListarOrdenesFinanzasQuery {
  /** true: solo OC COMPLETADA (habilitadas para pago); false: las demás; sin valor: todas */
  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  habilitada?: boolean;
}
