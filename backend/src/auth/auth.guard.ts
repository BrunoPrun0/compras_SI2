import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import type { Entorno } from '../common/config';
import { ErrorDominio, sinPermiso } from '../common/errores';
import { EmpleadosRepository } from './empleados.repository';
import {
  CLAVE_PUBLICO,
  CLAVE_ROLES,
  CLAVE_SERVICIO,
  Rol,
  rolesInternos,
  Servicio,
  UsuarioAutenticado,
} from './roles';

export const HEADER_EMPLEADO = 'x-empleado-id';
export const HEADER_API_KEY = 'x-api-key';
const MAX_INT_PG = 2_147_483_647;

/**
 * Guard global: autentica y valida el rol en cada endpoint (RT2, V11).
 * - AUTH_MODE=dev: el usuario viene del header X-Empleado-Id. Sus roles salen de sus roles de
 *   RRHH (más los inyectados en RRHH_ROLES_PRUEBA) traducidos con ROLES_DESDE_RRHH.
 * - AUTH_MODE=jwt: token del portal de RRHH en `Authorization: Bearer` (HS256, secreto
 *   compartido JWT_SECRET). Compras no tiene login propio ni firma tokens. Del token solo se usa
 *   el id del empleado; los roles del payload se ignoran: en cada petición se leen de RRHH los
 *   roles vigentes y que el empleado y su cuenta sigan activos.
 * - Endpoints @SoloServicio: otro módulo con su X-Api-Key; no aceptan usuarios.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);
  private readonly modo: Entorno['AUTH_MODE'];
  private readonly claves: Readonly<Record<Servicio, string>>;

  constructor(
    private readonly reflector: Reflector,
    private readonly empleados: EmpleadosRepository,
    config: ConfigService<Entorno, true>,
    private readonly jwt: JwtService,
  ) {
    this.modo = config.get('AUTH_MODE', { infer: true });
    this.claves = { FINANZAS: config.get('API_KEY_FINANZAS', { infer: true }) ?? '' };
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const objetivos = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(CLAVE_PUBLICO, objetivos)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { usuario?: UsuarioAutenticado }>();

    const servicio = this.reflector.getAllAndOverride<Servicio | undefined>(
      CLAVE_SERVICIO,
      objetivos,
    );
    if (servicio) {
      this.autenticarServicio(req, servicio);
      return true;
    }

    const usuario = await this.autenticar(req);
    req.usuario = usuario;

    const requeridos = this.reflector.getAllAndOverride<Rol[] | undefined>(CLAVE_ROLES, objetivos);
    if (!requeridos?.length) {
      // Criterio de calidad: ningún endpoint sin @Roles. Si se olvida, se niega.
      this.logger.warn(`Endpoint sin @Roles: ${ctx.getClass().name}.${ctx.getHandler().name}`);
      throw sinPermiso();
    }
    if (!requeridos.some((r) => usuario.roles.includes(r))) {
      throw new ErrorDominio('SIN_PERMISO', 'Tu rol no permite usar este recurso', {
        rolesRequeridos: requeridos,
      });
    }
    return true;
  }

  /** X-Api-Key del servicio, comparada en tiempo constante. Sin clave configurada → deshabilitado. */
  private autenticarServicio(req: Request, servicio: Servicio): void {
    const esperada = this.claves[servicio];
    if (!esperada) {
      throw new ErrorDominio(
        'NO_AUTENTICADO',
        `La integración con ${servicio} no está habilitada en este servidor`,
      );
    }
    const recibida = req.header(HEADER_API_KEY) ?? '';
    const resumen = (v: string) => createHash('sha256').update(v).digest();
    if (!recibida || !timingSafeEqual(resumen(recibida), resumen(esperada))) {
      throw new ErrorDominio('NO_AUTENTICADO', 'Falta el header X-Api-Key o no es válido');
    }
  }

  private async autenticar(req: Request): Promise<UsuarioAutenticado> {
    const id = this.modo === 'jwt' ? await this.idDesdeToken(req) : this.idDesdeHeader(req);
    const empleado = await this.empleados.paraSesion(id);
    if (!empleado) {
      throw new ErrorDominio('NO_AUTENTICADO', `El empleado ${id} no existe o no está activo`);
    }
    if (this.modo === 'jwt' && !(await this.empleados.cuentaActiva(id))) {
      throw new ErrorDominio('NO_AUTENTICADO', 'Tu cuenta de RRHH no está activa');
    }
    const { rolesRrhh, ...ref } = empleado;
    return { ...ref, roles: rolesInternos(rolesRrhh) };
  }

  /**
   * AUTH_MODE=jwt: `Authorization: Bearer <token>` emitido por el portal de RRHH. Contrato de RRHH:
   * firma HS256 y exp (8 h, sin refresh); `sub` y `employeeId` con el mismo id numérico; solo se
   * acepta `source: "db"`.
   */
  private async idDesdeToken(req: Request): Promise<number> {
    const [tipo, token] = (req.header('authorization') ?? '').split(' ');
    if (tipo !== 'Bearer' || !token) {
      throw new ErrorDominio('NO_AUTENTICADO', 'Inicia sesión en el portal de RRHH para continuar');
    }
    let payload: { sub?: unknown; employeeId?: unknown; source?: unknown; exp?: unknown };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch (e) {
      if (e instanceof TokenExpiredError) {
        throw new ErrorDominio(
          'NO_AUTENTICADO',
          'Tu sesión expiró. Vuelve a iniciar sesión en el portal de RRHH',
        );
      }
      throw new ErrorDominio(
        'NO_AUTENTICADO',
        'Sesión inválida. Vuelve a iniciar sesión en el portal de RRHH',
      );
    }
    if (payload.source === 'demo') {
      throw new ErrorDominio(
        'NO_AUTENTICADO',
        'La cuenta de demostración de RRHH no puede entrar a Compras. Inicia sesión con la cuenta real de un empleado.',
      );
    }
    const id = idEntero(payload.sub);
    if (
      id === null ||
      idEntero(payload.employeeId) !== id ||
      payload.source !== 'db' ||
      typeof payload.exp !== 'number'
    ) {
      throw new ErrorDominio(
        'NO_AUTENTICADO',
        'Sesión inválida. Vuelve a iniciar sesión en el portal de RRHH',
      );
    }
    return id;
  }

  /** AUTH_MODE=dev: el id viene en X-Empleado-Id (selector de empleado, sin contraseña). */
  private idDesdeHeader(req: Request): number {
    // Solo dígitos: Number() aceptaría "1e2", "0x12" o " 3 ". Tope de INT de Postgres.
    const valor = req.header(HEADER_EMPLEADO) ?? '';
    const id = /^\d{1,10}$/.test(valor) ? Number(valor) : 0;
    if (!valor) {
      throw new ErrorDominio(
        'NO_AUTENTICADO',
        'Falta el header X-Empleado-Id (selecciona un usuario)',
      );
    }
    if (id <= 0 || id > MAX_INT_PG) {
      throw new ErrorDominio('NO_AUTENTICADO', `X-Empleado-Id inválido: "${valor}"`);
    }
    return id;
  }
}

/** Entero positivo dentro de INT de Postgres, como número o como texto de solo dígitos. */
function idEntero(valor: unknown): number | null {
  const n =
    typeof valor === 'number'
      ? valor
      : typeof valor === 'string' && /^\d{1,10}$/.test(valor)
        ? Number(valor)
        : NaN;
  return Number.isInteger(n) && n > 0 && n <= MAX_INT_PG ? n : null;
}
