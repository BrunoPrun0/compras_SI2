import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { EmpleadoRefDto } from '../auth/empleado.dto';
import { ProductoDto } from '../catalogo/producto.dto';
import { PaginacionQuery, REGEX_FECHA } from '../common/paginacion.dto';
import { recortar } from '../common/transformar';
import { HistorialItemDto } from '../historial/historial.dto';
import { ProveedorDto } from '../proveedores/proveedor.dto';
import { ESTADOS_OC, EstadoOc } from './orden.entity';

// ---------- Respuestas (docs/decisiones.md §5.1) ----------

export class ProveedorRefDto {
  idProveedor!: number;
  rutNit!: string;
  razonSocial!: string;
}

export class LineaOcDto {
  idDetalle!: number;
  /** Línea de SC que respalda esta línea (V7) */
  idScDetalle!: number;
  folioSc!: string;
  producto!: ProductoDto;
  cantidad!: number;
  precioUnitario!: number;
  subtotalLinea!: number;
}

export class OrdenResumenDto {
  idOc!: number;
  folio!: string;
  proveedor!: ProveedorRefDto;
  comprador!: EmpleadoRefDto;
  estado!: EstadoOc;
  /** FechaHora ISO 8601 con zona */
  fechaCreacion!: string;
  fechaEmision!: string | null;
  /** Fecha AAAA-MM-DD */
  fechaEntregaEsperada!: string | null;
  total!: number;
}

export class OrdenDetalleDto extends OrdenResumenDto {
  lineas!: LineaOcDto[];
  subtotal!: number;
  impuesto!: number;
  /** Fecha AAAA-MM-DD */
  fechaRecepcionReal!: string | null;
  motivoCancelacion!: string | null;
  historial!: HistorialItemDto[];
}

/** GET /ordenes/:id/documento (HU4.2): el detalle con los datos completos del proveedor. */
export class OrdenDocumentoDto extends OrdenDetalleDto {
  declare proveedor: ProveedorDto;
}

export class OrdenPaginadoDto {
  items!: OrdenResumenDto[];
  total!: number;
  page!: number;
  pageSize!: number;
}

// ---------- Entradas ----------

export class LineaOcEntradaDto {
  /** Línea de SC APROBADA que respalda la línea (V7) */
  @IsInt()
  @Min(1)
  idScDetalle!: number;

  /** Unidades, entero entre 1 y lo solicitado en la SC (V8, se valida en el servicio) */
  @IsInt()
  cantidad!: number;

  /** CLP, mayor a 0 (V8, se valida en el servicio) */
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  precioUnitario!: number;
}

export class CrearOrdenDto {
  @IsInt()
  @Min(1)
  idProveedor!: number;

  /** Fecha comprometida AAAA-MM-DD. Puede faltar en BORRADOR; se exige al emitir (V9) */
  @IsOptional()
  @Matches(REGEX_FECHA, { message: 'fechaEntregaEsperada debe tener formato AAAA-MM-DD' })
  fechaEntregaEsperada?: string | null;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LineaOcEntradaDto)
  lineas!: LineaOcEntradaDto[];
}

export class ActualizarOrdenDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  idProveedor?: number;

  /** null la borra */
  @IsOptional()
  @Matches(REGEX_FECHA, { message: 'fechaEntregaEsperada debe tener formato AAAA-MM-DD' })
  fechaEntregaEsperada?: string | null;

  /** Si viene, reemplaza el conjunto completo de líneas */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LineaOcEntradaDto)
  lineas?: LineaOcEntradaDto[];
}

export class CancelarOrdenDto {
  /** Obligatorio */
  @Transform(recortar)
  @IsString({ message: 'Indica el motivo de la cancelación' })
  @MaxLength(300)
  motivo!: string;
}

export const RESULTADOS_RESOLUCION = ['COMPLETADA', 'CANCELADA'] as const;
export type ResultadoResolucion = (typeof RESULTADOS_RESOLUCION)[number];

export class ResolverOrdenDto {
  /** COMPLETADA: se acepta lo recibido. CANCELADA: se cancela lo que falta */
  @IsIn(RESULTADOS_RESOLUCION)
  resultado!: ResultadoResolucion;

  /** Solución acordada con el proveedor (obligatoria) */
  @Transform(recortar)
  @IsString({ message: 'Explica la solución acordada con el proveedor' })
  @MaxLength(300)
  comentario!: string;
}

export class ListarOrdenesQuery extends PaginacionQuery {
  @IsOptional()
  @IsIn(ESTADOS_OC)
  estado?: EstadoOc;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  idProveedor?: number;

  /** Fecha de creación desde AAAA-MM-DD (inclusive, hora de Chile) */
  @IsOptional()
  @Matches(REGEX_FECHA, { message: 'desde debe tener formato AAAA-MM-DD' })
  desde?: string;

  /** Fecha de creación hasta AAAA-MM-DD (inclusive, hora de Chile) */
  @IsOptional()
  @Matches(REGEX_FECHA, { message: 'hasta debe tener formato AAAA-MM-DD' })
  hasta?: string;

  /** Busca en folio o razón social del proveedor */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
