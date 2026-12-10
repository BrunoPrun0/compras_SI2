import { DataSource } from 'typeorm';
import { patronContiene } from '../common/busqueda';
import type { FuenteEmpleados, RolesInyectados } from '../common/config';
import type { EmpleadoRef, EmpleadoSesion } from './roles';

export interface Credencial {
  idEmpleado: number;
  /** bcrypt, escrito por RRHH en rrhh.usuario.password_hash */
  passwordHash: string;
}

/** Fila común que devuelven las dos fuentes. */
interface FilaEmpleado {
  id_empleado: number;
  nombre: string;
}

/**
 * ÚNICO punto de acceso a los empleados (solo lectura). El resto del backend inyecta esta clase y
 * no sabe de qué fuente vienen los datos (FUENTE_EMPLEADOS en el .env):
 * - `prueba`: `logistica.test_log_rrhh_empleado` (ids 301–310), sin roles propios.
 * - `rrhh`: `rrhh.empleado` + `rrhh.empleado_rol` + `rrhh.rol` (maestros reales del ERP).
 *
 * Con las dos fuentes, a los roles de RRHH de cada empleado se les suman los de
 * RRHH_ROLES_PRUEBA (solo para pruebas). La traducción a roles internos la hace `rolesInternos`.
 */
export abstract class EmpleadosRepository {
  constructor(
    protected readonly ds: DataSource,
    private readonly rolesPrueba: RolesInyectados,
  ) {}

  abstract readonly fuente: FuenteEmpleados;

  /** Empleados activos para el selector de usuario y los filtros (texto en el nombre o id exacto). */
  abstract buscar(q?: string, limite?: number): Promise<EmpleadoRef[]>;

  /** Mapa id → EmpleadoRef, activos o no (nombres en listados e historial). Ids desconocidos: "Empleado <id>". */
  async porIds(ids: Iterable<number>): Promise<Map<number, EmpleadoRef>> {
    const unicos = [...new Set(ids)];
    const mapa = new Map<number, EmpleadoRef>(
      unicos.map((id) => [id, { idEmpleado: id, nombre: `Empleado ${id}` }]),
    );
    if (unicos.length === 0) return mapa;
    for (const f of await this.leerPorIds(unicos)) mapa.set(f.id_empleado, aRef(f));
    return mapa;
  }

  /** Empleado activo que inicia sesión, con sus roles de RRHH más los inyectados. null si no existe o no está activo. */
  async paraSesion(id: number): Promise<EmpleadoSesion | null> {
    const empleado = await this.leerActivo(id);
    if (!empleado) return null;
    const rolesRrhh = await this.leerRolesRrhh(id);
    const inyectados = this.rolesPrueba[id] ?? [];
    return { ...aRef(empleado), rolesRrhh: [...new Set([...rolesRrhh, ...inyectados])] };
  }

  /**
   * Credencial para iniciar sesión: empleado activo con usuario activo en RRHH, por su email.
   * null si no existe o alguno de los dos está inactivo (la fuente `prueba` no tiene usuarios).
   */
  abstract credencial(email: string): Promise<Credencial | null>;

  protected abstract leerPorIds(ids: number[]): Promise<FilaEmpleado[]>;
  protected abstract leerActivo(id: number): Promise<FilaEmpleado | null>;
  protected abstract leerRolesRrhh(id: number): Promise<string[]>;
}

/** Tabla de prueba de Logística. No tiene estado ni roles: todos activos, roles solo por inyección. */
export class EmpleadosPruebaRepository extends EmpleadosRepository {
  readonly fuente = 'prueba' as const;
  private static readonly TABLA = 'logistica.test_log_rrhh_empleado';

  async buscar(q?: string, limite = 50): Promise<EmpleadoRef[]> {
    const texto = q?.trim() || null;
    const filas: FilaEmpleado[] = await this.ds.query(
      `SELECT id_empleado, nombre FROM ${EmpleadosPruebaRepository.TABLA}
       WHERE $1::text IS NULL OR nombre ILIKE $2 OR id_empleado::text = $1
       ORDER BY nombre LIMIT $3`,
      [texto, texto && patronContiene(texto), limite],
    );
    return filas.map(aRef);
  }

