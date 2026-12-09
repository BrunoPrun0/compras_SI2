import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { noEncontrado } from '../../common/errores';
import { aFechaHora } from '../../common/fechas';
import { OrdenFinanzasDto } from './finanzas.dto';

interface FilaOrden {
  id_oc: number;
  folio: string;
  estado: string;
  id_proveedor: number;
  rut_nit: string;
  razon_social: string;
  subtotal: string;
  impuesto: string;
  total: string;
  /** timestamptz: fecha_emision se guarda en UTC sin zona y se le pone la zona en el SQL */
  fecha_emision: Date | null;
  fecha_recepcion_real: string | null;
}

// Las BORRADOR no se exponen: todavía no son un compromiso con el proveedor.
const SQL_BASE = `
  SELECT o.id_oc, o.folio, o.estado, o.id_proveedor, p.rut_nit, p.razon_social,
         o.subtotal, o.impuesto, o.total,
         o.fecha_emision AT TIME ZONE 'UTC' AS fecha_emision,
         o.fecha_recepcion_real::text AS fecha_recepcion_real
  FROM compras.compras_oc o
  JOIN compras.compras_proveedor p ON p.id_proveedor = o.id_proveedor
  WHERE o.estado <> 'BORRADOR'`;

/** Lectura de OC para Finanzas (cuentas por pagar). Solo lectura. */
@Injectable()
export class FinanzasService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async listar(habilitada?: boolean): Promise<OrdenFinanzasDto[]> {
    const filtro =
      habilitada === undefined
        ? ''
        : habilitada
          ? ` AND o.estado = 'COMPLETADA'`
          : ` AND o.estado <> 'COMPLETADA'`;
    const filas: FilaOrden[] = await this.ds.query(`${SQL_BASE}${filtro} ORDER BY o.id_oc`);
    return filas.map(aDto);
  }

  async detalle(idOc: number): Promise<OrdenFinanzasDto> {
    const [fila]: FilaOrden[] = await this.ds.query(`${SQL_BASE} AND o.id_oc = $1`, [idOc]);
    if (!fila) throw noEncontrado('Orden de compra', idOc);
    return aDto(fila);
  }
}

const aDto = (f: FilaOrden): OrdenFinanzasDto => ({
  id_oc: f.id_oc,
  folio: f.folio,
  estado: f.estado,
  habilitada_pago: f.estado === 'COMPLETADA',
  id_proveedor: f.id_proveedor,
  rut_proveedor: f.rut_nit,
  razon_social: f.razon_social,
  subtotal: Number(f.subtotal),
  impuesto: Number(f.impuesto),
  monto_total: Number(f.total),
  moneda: 'CLP',
  fecha_emision: aFechaHora(f.fecha_emision),
  fecha_recepcion_real: f.fecha_recepcion_real,
});
