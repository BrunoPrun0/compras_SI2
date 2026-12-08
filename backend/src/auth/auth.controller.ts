import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UsuarioActualDto } from './empleado.dto';
import { Roles, Usuario, UsuarioAutenticado } from './roles';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  /** Usuario actual y sus roles (en AUTH_MODE=dev, el del header X-Empleado-Id). */
  @Get('me')
  @Roles('SOLICITANTE')
  @ApiOperation({ summary: 'Usuario actual y roles' })
  @ApiOkResponse({ type: UsuarioActualDto })
  me(@Usuario() usuario: UsuarioAutenticado): UsuarioActualDto {
    return { idEmpleado: usuario.idEmpleado, nombre: usuario.nombre, roles: usuario.roles };
  }
}
