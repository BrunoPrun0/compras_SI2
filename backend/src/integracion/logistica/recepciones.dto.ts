import { ApiProperty } from '@nestjs/swagger';
import { ESTADOS_OC, EstadoOc } from '../../ordenes/orden.entity';

export class CambioOcDto {
  idOc!: number;
  folio!: string | null;
  @ApiProperty({ enum: ESTADOS_OC })
  estadoAnterior!: EstadoOc;
  @ApiProperty({ enum: ESTADOS_OC })
  estadoNuevo!: EstadoOc;
}

export class ErrorSincronizacionDto {
  /** null: el error no es de una OC (p. ej. faltan las vistas) */
  idOc!: number | null;
  mensaje!: string;
}

export class ResumenSincronizacionDto {
  /** OC EMITIDA / CON_PROBLEMAS con al menos una recepción */
  revisadas!: number;
  cambios!: CambioOcDto[];
  errores!: ErrorSincronizacionDto[];
}