  protected leerPorIds(ids: number[]): Promise<FilaEmpleado[]> {
    return this.ds.query(
      `SELECT id_empleado, nombre FROM ${EmpleadosPruebaRepository.TABLA}
       WHERE id_empleado = ANY($1::int[])`,
      [ids],
    );
  }

  protected async leerActivo(id: number): Promise<FilaEmpleado | null> {
    const [fila] = await this.leerPorIds([id]);
    return fila ?? null;
  }

  protected leerRolesRrhh(): Promise<string[]> {
    return Promise.resolve([]);
  }

  credencial(): Promise<Credencial | null> {
    return Promise.resolve(null);
  }
}

/** Maestros reales de RRHH. "Activo" = `rrhh.empleado.estado = 'activo'` (RRHH no borra empleados). */
export class EmpleadosRrhhRepository extends EmpleadosRepository {
  readonly fuente = 'rrhh' as const;
  private static readonly NOMBRE = `trim(e.nombre::text || ' ' || COALESCE(e.apellido::text, ''))`;
  private static readonly ACTIVO = `lower(e.estado::text) = 'activo'`;

  async buscar(q?: string, limite = 50): Promise<EmpleadoRef[]> {
    const texto = q?.trim() || null;
    const filas: FilaEmpleado[] = await this.ds.query(
      `SELECT id_empleado, nombre FROM (
         SELECT e.id_empleado, ${EmpleadosRrhhRepository.NOMBRE} AS nombre
         FROM rrhh.empleado e
         WHERE ${EmpleadosRrhhRepository.ACTIVO}
       ) emp
       WHERE $1::text IS NULL OR nombre ILIKE $2 OR id_empleado::text = $1
       ORDER BY nombre LIMIT $3`,
      [texto, texto && patronContiene(texto), limite],
    );
    return filas.map(aRef);
  }

  protected leerPorIds(ids: number[]): Promise<FilaEmpleado[]> {
    return this.ds.query(
      `SELECT e.id_empleado, ${EmpleadosRrhhRepository.NOMBRE} AS nombre
       FROM rrhh.empleado e WHERE e.id_empleado = ANY($1::int[])`,
      [ids],
    );
  }

  protected async leerActivo(id: number): Promise<FilaEmpleado | null> {
    const [fila]: FilaEmpleado[] = await this.ds.query(
      `SELECT e.id_empleado, ${EmpleadosRrhhRepository.NOMBRE} AS nombre
       FROM rrhh.empleado e WHERE e.id_empleado = $1 AND ${EmpleadosRrhhRepository.ACTIVO}`,
      [id],
    );
    return fila ?? null;
  }

  async credencial(email: string): Promise<Credencial | null> {
    const [fila]: { id_empleado: number; password_hash: string }[] = await this.ds.query(
      `SELECT e.id_empleado, u.password_hash
       FROM rrhh.empleado e JOIN rrhh.usuario u ON u.id_empleado = e.id_empleado
       WHERE lower(e.email::text) = lower($1) AND ${EmpleadosRrhhRepository.ACTIVO}
         AND lower(u.estado::text) = 'activo'`,
      [email.trim()],
    );
    return fila ? { idEmpleado: fila.id_empleado, passwordHash: fila.password_hash } : null;
  }

  protected async leerRolesRrhh(id: number): Promise<string[]> {
    const filas: { nombre: string }[] = await this.ds.query(
      `SELECT r.nombre::text AS nombre
       FROM rrhh.empleado_rol er JOIN rrhh.rol r ON r.id_rol = er.id_rol
       WHERE er.id_empleado = $1`,
      [id],
    );
    return filas.map((f) => f.nombre);
  }
}

const aRef = (f: FilaEmpleado): EmpleadoRef => ({ idEmpleado: f.id_empleado, nombre: f.nombre });
