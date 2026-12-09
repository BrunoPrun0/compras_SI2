import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AlertaStockDto, BodegaBajoMinimoDto } from './alerta-stock.dto';
import { ProductosInventarioService } from './productos-inventario.service';

interface FilaBajoMinimo {
  id_producto: number;
  id_bodega: number;
  nombre_bodega: string;
  cantidad_disponible: number | string;
  cantidad_minima: number | string;
  deficit_unidades: number | string;
  es_quiebre: boolean;
}

/**
 * Alerta de stock bajo mínimo. SOLO LECTURA de la vista `inventario.v_kpi_stock_bajo_bodega`,
 * contrato acordado con Inventario (una fila por producto activo y bodega bajo su mínimo).
 */
@Injectable()
export class StockInventarioService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly productos: ProductosInventarioService,
  ) {}

  /** Productos bajo mínimo, primero los que tienen quiebre y luego por mayor déficit. */
  async alertas(): Promise<AlertaStockDto[]> {
    const filas: FilaBajoMinimo[] = await this.ds.query(
      `SELECT id_producto, id_bodega, nombre_bodega, cantidad_disponible, cantidad_minima,
              deficit_unidades, es_quiebre
       FROM inventario.v_kpi_stock_bajo_bodega
       ORDER BY id_producto, id_bodega`,
    );
    if (filas.length === 0) return [];

    const bodegas = new Map<number, BodegaBajoMinimoDto[]>();
    for (const f of filas) {
      const lista = bodegas.get(f.id_producto) ?? [];
      lista.push({
        idBodega: f.id_bodega,
        nombreBodega: f.nombre_bodega,
        cantidadDisponible: Number(f.cantidad_disponible),
        cantidadMinima: Number(f.cantidad_minima),
        deficit: Number(f.deficit_unidades),
        esQuiebre: f.es_quiebre,
      });
      bodegas.set(f.id_producto, lista);
    }

    const ids = [...bodegas.keys()];
    const [productos, transito] = await Promise.all([
      this.productos.porIds(ids),
      this.transito(ids),
    ]);

    const alertas: AlertaStockDto[] = [];
    for (const [idProducto, lista] of bodegas) {
      const producto = productos.get(idProducto);
      if (!producto) continue; // la vista ya filtra activos; por si el maestro cambia entre consultas
      const deficitTotal = lista.reduce((s, b) => s + b.deficit, 0);
      const cantidadEnTransito = transito.get(idProducto) ?? 0;
      alertas.push({
        producto,
        deficitTotal,
        esQuiebre: lista.some((b) => b.esQuiebre),
        cantidadEnTransito,
        cantidadSugerida: Math.max(deficitTotal - cantidadEnTransito, 0),
        bodegas: lista,
      });
    }
    return alertas.sort(
      (a, b) => Number(b.esQuiebre) - Number(a.esQuiebre) || b.deficitTotal - a.deficitTotal,
    );
  }

  /** Unidades en OC EMITIDA por producto (pedidas al proveedor, aún no recibidas). */
  private async transito(ids: number[]): Promise<Map<number, number>> {
    const filas: { id_producto: number; cantidad: number }[] = await this.ds.query(
      `SELECT d.id_producto, SUM(d.cantidad)::int AS cantidad
       FROM compras.compras_detalle d
       JOIN compras.compras_oc o ON o.id_oc = d.id_oc
       WHERE o.estado = 'EMITIDA' AND d.id_producto = ANY($1::int[])
       GROUP BY d.id_producto`,
      [ids],
    );
    return new Map(filas.map((f) => [f.id_producto, f.cantidad]));
  }
}
