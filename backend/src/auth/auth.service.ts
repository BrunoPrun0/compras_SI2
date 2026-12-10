import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import type { Entorno } from '../common/config';
import { ErrorDominio } from '../common/errores';
import { LoginDto, LoginRespuestaDto } from './empleado.dto';
import { EmpleadosRepository } from './empleados.repository';
import { rolesInternos } from './roles';

/** Hash bcrypt de relleno: si el email no existe se compara igual, para no revelarlo por el tiempo. */
const HASH_RELLENO = '$2a$10$0Dk/cI420bvRDQmTA.o3wefS9KvfbYx3x/xo4kEu3TgGFaO4RNwJO';

/**
 * Login con los usuarios de RRHH (`rrhh.usuario`, contraseñas en bcrypt). Compras solo LEE:
 * no actualiza ultimo_login ni intentos_fallidos (son de RRHH).
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly empleados: EmpleadosRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Entorno, true>,
  ) {}

  async login(dto: LoginDto): Promise<LoginRespuestaDto> {
    if (this.config.get('AUTH_MODE', { infer: true }) !== 'jwt') {
      throw new ErrorDominio(
        'CONFLICTO',
        'El servidor está en AUTH_MODE=dev: se elige el usuario en el selector, sin contraseña',
      );
    }
    const credencial = await this.empleados.credencial(dto.usuario);
    const valida = await compare(dto.password, credencial?.passwordHash ?? HASH_RELLENO);
    const sesion = credencial && valida ? await this.empleados.paraSesion(credencial.idEmpleado) : null;
    if (!sesion) {
      throw new ErrorDominio('NO_AUTENTICADO', 'Email o contraseña incorrectos');
    }
    const token = await this.jwt.signAsync({ sub: sesion.idEmpleado });
    return {
      token,
      usuario: {
        idEmpleado: sesion.idEmpleado,
        nombre: sesion.nombre,
        roles: rolesInternos(sesion.rolesRrhh),
      },
    };
  }
}
