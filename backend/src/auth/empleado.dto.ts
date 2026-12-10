import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ROLES, Rol } from './roles';

export class EmpleadoRefDto {
  idEmpleado!: number;
  nombre!: string;
}

export class BuscarEmpleadosQuery {
  /** Texto en el nombre o id exacto */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class UsuarioActualDto extends EmpleadoRefDto {
  @ApiProperty({ enum: ROLES, isArray: true })
  roles!: Rol[];
}

export class LoginDto {
  /** Email del empleado en RRHH */
  @IsString()
  @MaxLength(150)
  usuario!: string;

  @IsString()
  @MaxLength(200)
  password!: string;
}

export class LoginRespuestaDto {
  /** Token para `Authorization: Bearer <token>` */
  token!: string;
  usuario!: UsuarioActualDto;
}

export class ConfigAuthDto {
  /** dev: selector de empleado (X-Empleado-Id); jwt: login con email y contraseña de RRHH */
  modo!: 'dev' | 'jwt';
}
