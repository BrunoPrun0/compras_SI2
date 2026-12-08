import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryFailedError } from 'typeorm';
import type { Entorno } from '../../common/config';
import { HistorialService } from '../../historial/historial.service';
import { EstadoOc, OrdenCompra } from '../../ordenes/orden.entity';
import { ProductosInventarioService } from '../inventario/productos-inventario.service';
import {
  comentarioConformidad,
  ESTADOS_OC_RECEPCIONABLES,
  evaluarConformidad,
  nuevoEstado,
  ProductoNoPedido,
  SaldoProducto,
} from './recepcion.reglas';

export interface CambioOc {
  idOc: number;
  folio: string | null;
  estadoAnterior: EstadoOc;
  estadoNuevo: EstadoOc;
}

export interface ResumenSincronizacion {
  /** OC EMITIDA / CON_PROBLEMAS con al menos una recepción */
  revisadas: number;
  cambios: CambioOc[];
  errores: { idOc: number | null; mensaje: string }[];
}

/** Código de Postgres para "la relación no existe" (vista aún no creada). */
const TABLA_INEXISTENTE = '42P01';

/**
 * Sincroniza el estado de las OC con las recepciones que registra Logística (decisiones.md §1.1).
 * Logística no avisa: Compras lee su tabla cada RECEPCIONES_SYNC_MINUTOS y también a pedido
 * (POST /integracion/recepciones/sincronizar, solo ADMIN).
 *
 * El saldo por producto sale de compras.v_oc_recepcion_detalle, la MISMA vista que usa Logística
 * para limitar cada entrega: una sola fórmula para los dos módulos.
 * Cada OC se procesa en su propia transacción con la cabecera bloqueada (FOR UPDATE), así que
 * varias instancias del backend pueden sincronizar a la vez sin duplicar cambios.
 */
