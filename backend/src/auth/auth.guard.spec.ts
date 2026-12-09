import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Entorno } from '../common/config';
import { ErrorDominio } from '../common/errores';
import { AuthGuard } from './auth.guard';
import { EmpleadosRepository } from './empleados.repository';
import { CLAVE_PUBLICO, CLAVE_ROLES, CLAVE_SERVICIO, Rol, UsuarioAutenticado } from './roles';

const CARLOS = { idEmpleado: 301, nombre: 'Carlos Gómez' };

interface Escenario {
  header?: string;
  roles?: Rol[];
  publico?: boolean;
  modo?: 'dev' | 'jwt';
  /** Roles de RRHH (reales + inyectados) que devuelve la fuente para CARLOS */
  rolesRrhh?: string[];
}

function preparar({ header, roles, publico = false, modo = 'dev', rolesRrhh = [] }: Escenario) {
  const metadatos: Record<string, unknown> = { [CLAVE_PUBLICO]: publico, [CLAVE_ROLES]: roles };
  const reflector = {
    getAllAndOverride: (clave: string) => metadatos[clave],
  } as unknown as Reflector;
  const porId = jest.fn((id: number) =>
    Promise.resolve(id === CARLOS.idEmpleado ? { ...CARLOS, rolesRrhh } : null),
  );
  const empleados = { paraSesion: porId } as unknown as EmpleadosRepository;
  const config = { get: () => modo } as unknown as ConfigService<Entorno, true>;

  const req: { header: (n: string) => string | undefined; usuario?: UsuarioAutenticado } = {
    header: (n) => (n.toLowerCase() === 'x-empleado-id' ? header : undefined),
  };
  const ctx = {
    getHandler: () => function handler() {},
    getClass: () => class Controlador {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;

  return { guard: new AuthGuard(reflector, empleados, config), ctx, req, porId };
}

async function codigoError(promesa: Promise<unknown>): Promise<string> {
  const error = await promesa.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ErrorDominio);
  return (error as ErrorDominio).codigo;
}

describe('AuthGuard (AUTH_MODE=dev)', () => {
  it('deja pasar un endpoint @Publico sin header ni consulta a RRHH', async () => {
    const { guard, ctx, porId } = preparar({ publico: true });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(porId).not.toHaveBeenCalled();
  });

  it('autentica con el header; sin roles de RRHH queda solo SOLICITANTE', async () => {
    const { guard, ctx, req } = preparar({ header: '301', roles: ['SOLICITANTE'] });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.usuario).toEqual({ ...CARLOS, roles: ['SOLICITANTE'] });
  });

  it('traduce los roles de RRHH con ROLES_DESDE_RRHH', async () => {
    const { guard, ctx, req } = preparar({
      header: '301',
      roles: ['SOLICITANTE'],
      rolesRrhh: ['JEFE_COMPRAS', 'Vendedor'],
    });
    await guard.canActivate(ctx);
    expect(req.usuario?.roles).toEqual(['SOLICITANTE', 'GESTOR_SC', 'COMPRADOR']);
  });

  it('sin header → NO_AUTENTICADO', async () => {
    const { guard, ctx } = preparar({ roles: ['SOLICITANTE'] });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });

  it.each(['', 'abc', '1e2', '0x12', ' 301', '301 ', '-5', '0', '3.0', '99999999999'])(
    'header %p → NO_AUTENTICADO sin consultar a RRHH',
    async (header) => {
      const { guard, ctx, porId } = preparar({ header, roles: ['SOLICITANTE'] });
      expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
      expect(porId).not.toHaveBeenCalled();
    },
  );

  it('empleado inexistente o inactivo → NO_AUTENTICADO', async () => {
    const { guard, ctx, porId } = preparar({ header: '9999', roles: ['SOLICITANTE'] });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
    expect(porId).toHaveBeenCalledWith(9999);
  });

  it('rol insuficiente → SIN_PERMISO', async () => {
    const { guard, ctx } = preparar({
      header: '301',
      roles: ['GESTOR_SC', 'ADMIN'],
      rolesRrhh: ['ANALISTA_COMPRAS'],
    });
    expect(await codigoError(guard.canActivate(ctx))).toBe('SIN_PERMISO');
  });

  it('basta con tener uno de los roles requeridos', async () => {
    const { guard, ctx } = preparar({
      header: '301',
      roles: ['ADMIN', 'COMPRADOR'],
      rolesRrhh: ['ANALISTA_COMPRAS'],
    });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it.each([undefined, []])('endpoint sin @Roles (%p) → SIN_PERMISO', async (roles) => {
    const { guard, ctx } = preparar({ header: '301', roles });
    jest.spyOn(guard['logger'], 'warn').mockImplementation(() => undefined);
    expect(await codigoError(guard.canActivate(ctx))).toBe('SIN_PERMISO');
  });

  it('AUTH_MODE=jwt aún no autentica (Sprint 3) → NO_AUTENTICADO', async () => {
    const { guard, ctx } = preparar({ header: '301', roles: ['SOLICITANTE'], modo: 'jwt' });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });
});

describe('AuthGuard (@SoloServicio con X-Api-Key)', () => {
  const CLAVE = 'clave-finanzas-de-prueba-1234567890';

  function prepararServicio(apiKey: string | undefined, configurada = CLAVE) {
    const metadatos: Record<string, unknown> = { [CLAVE_SERVICIO]: 'FINANZAS' };
    const reflector = {
      getAllAndOverride: (clave: string) => metadatos[clave],
    } as unknown as Reflector;
    const porId = jest.fn();
    const empleados = { paraSesion: porId } as unknown as EmpleadosRepository;
    const config = {
      get: (k: string) => (k === 'API_KEY_FINANZAS' ? configurada : 'dev'),
    } as unknown as ConfigService<Entorno, true>;
    const req = {
      header: (n: string) =>
        n.toLowerCase() === 'x-api-key'
          ? apiKey
          : n.toLowerCase() === 'x-empleado-id'
            ? '301'
            : undefined,
    };
    const ctx = {
      getHandler: () => function handler() {},
      getClass: () => class Controlador {},
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
    return { guard: new AuthGuard(reflector, empleados, config), ctx, porId };
  }

  it('clave correcta → pasa sin consultar empleados', async () => {
    const { guard, ctx, porId } = prepararServicio(CLAVE);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(porId).not.toHaveBeenCalled();
  });

  it('sin clave o con clave incorrecta → NO_AUTENTICADO (aunque venga X-Empleado-Id)', async () => {
    expect(
      await codigoError(
        prepararServicio(undefined).guard.canActivate(prepararServicio(undefined).ctx),
      ),
    ).toBe('NO_AUTENTICADO');
    const mala = prepararServicio('otra-clave');
    expect(await codigoError(mala.guard.canActivate(mala.ctx))).toBe('NO_AUTENTICADO');
  });

  it('sin API_KEY_FINANZAS configurada → deshabilitado (NO_AUTENTICADO)', async () => {
    const { guard, ctx } = prepararServicio('', '');
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });
});
