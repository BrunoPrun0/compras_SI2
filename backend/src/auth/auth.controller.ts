import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Entorno } from '../common/config';
import { AuthService } from './auth.service';
import { ConfigAuthDto, LoginDto, LoginRespuestaDto, UsuarioActualDto } from './empleado.dto';
import { Publico, Roles, Usuario, UsuarioAutenticado } from './roles';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService<Entorno, true>,
  ) {}

  /** Modo de autenticación del servidor: el frontend decide si muestra login o selector. */
  @Get('config')
  @Publico()
  @ApiOperation({ summary: 'Modo de autenticación (dev: selector; jwt: login)' })
  @ApiOkResponse({ type: ConfigAuthDto })
  configuracion(): ConfigAuthDto {
    return { modo: this.config.get('AUTH_MODE', { infer: true }) };
  }

  @Post('login')
  @HttpCode(200)
  @Publico()
  @ApiOperation({ summary: 'Login con email y contraseña de RRHH (AUTH_MODE=jwt) → token' })
  @ApiOkResponse({ type: LoginRespuestaDto })
  login(@Body() dto: LoginDto): Promise<LoginRespuestaDto> {
    return this.auth.login(dto);
  }

  /** Usuario actual y sus roles (en AUTH_MODE=dev, el del header X-Empleado-Id). */
  @Get('me')
  @Roles('SOLICITANTE')
  @ApiOperation({ summary: 'Usuario actual y roles' })
  @ApiOkResponse({ type: UsuarioActualDto })
  me(@Usuario() usuario: UsuarioAutenticado): UsuarioActualDto {
    return { idEmpleado: usuario.idEmpleado, nombre: usuario.nombre, roles: usuario.roles };
  }
}
