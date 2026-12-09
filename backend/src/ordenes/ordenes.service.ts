import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, QueryFailedError } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { EmpleadosRepository } from '../auth/empleados.repository';
import { UsuarioAutenticado } from '../auth/roles';
import { ProductoDto } from '../catalogo/producto.dto';
import { patronContiene } from '../common/busqueda';
import { ErrorDominio, noEncontrado } from '../common/errores';
import {
  aFechaHora,
  esFechaReal,
  fechaLocal,
  sqlFinDiaLocal,
  sqlInicioDiaLocal,
  ZONA_SISTEMA,
} from '../common/fechas';
import { generarFolio } from '../common/folios';
import { validarTransicion } from '../common/maquina-estados';
import { Paginado, saltar } from '../common/paginacion.dto';
import { HistorialService } from '../historial/historial.service';
import { ProductosInventarioService } from '../integracion/inventario/productos-inventario.service';
import { Proveedor } from '../proveedores/proveedor.entity';
import { SolicitudDetalle } from '../solicitudes/solicitud.entity';
import { AccionOc, MAQUINA_OC } from './oc.maquina';
import {
  calcularTotales,
  LineaOcEntrada,
  RespaldoLinea,
  revisarEmision,
  revisarLineas,
} from './oc.reglas';
import {
  ActualizarOrdenDto,
  CancelarOrdenDto,
  CrearOrdenDto,
  ListarOrdenesQuery,
  OrdenDetalleDto,
  OrdenDocumentoDto,
  OrdenResumenDto,
  ProveedorRefDto,
  ResolverOrdenDto,
} from './orden.dto';
import { EstadoOc, OrdenCompra, OrdenDetalle } from './orden.entity';

interface FilaRespaldo {
  id_sc_detalle: number;
  id_producto: number;
  cantidad: number;
  estado_sc: RespaldoLinea['estadoSc'];
  folio_sc: string | null;
  folio_oc_activa: string | null;
}

