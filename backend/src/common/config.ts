import { ROLES_DESDE_RRHH } from '../auth/roles';

/** De dónde salen los empleados: tabla de prueba de Logística o los maestros reales de RRHH. */
export const FUENTES_EMPLEADOS = ['prueba', 'rrhh'] as const;
export type FuenteEmpleados = (typeof FUENTES_EMPLEADOS)[number];

/** id de empleado → nombres de rol de RRHH inyectados para pruebas. */
export type RolesInyectados = Readonly<Record<number, readonly string[]>>;

/** Validación del entorno al arrancar: si falta algo, el backend no levanta. */
export interface Entorno {
  PORT: number;
  DB_HOST: string;
  DB_PORT: number;
  DB_NAME: string;
  DB_USER: string;
  DB_PASSWORD: string;
  DB_SCHEMA: string;
  DB_SSL: boolean;
  DB_POOL_MAX: number;
  CORS_ORIGIN: string;
  AUTH_MODE: 'dev' | 'jwt';
  /** Firma del token de sesión (AUTH_MODE=jwt). */
  JWT_SECRET: string;
  /** Duración del token: número + s|m|h|d (p. ej. 8h). */
  JWT_EXPIRES_IN: string;
  FUENTE_EMPLEADOS: FuenteEmpleados;
  RRHH_ROLES_PRUEBA: RolesInyectados;
  /** Cada cuántos minutos se sincronizan las recepciones de Logística (0 = sin timer). */
  RECEPCIONES_SYNC_MINUTOS: number;
  /** Clave que envía Finanzas en X-Api-Key ('' = integración con Finanzas deshabilitada). */
  API_KEY_FINANZAS: string;
}

const REQUERIDAS = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'FUENTE_EMPLEADOS'] as const;

export function validarEntorno(env: Record<string, unknown>): Entorno {
  const faltan = REQUERIDAS.filter((k) => !env[k]);
  if (faltan.length) throw new Error(`Faltan variables en backend/.env: ${faltan.join(', ')}`);

  const authMode = String(env.AUTH_MODE ?? 'dev');
  if (authMode !== 'dev' && authMode !== 'jwt') throw new Error('AUTH_MODE debe ser "dev" o "jwt"');

  const fuente = String(env.FUENTE_EMPLEADOS);
  if (!(FUENTES_EMPLEADOS as readonly string[]).includes(fuente)) {
    throw new Error(
      `FUENTE_EMPLEADOS debe ser ${FUENTES_EMPLEADOS.map((f) => `"${f}"`).join(' o ')}`,
    );
  }

  const jwtSecret = String(env.JWT_SECRET ?? '').trim();
  const jwtExpira = String(env.JWT_EXPIRES_IN ?? '').trim() || '8h';
  if (authMode === 'jwt') {
    // El login valida contra rrhh.usuario: la tabla de prueba no tiene contraseñas.
    if (fuente !== 'rrhh') throw new Error('AUTH_MODE=jwt requiere FUENTE_EMPLEADOS=rrhh');
    if (jwtSecret.length < 32) {
      throw new Error('AUTH_MODE=jwt requiere JWT_SECRET de al menos 32 caracteres');
    }
  }
  if (!/^\d{1,4}[smhd]$/.test(jwtExpira)) {
    throw new Error('JWT_EXPIRES_IN debe ser un número seguido de s, m, h o d (p. ej. 8h)');
  }

  const minutosSync = String(env.RECEPCIONES_SYNC_MINUTOS ?? '5').trim() || '5';
  if (!/^\d{1,4}$/.test(minutosSync) || Number(minutosSync) > 1440) {
    throw new Error('RECEPCIONES_SYNC_MINUTOS debe ser un entero entre 0 y 1440 (0 = sin timer)');
  }

  const apiKeyFinanzas = String(env.API_KEY_FINANZAS ?? '').trim();
  if (apiKeyFinanzas && !/^[A-Za-z0-9_-]{24,}$/.test(apiKeyFinanzas)) {
    throw new Error(
      'API_KEY_FINANZAS debe tener al menos 24 caracteres (letras, números, - o _), o quedar vacía',
    );
  }

  return {
    PORT: Number(env.PORT ?? 3000),
    DB_HOST: String(env.DB_HOST),
    DB_PORT: Number(env.DB_PORT ?? 5432),
    DB_NAME: String(env.DB_NAME),
    DB_USER: String(env.DB_USER),
    DB_PASSWORD: String(env.DB_PASSWORD),
    DB_SCHEMA: String(env.DB_SCHEMA || 'compras'),
    DB_SSL: String(env.DB_SSL) === 'true',
    DB_POOL_MAX: Number(env.DB_POOL_MAX || 5),
    CORS_ORIGIN: String(env.CORS_ORIGIN || 'http://localhost:5173'),
    AUTH_MODE: authMode,
    JWT_SECRET: jwtSecret,
    JWT_EXPIRES_IN: jwtExpira,
    FUENTE_EMPLEADOS: fuente as FuenteEmpleados,
    RRHH_ROLES_PRUEBA: parsearRolesPrueba(String(env.RRHH_ROLES_PRUEBA ?? '')),
    RECEPCIONES_SYNC_MINUTOS: Number(minutosSync),
    API_KEY_FINANZAS: apiKeyFinanzas,
  };
}

/**
 * `RRHH_ROLES_PRUEBA=306:JEFE_COMPRAS,310:Administrador+ANALISTA_COMPRAS` → { 306: [...], 310: [...] }.
 * Separadores `,` y `+`: no los interpreta el shell si alguien carga el .env con `source`
 * (con `;` el shell corta la variable y el backend recibe solo la primera entrada).
 * Solo para pruebas, mientras RRHH no asigna los roles de Compras. Los nombres deben ser roles
 * de RRHH conocidos por ROLES_DESDE_RRHH: un nombre mal escrito no daría ningún permiso, así que
 * se rechaza al arrancar. Vacío = sin inyección.
 */
export function parsearRolesPrueba(valor: string): RolesInyectados {
  const resultado: Record<number, string[]> = {};
  const validos = Object.keys(ROLES_DESDE_RRHH);
  for (const tramo of valor
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)) {
    const [idTexto, nombresTexto, ...resto] = tramo.split(':').map((p) => p.trim());
    if (!/^\d{1,10}$/.test(idTexto) || !nombresTexto || resto.length) {
      throw new Error(`RRHH_ROLES_PRUEBA: "${tramo}" debe tener la forma idEmpleado:ROL[+ROL]`);
    }
    const nombres = nombresTexto
      .split('+')
      .map((n) => n.trim())
      .filter(Boolean);
    const desconocidos = nombres.filter((n) => !validos.includes(n));
    if (desconocidos.length) {
      throw new Error(
        `RRHH_ROLES_PRUEBA: rol(es) ${desconocidos.join(', ')} desconocido(s). Válidos: ${validos.join(', ')}`,
      );
    }
    const id = Number(idTexto);
    resultado[id] = [...new Set([...(resultado[id] ?? []), ...nombres])];
  }
  return resultado;
}
