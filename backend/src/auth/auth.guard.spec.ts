import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Entorno } from '../common/config';
import { ErrorDominio } from '../common/errores';
import { AuthGuard } from './auth.guard';
import { EmpleadosRepository } from './empleados.repository';
import { CLAVE_PUBLICO, CLAVE_ROLES, CLAVE_SERVICIO, Rol, UsuarioAutenticado } from './roles';

const CARLOS = { idEmpleado: 301, nombre: 'Carlos Gómez' };
const jwt = new JwtService({ secret: 'secreto-de-prueba-para-tests-0123456789' });

interface Escenario {
  header?: string;
  roles?: Rol[];
  publico?: boolean;
  modo?: 'dev' | 'jwt';
  /** Roles de RRHH (reales + inyectados) que devuelve la fuente para CARLOS */
  rolesRrhh?: string[];
  /** Valor del header Authorization (AUTH_MODE=jwt) */
  autorizacion?: string;
  /** rrhh.usuario.estado = 'activo' (AUTH_MODE=jwt) */
  cuenta?: boolean;
}

function preparar({
  header,
  roles,
  publico = false,
  modo = 'dev',
  rolesRrhh = [],
  autorizacion,
  cuenta = true,
}: Escenario) {
  const metadatos: Record<string, unknown> = { [CLAVE_PUBLICO]: publico, [CLAVE_ROLES]: roles };
  const reflector = {
    getAllAndOverride: (clave: string) => metadatos[clave],
  } as unknown as Reflector;
  const porId = jest.fn((id: number) =>
    Promise.resolve(id === CARLOS.idEmpleado ? { ...CARLOS, rolesRrhh } : null),
  );
  const cuentaActiva = jest.fn(() => Promise.resolve(cuenta));
  const empleados = { paraSesion: porId, cuentaActiva } as unknown as EmpleadosRepository;
  const config = { get: () => modo } as unknown as ConfigService<Entorno, true>;

  const req: { header: (n: string) => string | undefined; usuario?: UsuarioAutenticado } = {
    header: (n) => {
      const nombre = n.toLowerCase();
      if (nombre === 'x-empleado-id') return header;
      if (nombre === 'authorization') return autorizacion;
      return undefined;
    },
  };
  const ctx = {
    getHandler: () => function handler() {},
    getClass: () => class Controlador {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;

  return { guard: new AuthGuard(reflector, empleados, config, jwt), ctx, req, porId };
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
});

describe('AuthGuard (AUTH_MODE=jwt, token del portal de RRHH)', () => {
  const ROLES: Rol[] = ['SOLICITANTE'];
  // Payload como lo emite RRHH: sub y employeeId con el id, roles propios (se ignoran), source db
  const payloadRrhh = (extra: Record<string, unknown> = {}) => ({
    sub: 301,
    employeeId: 301,
    username: 'carlos.gomez',
    role: 'Administrador',
    roles: ['Administrador'],
    source: 'db',
    ...extra,
  });
  const conToken = async (extra?: Record<string, unknown>, escenario: Partial<Escenario> = {}) =>
    preparar({
      modo: 'jwt',
      roles: ROLES,
      autorizacion: `Bearer ${await jwt.signAsync(payloadRrhh(extra), { expiresIn: '8h' })}`,
      ...escenario,
    });

  it('token válido → autentica con los roles vigentes en RRHH, no los del payload', async () => {
    const { guard, ctx, req, porId } = await conToken({}, { rolesRrhh: ['ANALISTA_COMPRAS'] });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(porId).toHaveBeenCalledWith(301);
    // El payload dice Administrador, pero en RRHH es ANALISTA_COMPRAS: no hay ADMIN
    expect(req.usuario?.roles).toEqual(['SOLICITANTE', 'COMPRADOR']);
  });

  it('acepta sub como texto de dígitos si coincide con employeeId', async () => {
    const { guard, ctx } = await conToken({ sub: '301' });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it.each([
    ['source distinto de "db"', { source: 'mock' }],
    ['sin source', { source: undefined }],
    ['employeeId distinto de sub', { employeeId: 302 }],
    ['sin employeeId', { employeeId: undefined }],
    ['sub no numérico', { sub: 'carlos', employeeId: 'carlos' }],
    ['sub cero', { sub: 0, employeeId: 0 }],
  ])('%s → NO_AUTENTICADO sin consultar RRHH', async (_caso, extra) => {
    const { guard, ctx, porId } = await conToken(extra);
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
    expect(porId).not.toHaveBeenCalled();
  });

  it('token sin exp → NO_AUTENTICADO', async () => {
    const token = await jwt.signAsync(payloadRrhh());
    const { guard, ctx } = preparar({ modo: 'jwt', roles: ROLES, autorizacion: `Bearer ${token}` });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });

  it('ignora X-Empleado-Id: sin token → NO_AUTENTICADO', async () => {
    const { guard, ctx, porId } = preparar({ modo: 'jwt', roles: ROLES, header: '301' });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
    expect(porId).not.toHaveBeenCalled();
  });

  it.each(['Bearer', 'Basic abc', 'Bearer no-es-un-jwt'])(
    'Authorization %p → NO_AUTENTICADO',
    async (autorizacion) => {
      const { guard, ctx } = preparar({ modo: 'jwt', roles: ROLES, autorizacion });
      expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
    },
  );

  it('token firmado con otro secreto → NO_AUTENTICADO', async () => {
    const otro = new JwtService({ secret: 'otro-secreto-distinto-0123456789abcdef' });
    const token = await otro.signAsync(payloadRrhh(), { expiresIn: '8h' });
    const { guard, ctx } = preparar({ modo: 'jwt', roles: ROLES, autorizacion: `Bearer ${token}` });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });

  it('token expirado → NO_AUTENTICADO con aviso de volver al portal', async () => {
    const token = await jwt.signAsync(payloadRrhh({ exp: Math.floor(Date.now() / 1000) - 60 }));
    const { guard, ctx } = preparar({ modo: 'jwt', roles: ROLES, autorizacion: `Bearer ${token}` });
    const error = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDominio);
    expect((error as ErrorDominio).message).toMatch(/expiró.*portal de RRHH/);
  });

  it('token válido de la cuenta de demostración (source "demo") → NO_AUTENTICADO con aviso', async () => {
    const { guard, ctx, porId } = await conToken({ source: 'demo' });
    const error = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorDominio);
    expect((error as ErrorDominio).codigo).toBe('NO_AUTENTICADO');
    expect((error as ErrorDominio).message).toBe(
      'La cuenta de demostración de RRHH no puede entrar a Compras. Inicia sesión con la cuenta real de un empleado.',
    );
    expect(porId).not.toHaveBeenCalled();
  });

  it('empleado desactivado en RRHH tras emitir el token → NO_AUTENTICADO', async () => {
    const { guard, ctx } = await conToken({ sub: 9999, employeeId: 9999 });
    expect(await codigoError(guard.canActivate(ctx))).toBe('NO_AUTENTICADO');
  });

  it('cuenta de RRHH bloqueada (rrhh.usuario no activo) → NO_AUTENTICADO', async () => {
    const { guard, ctx } = await conToken({}, { cuenta: false });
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
    return { guard: new AuthGuard(reflector, empleados, config, jwt), ctx, porId };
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
