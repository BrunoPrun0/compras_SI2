import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import type { Entorno } from '../common/config';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { EmpleadosController } from './empleados.controller';
import {
  EmpleadosPruebaRepository,
  EmpleadosRepository,
  EmpleadosRrhhRepository,
} from './empleados.repository';
import { VerificacionEmpleados } from './verificacion-empleados';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Entorno, true>) => ({
        // En AUTH_MODE=dev no se firma ni verifica nada; validarEntorno exige el secreto en jwt.
        secret: config.get('JWT_SECRET', { infer: true }) || 'auth-mode-dev-sin-tokens',
        signOptions: {
          expiresIn: config.get('JWT_EXPIRES_IN', { infer: true }) as `${number}${'s' | 'm' | 'h' | 'd'}`,
          algorithm: 'HS256',
        },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, EmpleadosController],
  providers: [
    {
      // La fuente se elige con FUENTE_EMPLEADOS; el resto del backend solo ve EmpleadosRepository.
      provide: EmpleadosRepository,
      inject: [DataSource, ConfigService],
      useFactory: (ds: DataSource, config: ConfigService<Entorno, true>): EmpleadosRepository => {
        const rolesPrueba = config.get('RRHH_ROLES_PRUEBA', { infer: true });
        return config.get('FUENTE_EMPLEADOS', { infer: true }) === 'rrhh'
          ? new EmpleadosRrhhRepository(ds, rolesPrueba)
          : new EmpleadosPruebaRepository(ds, rolesPrueba);
      },
    },
    VerificacionEmpleados,
    AuthService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [EmpleadosRepository],
})
export class AuthModule {}
