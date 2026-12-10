import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Entorno } from '../common/config';
import { ConfigAuthDto, UsuarioActualDto } from './empleado.dto';
import { Publico, Roles, Usuario, UsuarioAutenticado } from './roles';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly config: ConfigService<Entorno, true>) {}

  /** Modo de autenticación: el frontend decide si muestra el selector o usa el token de RRHH. */
  @Get('config')
  @Publico()
  @ApiOperation({ summary: 'Modo de autenticación (dev: selector; jwt: token del portal de RRHH)' })
  @ApiOkResponse({ type: ConfigAuthDto })
  configuracion(): ConfigAuthDto {
    return { modo: this.config.get('AUTH_MODE', { infer: true }) };
  }

  /**
   * Usuario actual y sus roles vigentes en RRHH. En AUTH_MODE=jwt el frontend lo llama al entrar
   * para validar el token que trajo del portal de RRHH.
   */
  @Get('me')
  @Roles('SOLICITANTE')
  @ApiOperation({ summary: 'Usuario actual y roles' })
  @ApiOkResponse({ type: UsuarioActualDto })
  me(@Usuario() usuario: UsuarioAutenticado): UsuarioActualDto {
    return { idEmpleado: usuario.idEmpleado, nombre: usuario.nombre, roles: usuario.roles };
  }
}