@Injectable()
export class OrdenesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly productos: ProductosInventarioService,
    private readonly empleados: EmpleadosRepository,
    private readonly historial: HistorialService,
  ) {}

  // ---------- Consultas ----------

  async listar(q: ListarOrdenesQuery): Promise<Paginado<OrdenResumenDto>> {
    const qb = this.ds
      .getRepository(OrdenCompra)
      .createQueryBuilder('o')
      .innerJoin(Proveedor, 'p', 'p.id_proveedor = o.id_proveedor');

    if (q.estado) qb.andWhere('o.estado = :estado', { estado: q.estado });
    if (q.idProveedor !== undefined)
      qb.andWhere('o.id_proveedor = :idProveedor', { idProveedor: q.idProveedor });
    if (q.desde)
      qb.andWhere(`o.fecha_creacion >= ${sqlInicioDiaLocal('desde')}`, { desde: q.desde });
    if (q.hasta) qb.andWhere(`o.fecha_creacion < ${sqlFinDiaLocal('hasta')}`, { hasta: q.hasta });
    if (q.q?.trim())
      qb.andWhere('(o.folio ILIKE :q OR p.razon_social ILIKE :q)', {
        q: patronContiene(q.q.trim()),
      });

    const [filas, total] = await qb
      .orderBy('o.fecha_creacion', 'DESC')
      .addOrderBy('o.id_oc', 'DESC')
      .skip(saltar(q))
      .take(q.pageSize)
      .getManyAndCount();

    const [proveedores, empleados] = await Promise.all([
      this.proveedoresPorIds(
        this.ds.manager,
        filas.map((o) => o.idProveedor),
      ),
      this.empleados.porIds(filas.map((o) => o.idEmpleado)),
    ]);
    return {
      items: filas.map((o) =>
        this.aResumen(o, proveedores.get(o.idProveedor)!, empleados.get(o.idEmpleado)!),
      ),
      total,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  async detalle(id: number): Promise<OrdenDetalleDto> {
    const oc = await this.ds.getRepository(OrdenCompra).findOneBy({ idOc: id });
    if (!oc) throw noEncontrado('Orden de compra', id);
    return this.armarDetalle(this.ds.manager, oc);
  }

  /** Datos del documento imprimible de la OC (HU4.2): detalle + proveedor completo. */
  async documento(id: number): Promise<OrdenDocumentoDto> {
    const detalle = await this.detalle(id);
    const p = await this.ds
      .getRepository(Proveedor)
      .findOneByOrFail({ idProveedor: detalle.proveedor.idProveedor });
    return {
      ...detalle,
      proveedor: {
        idProveedor: p.idProveedor,
        rutNit: p.rutNit,
        razonSocial: p.razonSocial,
        email: p.email,
        telefono: p.telefono,
        direccion: p.direccion,
        estado: p.estado,
      },
    };
  }

  // ---------- Comandos ----------

  /** Crea la OC en BORRADOR (V7, V8). Las líneas quedan reservadas para esta OC. */
  async crear(dto: CrearOrdenDto, usuario: UsuarioAutenticado): Promise<OrdenDetalleDto> {
    this.validarFecha(dto.fechaEntregaEsperada);

    const id = await this.ds.transaction(async (m) => {
      await this.exigirProveedor(m, dto.idProveedor);
      const respaldo = await this.respaldarLineas(m, dto.lineas);
      const totales = calcularTotales(dto.lineas);

      const { idOc } = await m.save(
        m.create(OrdenCompra, {
          folio: null,
          idProveedor: dto.idProveedor,
          idEmpleado: usuario.idEmpleado,
          estado: 'BORRADOR',
          fechaEmision: null,
          fechaEntregaEsperada: dto.fechaEntregaEsperada ?? null,
          fechaRecepcionReal: null,
          motivoCancelacion: null,
          ...totales,
        }),
      );
      // El folio usa el id y la fecha que asignó la BD, dentro de la misma transacción
      const { fechaCreacion } = await m.findOneByOrFail(OrdenCompra, { idOc });
      await m.update(OrdenCompra, { idOc }, { folio: generarFolio('OC', fechaCreacion, idOc) });

      await this.insertarLineas(m, idOc, dto.lineas, respaldo);
      await this.historial.registrar(m, {
        tipo: 'OC',
        idDocumento: idOc,
        estadoAnterior: null,
        estadoNuevo: 'BORRADOR',
        idEmpleado: usuario.idEmpleado,
      });
      return idOc;
    });
    return this.detalle(id);
  }

  /** Edita un BORRADOR (V10). Si vienen `lineas`, reemplazan el conjunto completo (V7, V8). */
  async actualizar(
    id: number,
    dto: ActualizarOrdenDto,
    usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    this.validarFecha(dto.fechaEntregaEsperada);

    await this.ds.transaction(async (m) => {
      const oc = await this.bloquear(m, id);
      this.validar(oc, 'editar', usuario);

      const cambios: QueryDeepPartialEntity<OrdenCompra> = {};
      if (dto.idProveedor !== undefined && dto.idProveedor !== oc.idProveedor) {
        await this.exigirProveedor(m, dto.idProveedor);
        cambios.idProveedor = dto.idProveedor;
      }
      if (dto.fechaEntregaEsperada !== undefined)
        cambios.fechaEntregaEsperada = dto.fechaEntregaEsperada;

      if (dto.lineas) {
        const respaldo = await this.respaldarLineas(m, dto.lineas, id);
        await m.delete(OrdenDetalle, { idOc: id });
        await this.insertarLineas(m, id, dto.lineas, respaldo);
        Object.assign(cambios, calcularTotales(dto.lineas));
      }
      if (Object.keys(cambios).length) await m.update(OrdenCompra, { idOc: id }, cambios);
    });
    return this.detalle(id);
  }

  /** BORRADOR → EMITIDA (V9). Recalcula los totales y fija la fecha de emisión. */
  async emitir(id: number, usuario: UsuarioAutenticado): Promise<OrdenDetalleDto> {
    try {
      await this.ds.transaction(async (m) => {
        const oc = await this.bloquear(m, id);
        const regla = this.validar(oc, 'emitir', usuario);

        const proveedor = await m.findOneByOrFail(Proveedor, { idProveedor: oc.idProveedor });
        const lineas = await m.findBy(OrdenDetalle, { idOc: id });
        const productos = await this.productos.porIds(
          lineas.map((l) => l.idProducto),
          m,
        );
        const productosInactivos = [...new Set(lineas.map((l) => l.idProducto))]
          .filter((idProducto) => !productos.get(idProducto)?.activo)
          .map((idProducto) => ({
            idProducto,
            nombre: productos.get(idProducto)?.nombre ?? `Producto ${idProducto}`,
          }));
        revisarEmision({
          razonSocial: proveedor.razonSocial,
          estadoProveedor: proveedor.estado,
          cantidadLineas: lineas.length,
          fechaEntregaEsperada: oc.fechaEntregaEsperada,
          hoy: fechaLocal(),
          productosInactivos,
        });

        await this.cambiarEstado(m, oc, regla.hacia, usuario, {
          extra: { ...calcularTotales(lineas), fechaEmision: () => 'now()' },
        });
      });
    } catch (e) {
      // chk_oc_fecha_entrega compara contra la fecha de emisión en UTC: después de las 21:00
      // (20:00 en invierno) en Chile, "entrega hoy" ya es "ayer" para la BD.
      if (e instanceof QueryFailedError && restriccion(e) === 'chk_oc_fecha_entrega') {
        throw new ErrorDominio(
          'OC_INCOMPLETA',
          'A esta hora la orden solo se puede emitir con entrega comprometida desde mañana',
          { restriccion: 'chk_oc_fecha_entrega' },
        );
      }
      throw e;
    }
    return this.detalle(id);
  }

  /**
   * BORRADOR | EMITIDA → CANCELADA, con motivo. Las líneas quedan libres para otra OC.
   * Una OC EMITIDA que ya recibió mercadería en Logística no se cancela: Inventario ya ingresó ese
   * stock. Se espera la sincronización (pasa a CON_PROBLEMAS) y se usa `resolver` (I-8).
   */
  async cancelar(
    id: number,
    dto: CancelarOrdenDto,
    usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.ds.transaction(async (m) => {
      const oc = await this.bloquear(m, id);
      const regla = this.validar(oc, 'cancelar', usuario);
      const { cantidad } = await this.recepciones(m, id);
      if (cantidad > 0) {
        throw new ErrorDominio(
          'TRANSICION_INVALIDA',
          `La orden ya tiene ${cantidad} recepción(es) en Logística y no se puede cancelar. ` +
            'Cuando se sincronice quedará CON_PROBLEMAS y podrás resolverla',
          { accion: 'cancelar', estadoActual: oc.estado, recepciones: cantidad },
        );
      }
      // Inventario registra el ingreso ANTES de que Logística guarde el acta: puede haber stock
      // ingresado contra la OC sin acta todavía (o con el acta perdida). Tampoco se cancela.
      const ingresos = await this.ingresosInventario(m, id);
      if (ingresos > 0) {
        throw new ErrorDominio(
          'TRANSICION_INVALIDA',
          `Inventario ya registró ${ingresos} ingreso(s) de stock contra esta orden y no se puede ` +
            'cancelar. Coordina con Logística el acta de recepción correspondiente',
          { accion: 'cancelar', estadoActual: oc.estado, ingresosInventario: ingresos },
        );
      }
      await this.cambiarEstado(m, oc, regla.hacia, usuario, {
        comentario: dto.motivo,
        extra: { motivoCancelacion: dto.motivo },
      });
    });
    return this.detalle(id);
  }

  /**
   * CON_PROBLEMAS → COMPLETADA (se acepta lo recibido) | CANCELADA (se cancela lo que falta).
   * Fecha de recepción al aceptar: el día (hora de Chile) de la última recepción registrada en
   * Logística; hoy, si no hay ninguna (docs/correccion_bpmn.md §5).
   */
  async resolver(
    id: number,
    dto: ResolverOrdenDto,
    usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    await this.ds.transaction(async (m) => {
      const oc = await this.bloquear(m, id);
      const completa = dto.resultado === 'COMPLETADA';
      const regla = this.validar(
        oc,
        completa ? 'resolverCompletada' : 'resolverCancelada',
        usuario,
      );
      const { ultimoDia } = completa ? await this.recepciones(m, id) : { ultimoDia: null };
      await this.cambiarEstado(m, oc, regla.hacia, usuario, {
        comentario: dto.comentario,
        extra: completa
          ? { fechaRecepcionReal: ultimoDia ?? fechaLocal() }
          : { motivoCancelacion: dto.comentario },
      });
    });
    return this.detalle(id);
  }

  // ---------- Internos ----------

  /** SELECT ... FOR UPDATE de la cabecera: serializa las acciones sobre la misma OC. */
  private async bloquear(m: EntityManager, id: number): Promise<OrdenCompra> {
    const oc = await m
      .getRepository(OrdenCompra)
      .createQueryBuilder('o')
      .setLock('pessimistic_write')
      .where('o.id_oc = :id', { id })
      .getOne();
    if (!oc) throw noEncontrado('Orden de compra', id);
    return oc;
  }

  /**
   * Recepciones de la OC en Logística (logistica.log_recepcion): cuántas hay y el día de la última
   * en hora de Chile (fecha_recepcion es timestamp sin zona escrito en UTC).
   */
  private async recepciones(
    m: EntityManager,
    id: number,
  ): Promise<{ cantidad: number; ultimoDia: string | null }> {
    const [fila]: { cantidad: number; ultimo_dia: string | null }[] = await m.query(
      `SELECT count(*)::int AS cantidad,
              (MAX(fecha_recepcion) AT TIME ZONE 'UTC' AT TIME ZONE '${ZONA_SISTEMA}')::date::text AS ultimo_dia
       FROM logistica.log_recepcion WHERE id_oc = $1`,
      [id],
    );
    return { cantidad: fila.cantidad, ultimoDia: fila.ultimo_dia };
  }

  /** Ingresos de stock que Inventario registró contra la OC (inventario.inv_recepciones_compra). */
  private async ingresosInventario(m: EntityManager, id: number): Promise<number> {
    const [fila]: { cantidad: number }[] = await m.query(
      `SELECT count(*)::int AS cantidad FROM inventario.inv_recepciones_compra WHERE id_oc = $1`,
      [id],
    );
    return fila.cantidad;
  }

  private validar(oc: OrdenCompra, accion: AccionOc, usuario: UsuarioAutenticado) {
    return validarTransicion(MAQUINA_OC, accion, {
      estadoActual: oc.estado,
      usuario,
      idDueno: oc.idEmpleado,
    });
  }

  /** Cambia el estado (y los campos `extra`, en el mismo UPDATE) y escribe el historial. */
  private async cambiarEstado(
    m: EntityManager,
    oc: OrdenCompra,
    nuevo: EstadoOc,
    usuario: UsuarioAutenticado,
    {
      comentario,
      extra,
    }: { comentario?: string; extra?: QueryDeepPartialEntity<OrdenCompra> } = {},
  ): Promise<void> {
    await m.update(OrdenCompra, { idOc: oc.idOc }, { ...extra, estado: nuevo });
    await this.historial.registrar(m, {
      tipo: 'OC',
      idDocumento: oc.idOc,
      estadoAnterior: oc.estado,
      estadoNuevo: nuevo,
      idEmpleado: usuario.idEmpleado,
      comentario,
    });
  }

  private validarFecha(fecha: string | null | undefined): void {
    if (fecha && !esFechaReal(fecha)) {
      throw new ErrorDominio('VALIDACION', `La fecha ${fecha} no existe`, {
        fechaEntregaEsperada: fecha,
      });
    }
  }

  private async exigirProveedor(m: EntityManager, idProveedor: number): Promise<void> {
    if (!(await m.existsBy(Proveedor, { idProveedor }))) {
      throw new ErrorDominio('VALIDACION', `El proveedor ${idProveedor} no existe`, {
        idProveedor,
      });
    }
  }

  /**
   * Bloquea las líneas de SC pedidas y valida V7 y V8. El bloqueo (en orden de id, para no
   * cruzarse con otra transacción) evita que dos OC tomen la misma línea a la vez: la segunda
   * espera, y la lectura posterior (otra sentencia, otra instantánea) ya ve la OC de la primera.
   * `idOcPropia`: al editar, las líneas de esa OC no cuentan como "ya usadas".
   */
  private async respaldarLineas(
    m: EntityManager,
    lineas: LineaOcEntrada[],
    idOcPropia?: number,
  ): Promise<Map<number, RespaldoLinea>> {
    const ids = [...new Set(lineas.map((l) => l.idScDetalle))].sort((a, b) => a - b);
    const respaldo = new Map<number, RespaldoLinea>();
    if (ids.length) {
      await m.query(
        `SELECT 1 FROM compras.compras_sc_detalle
         WHERE id_sc_detalle = ANY($1::int[]) ORDER BY id_sc_detalle FOR UPDATE`,
        [ids],
      );
      const filas: FilaRespaldo[] = await m.query(
        `SELECT d.id_sc_detalle, d.id_producto, d.cantidad, sc.estado AS estado_sc,
                sc.folio AS folio_sc,
                (SELECT COALESCE(o.folio, 'OC ' || o.id_oc)
                   FROM compras.compras_detalle od
                   JOIN compras.compras_oc o ON o.id_oc = od.id_oc
                  WHERE od.id_sc_detalle = d.id_sc_detalle AND o.estado <> 'CANCELADA'
                    AND o.id_oc <> $2
                  LIMIT 1) AS folio_oc_activa
           FROM compras.compras_sc_detalle d
           JOIN compras.compras_sc sc ON sc.id_solicitud = d.id_solicitud
          WHERE d.id_sc_detalle = ANY($1::int[])`,
        [ids, idOcPropia ?? 0],
      );
      for (const f of filas) {
        respaldo.set(f.id_sc_detalle, {
          idScDetalle: f.id_sc_detalle,
          idProducto: f.id_producto,
          cantidadSolicitada: f.cantidad,
          estadoSc: f.estado_sc,
          folioSc: f.folio_sc ?? `SC línea ${f.id_sc_detalle}`,
          folioOcActiva: f.folio_oc_activa,
        });
      }
    }
    revisarLineas(lineas, respaldo);
    return respaldo;
  }

  /** El producto de cada línea de OC se toma de su línea de SC, nunca del body. */
  private async insertarLineas(
    m: EntityManager,
    idOc: number,
    lineas: LineaOcEntrada[],
    respaldo: Map<number, RespaldoLinea>,
  ): Promise<void> {
    await m.insert(
      OrdenDetalle,
      lineas.map((l) => ({
        idOc,
        idScDetalle: l.idScDetalle,
        idProducto: respaldo.get(l.idScDetalle)!.idProducto,
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
      })),
    );
  }

  private async armarDetalle(m: EntityManager, oc: OrdenCompra): Promise<OrdenDetalleDto> {
    const lineas = await m.find(OrdenDetalle, {
      where: { idOc: oc.idOc },
      order: { idDetalle: 'ASC' },
    });
    const [productos, empleados, proveedores, foliosSc, historial] = await Promise.all([
      this.productos.porIds(
        lineas.map((l) => l.idProducto),
        m,
      ),
      this.empleados.porIds([oc.idEmpleado]),
      this.proveedoresPorIds(m, [oc.idProveedor]),
      this.foliosScPorLinea(
        m,
        lineas.map((l) => l.idScDetalle),
      ),
      this.historial.listar(m, 'OC', oc.idOc),
    ]);

    return {
      ...this.aResumen(oc, proveedores.get(oc.idProveedor)!, empleados.get(oc.idEmpleado)!),
      lineas: lineas.map((l) => ({
        idDetalle: l.idDetalle,
        idScDetalle: l.idScDetalle,
        folioSc: foliosSc.get(l.idScDetalle) ?? '',
        producto: productos.get(l.idProducto) ?? productoDesconocido(l.idProducto),
        cantidad: l.cantidad,
        precioUnitario: Number(l.precioUnitario),
        subtotalLinea: Number(l.subtotalLinea),
      })),
      subtotal: Number(oc.subtotal),
      impuesto: Number(oc.impuesto),
      fechaRecepcionReal: oc.fechaRecepcionReal,
      motivoCancelacion: oc.motivoCancelacion,
      historial,
    };
  }

  private async proveedoresPorIds(
    m: EntityManager,
    ids: number[],
  ): Promise<Map<number, ProveedorRefDto>> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return new Map();
    const filas = await m.findBy(Proveedor, { idProveedor: In(unicos) });
    return new Map(
      filas.map((p) => [
        p.idProveedor,
        { idProveedor: p.idProveedor, rutNit: p.rutNit, razonSocial: p.razonSocial },
      ]),
    );
  }

  private async foliosScPorLinea(
    m: EntityManager,
    idsScDetalle: number[],
  ): Promise<Map<number, string>> {
    if (idsScDetalle.length === 0) return new Map();
    const filas = await m
      .getRepository(SolicitudDetalle)
      .createQueryBuilder('d')
      .innerJoin('d.solicitud', 'sc')
      .select('d.id_sc_detalle', 'id')
      .addSelect('sc.folio', 'folio')
      .where('d.id_sc_detalle IN (:...ids)', { ids: [...new Set(idsScDetalle)] })
      .getRawMany<{ id: number; folio: string | null }>();
    return new Map(filas.map((f) => [f.id, f.folio ?? '']));
  }

  private aResumen(
    oc: OrdenCompra,
    proveedor: ProveedorRefDto,
    comprador: OrdenResumenDto['comprador'],
  ): OrdenResumenDto {
    return {
      idOc: oc.idOc,
      folio: oc.folio ?? '',
      proveedor,
      comprador,
      estado: oc.estado,
      fechaCreacion: aFechaHora(oc.fechaCreacion),
      fechaEmision: aFechaHora(oc.fechaEmision),
      fechaEntregaEsperada: oc.fechaEntregaEsperada,
      total: Number(oc.total),
    };
  }
}

const restriccion = (e: QueryFailedError) => (e.driverError as { constraint?: string }).constraint;

/** Solo por si Inventario borra un producto que ya está en una OC (la FK lo impide hoy). */
const productoDesconocido = (idProducto: number): ProductoDto => ({
  idProducto,
  sku: '',
  nombre: `Producto ${idProducto}`,
  coleccion: '',
  cantPiezas: 0,
  activo: false,
  precioReferencia: null,
});