@Injectable()
export class RecepcionesService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Recepciones');
  private timer: NodeJS.Timeout | null = null;
  private enCurso: Promise<ResumenSincronizacion> | null = null;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly historial: HistorialService,
    private readonly productos: ProductosInventarioService,
    private readonly config: ConfigService<Entorno, true>,
  ) {}

  onApplicationBootstrap(): void {
    const minutos = this.config.get('RECEPCIONES_SYNC_MINUTOS', { infer: true });
    if (minutos === 0) {
      this.logger.warn('RECEPCIONES_SYNC_MINUTOS=0: sin sincronización automática');
      return;
    }
    this.logger.log(`Sincronización de recepciones cada ${minutos} min`);
    this.timer = setInterval(() => void this.sincronizar(), minutos * 60_000);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Si ya hay una sincronización en curso (timer o pedido manual), devuelve esa misma. */
  sincronizar(): Promise<ResumenSincronizacion> {
    this.enCurso ??= this.ejecutar().finally(() => (this.enCurso = null));
    return this.enCurso;
  }

  private async ejecutar(): Promise<ResumenSincronizacion> {
    const resumen: ResumenSincronizacion = { revisadas: 0, cambios: [], errores: [] };
    let ids: number[];
    try {
      const filas: { id_oc: number }[] = await this.ds.query(
        `SELECT id_oc FROM compras.v_oc_recepcion
         WHERE fecha_ultima_recepcion IS NOT NULL ORDER BY id_oc`,
      );
      ids = filas.map((f) => f.id_oc);
    } catch (e) {
      const mensaje =
        e instanceof QueryFailedError &&
        (e.driverError as { code?: string }).code === TABLA_INEXISTENTE
          ? 'Falta crear las vistas: ejecutar database/schema/04_vistas_logistica.sql'
          : (e as Error).message;
      this.logger.warn(`No se pudieron leer las recepciones: ${mensaje}`);
      resumen.errores.push({ idOc: null, mensaje });
      return resumen;
    }

    resumen.revisadas = ids.length;
    for (const idOc of ids) {
      try {
        const cambio = await this.ds.transaction((m) => this.sincronizarOc(m, idOc));
        if (cambio) resumen.cambios.push(cambio);
      } catch (e) {
        this.logger.error(`OC ${idOc}: ${(e as Error).message}`);
        resumen.errores.push({ idOc, mensaje: (e as Error).message });
      }
    }
    if (resumen.cambios.length) {
      const detalle = resumen.cambios
        .map((c) => `${c.folio ?? c.idOc} ${c.estadoAnterior}→${c.estadoNuevo}`)
        .join(', ');
      this.logger.log(`Recepciones: ${detalle}`);
    }
    return resumen;
  }

  /** Reevalúa una OC; si su estado cambia, lo actualiza y escribe el historial. */
  private async sincronizarOc(m: EntityManager, idOc: number): Promise<CambioOc | null> {
    const oc = await m
      .getRepository(OrdenCompra)
      .createQueryBuilder('o')
      .setLock('pessimistic_write')
      .where('o.id_oc = :idOc', { idOc })
      .getOne();
    // Pudo cambiar entre la lectura de candidatas y el bloqueo (otra instancia, cancelación…)
    if (!oc || !ESTADOS_OC_RECEPCIONABLES.includes(oc.estado)) return null;

    const [saldo, noPedidos, ultima] = await Promise.all([
      this.leerSaldo(m, idOc),
      this.leerNoPedidos(m, idOc),
      this.leerUltimaRecepcion(m, idOc),
    ]);
    if (!ultima) return null;

    const conformidad = evaluarConformidad(saldo, noPedidos);
    const estado = nuevoEstado(oc.estado, conformidad);
    if (!estado) return null;

    const ids = [...saldo.map((s) => s.idProducto), ...noPedidos.map((p) => p.idProducto)];
    const productos = await this.productos.porIds(ids, m);
    const nombre = (id: number) => {
      const p = productos.get(id);
      return p ? `${p.sku} ${p.nombre}` : `producto #${id}`;
    };

    await m.update(
      OrdenCompra,
      { idOc },
      estado === 'COMPLETADA'
        ? { estado, fechaRecepcionReal: ultima.dia }
        : { estado, fechaRecepcionReal: null },
    );
    // Autor del cambio: quien recibió la última entrega en el muelle (rrhh.empleado).
    await this.historial.registrar(m, {
      tipo: 'OC',
      idDocumento: idOc,
      estadoAnterior: oc.estado,
      estadoNuevo: estado,
      idEmpleado: ultima.idReceptor,
      comentario: comentarioConformidad(conformidad, nombre),
    });
    return { idOc, folio: oc.folio, estadoAnterior: oc.estado, estadoNuevo: estado };
  }

  private async leerSaldo(m: EntityManager, idOc: number): Promise<SaldoProducto[]> {
    const filas: {
      id_producto: number;
      cantidad_esperada: number;
      cantidad_recibida: number;
      cantidad_danada: number;
      cantidad_apta: number;
      cantidad_pendiente: number;
    }[] = await m.query(
      `SELECT id_producto, cantidad_esperada, cantidad_recibida, cantidad_danada,
              cantidad_apta, cantidad_pendiente
       FROM compras.v_oc_recepcion_detalle WHERE id_oc = $1`,
      [idOc],
    );
    return filas.map((f) => ({
      idProducto: f.id_producto,
      esperada: f.cantidad_esperada,
      recibida: f.cantidad_recibida,
      danada: f.cantidad_danada,
      apta: f.cantidad_apta,
      pendiente: f.cantidad_pendiente,
    }));
  }

  private async leerNoPedidos(m: EntityManager, idOc: number): Promise<ProductoNoPedido[]> {
    const filas: { id_producto: number; recibida: number }[] = await m.query(
      `SELECT rd.id_producto, SUM(rd.cantidad_recibida)::int AS recibida
       FROM logistica.log_recepcion r
       JOIN logistica.log_recepcion_detalle rd ON rd.recepcion_id = r.id
       WHERE r.id_oc = $1
         AND rd.id_producto NOT IN (SELECT d.id_producto FROM compras.compras_detalle d WHERE d.id_oc = $1)
       GROUP BY rd.id_producto`,
      [idOc],
    );
    return filas.map((f) => ({ idProducto: f.id_producto, recibida: f.recibida }));
  }

  /** Día (hora de Chile, de la vista) y receptor de la última recepción. */
  private async leerUltimaRecepcion(
    m: EntityManager,
    idOc: number,
  ): Promise<{ dia: string; idReceptor: number } | null> {
    const [fila]: { dia: string | null; id_empleado_receptor: number }[] = await m.query(
      `SELECT v.fecha_ultima_recepcion::text AS dia, r.id_empleado_receptor
       FROM compras.v_oc_recepcion v
       JOIN LATERAL (
         SELECT id_empleado_receptor FROM logistica.log_recepcion
         WHERE id_oc = v.id_oc ORDER BY fecha_recepcion DESC, id DESC LIMIT 1
       ) r ON true
       WHERE v.id_oc = $1`,
      [idOc],
    );
    return fila?.dia ? { dia: fila.dia, idReceptor: fila.id_empleado_receptor } : null;
  }
}
