import { ProductoDto } from '../../catalogo/producto.dto';

/** Una bodega donde el producto está bajo su stock mínimo. */
export class BodegaBajoMinimoDto {
  idBodega!: number;
  nombreBodega!: string;
  cantidadDisponible!: number;
  cantidadMinima!: number;
  /** Unidades que faltan para llegar al mínimo en esta bodega */
  deficit!: number;
  /** true si no queda stock disponible */
  esQuiebre!: boolean;
}

/** GET /integracion/stock-bajo-minimo: un producto bajo mínimo en al menos una bodega. */
export class AlertaStockDto {
  producto!: ProductoDto;
  /** Σ déficit de todas sus bodegas bajo mínimo */
  deficitTotal!: number;
  /** true si alguna bodega está en quiebre */
  esQuiebre!: boolean;
  /** Σ cantidades en OC EMITIDA (ya pedidas, aún no recibidas) */
  cantidadEnTransito!: number;
  /** max(deficitTotal − cantidadEnTransito, 0): lo que convendría pedir en una SC */
  cantidadSugerida!: number;
  bodegas!: BodegaBajoMinimoDto[];
}
