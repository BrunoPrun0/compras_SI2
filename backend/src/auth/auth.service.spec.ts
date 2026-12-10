import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hashSync } from 'bcryptjs';
import type { Entorno } from '../common/config';
import { ErrorDominio } from '../common/errores';
import { AuthService } from './auth.service';
import { EmpleadosRepository } from './empleados.repository';

const HASH = hashSync('clave-correcta', 4);
const jwt = new JwtService({ secret: 'secreto-de-prueba-para-tests-0123456789' });

function preparar(modo: 'dev' | 'jwt' = 'jwt', activo = true) {
  const credencial = jest.fn((email: string) =>
    Promise.resolve(email === 'ana@empresa.cl' ? { idEmpleado: 31, passwordHash: HASH } : null),
  );
  const paraSesion = jest.fn((id: number) =>
    Promise.resolve(
      id === 31 && activo ? { idEmpleado: 31, nombre: 'Ana Pérez', rolesRrhh: ['JEFE_COMPRAS'] } : null,
    ),
  );
  const empleados = { credencial, paraSesion } as unknown as EmpleadosRepository;
  const config = { get: () => modo } as unknown as ConfigService<Entorno, true>;
  return { servicio: new AuthService(empleados, jwt, config), credencial, paraSesion };
}

async function codigo(promesa: Promise<unknown>): Promise<string> {
  const e = await promesa.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(ErrorDominio);
  return (e as ErrorDominio).codigo;
}

describe('AuthService.login', () => {
  it('credenciales correctas → token con sub = idEmpleado y roles internos', async () => {
    const { servicio } = preparar();
    const r = await servicio.login({ usuario: 'ana@empresa.cl', password: 'clave-correcta' });
    expect(r.usuario).toEqual({
      idEmpleado: 31,
      nombre: 'Ana Pérez',
      roles: ['SOLICITANTE', 'GESTOR_SC', 'COMPRADOR'],
    });
    await expect(jwt.verifyAsync(r.token)).resolves.toMatchObject({ sub: 31 });
  });

  it('contraseña incorrecta → NO_AUTENTICADO sin abrir sesión', async () => {
    const { servicio, paraSesion } = preparar();
    expect(await codigo(servicio.login({ usuario: 'ana@empresa.cl', password: 'otra' }))).toBe(
      'NO_AUTENTICADO',
    );
    expect(paraSesion).not.toHaveBeenCalled();
  });

  it('email inexistente → el mismo NO_AUTENTICADO', async () => {
    const { servicio } = preparar();
    expect(await codigo(servicio.login({ usuario: 'nadie@empresa.cl', password: 'x' }))).toBe(
      'NO_AUTENTICADO',
    );
  });

  it('empleado inactivo en RRHH → NO_AUTENTICADO aunque la clave sea correcta', async () => {
    const { servicio } = preparar('jwt', false);
    expect(
      await codigo(servicio.login({ usuario: 'ana@empresa.cl', password: 'clave-correcta' })),
    ).toBe('NO_AUTENTICADO');
  });

  it('AUTH_MODE=dev → CONFLICTO sin consultar credenciales', async () => {
    const { servicio, credencial } = preparar('dev');
    expect(await codigo(servicio.login({ usuario: 'ana@empresa.cl', password: 'x' }))).toBe(
      'CONFLICTO',
    );
    expect(credencial).not.toHaveBeenCalled();
  });
});
