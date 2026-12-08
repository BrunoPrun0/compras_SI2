import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import type { Entorno } from '../common/config';
import { EmpleadosRepository } from './empleados.repository';
import { ROLES_DESDE_RRHH } from './roles';

/**
 * Al arrancar deja en el log cómo se obtienen los empleados y los roles, y avisa de lo que podría
 * estar mal configurado. Nunca detiene el backend: si la BD no responde, solo advierte.
 */
@Injectable()
export class VerificacionEmpleados implements OnApplicationBootstrap {
  private readonly logger = new Logger('Empleados');

  constructor(
    private readonly empleados: EmpleadosRepository,
    private readonly ds: DataSource,
    private readonly config: ConfigService<Entorno, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.empleados.fuente === 'prueba') {
      this.logger.warn(
        'FUENTE_EMPLEADOS=prueba: empleados de logistica.test_log_rrhh_empleado (no son los de RRHH)',
      );
    } else {
      this.logger.log(
        'FUENTE_EMPLEADOS=rrhh: empleados y roles de rrhh.empleado / rrhh.empleado_rol',
      );
    }
    try {
      await this.verificarMapa();
      await this.verificarInyeccion();
    } catch (e) {
      this.logger.warn(`No se pudo verificar empleados y roles: ${(e as Error).message}`);
    }
  }

  /** Cada rol de RRHH del mapa debe existir en rrhh.rol; si RRHH lo renombra, deja de dar permisos. */
  private async verificarMapa(): Promise<void> {
    const nombres = Object.keys(ROLES_DESDE_RRHH);
    const filas: { nombre: string }[] = await this.ds.query(
      `SELECT nombre::text AS nombre FROM rrhh.rol WHERE nombre::text = ANY($1::text[])`,
      [nombres],
    );
    const existentes = new Set(filas.map((f) => f.nombre));
    const faltan = nombres.filter((n) => !existentes.has(n));
    if (faltan.length) {
      this.logger.warn(
        `Roles de ROLES_DESDE_RRHH que no existen en rrhh.rol: ${faltan.join(', ')}`,
      );
    }
  }

  /** Avisa que hay roles inyectados (solo pruebas) y si algún id no es un empleado activo de la fuente. */
  private async verificarInyeccion(): Promise<void> {
    const inyectados = this.config.get('RRHH_ROLES_PRUEBA', { infer: true });
    const ids = Object.keys(inyectados).map(Number);
    if (ids.length === 0) return;
    const detalle = ids.map((id) => `${id}: ${inyectados[id].join(', ')}`).join(' | ');
    this.logger.warn(`RRHH_ROLES_PRUEBA activo (solo pruebas) → ${detalle}`);
    for (const id of ids) {
      if (!(await this.empleados.paraSesion(id))) {
        this.logger.warn(
          `RRHH_ROLES_PRUEBA: el empleado ${id} no existe o no está activo (fuente ${this.empleados.fuente})`,
        );
      }
    }
  }
}
