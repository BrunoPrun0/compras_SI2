import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const ROLES = ['SOLICITANTE', 'GESTOR_SC', 'COMPRADOR', 'INVENTARIO', 'ADMIN'] as const;
export type Rol = (typeof ROLES)[number];

/**
 * Rol de RRHH (`rrhh.rol.nombre`) → roles internos de Compras (docs/decisiones.md §4).
 * Es una regla de negocio: vive en el código, no en el .env. Todo empleado activo es además
 * SOLICITANTE, y quien tiene ADMIN tiene además todos los demás roles (ver rolesInternos).
 * Un rol de RRHH que no está aquí no da permisos en Compras.
 * Al arrancar se avisa en el log si algún nombre no existe en `rrhh.rol` (ver VerificacionEmpleados).
 */
export const ROLES_DESDE_RRHH: Readonly<Record<string, readonly Rol[]>> = {
  JEFE_COMPRAS: ['GESTOR_SC', 'COMPRADOR'],
  ANALISTA_COMPRAS: ['COMPRADOR'],
  ASISTENTE_COMPRAS: [], // solo SOLICITANTE
  Administrador: ['ADMIN'],
  JEFE_BODEGA: ['INVENTARIO'],
  OPERADOR_BODEGA: ['INVENTARIO'],
};

/**
 * Roles internos de un empleado activo a partir de sus roles de RRHH (sin repetir, en el orden de
 * ROLES). ADMIN implica todos los roles: puede hacer todo lo que hace cualquier otro rol. Las
 * reglas de negocio se le siguen aplicando (p. ej. V5: no aprueba ni rechaza sus propias SC).
 */
export function rolesInternos(rolesRrhh: readonly string[]): Rol[] {
  const roles = new Set<Rol>(['SOLICITANTE']);
  for (const nombre of rolesRrhh) {
    for (const rol of ROLES_DESDE_RRHH[nombre] ?? []) roles.add(rol);
  }
  if (roles.has('ADMIN')) return [...ROLES];
  return ROLES.filter((r) => roles.has(r));
}

export interface EmpleadoRef {
  idEmpleado: number;
  nombre: string;
}

/** Empleado activo que inicia sesión, con los nombres de sus roles en RRHH. */
export interface EmpleadoSesion extends EmpleadoRef {
  rolesRrhh: string[];
}

export interface UsuarioAutenticado extends EmpleadoRef {
  roles: Rol[];
}

export const CLAVE_ROLES = 'roles';
export const CLAVE_PUBLICO = 'publico';
export const CLAVE_SERVICIO = 'servicio';

/** Módulos externos que llaman a Compras de servidor a servidor, con X-Api-Key. */
export type Servicio = 'FINANZAS';

/**
 * Roles que pueden usar el endpoint (basta con uno). Todo usuario autenticado tiene SOLICITANTE,
 * así que `@Roles('SOLICITANTE')` equivale a "autenticado".
 */
export const Roles = (...roles: Rol[]) => SetMetadata(CLAVE_ROLES, roles);

/**
 * Endpoint SOLO para otro módulo (servidor a servidor): se autentica con el header X-Api-Key y
 * no acepta usuarios. La clave de cada servicio está en el .env (API_KEY_<SERVICIO>).
 */
export const SoloServicio = (servicio: Servicio) => SetMetadata(CLAVE_SERVICIO, servicio);

/** Endpoint sin autenticación. */
export const Publico = () => SetMetadata(CLAVE_PUBLICO, true);

export const Usuario = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UsuarioAutenticado =>
    ctx.switchToHttp().getRequest<{ usuario: UsuarioAutenticado }>().usuario,
);

export const puedeVerTodo = (u: UsuarioAutenticado, ...roles: Rol[]) =>
  roles.some((r) => u.roles.includes(r));
