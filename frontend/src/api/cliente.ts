// Cliente HTTP del módulo. Todas las llamadas a la API pasan por aquí.
// En desarrollo, Vite redirige /api a http://localhost:3000 (vite.config.ts).

const BASE = import.meta.env.VITE_API_URL || '/api';

/** Error de la API con el formato del contrato: {statusCode, code, message, details?}. */
export class ErrorApi extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function aErrorApi(e: unknown): ErrorApi {
  if (e instanceof ErrorApi) return e;
  return new ErrorApi(0, 'ERROR_CLIENTE', e instanceof Error ? e.message : String(e));
}

// Identidad del usuario en cada petición, según AUTH_MODE del backend (GET /auth/config):
// - dev: el empleado elegido en el selector viaja en el header X-Empleado-Id.
// - jwt: el token del portal de RRHH (llega en la URL como #token=...) viaja en Authorization: Bearer.
let idEmpleadoActual: number | null = null;
let tokenActual: string | null = null;
let alExpirarSesion: (() => void) | null = null;

export function fijarEmpleadoActual(id: number | null): void {
  idEmpleadoActual = id;
}

export function fijarToken(token: string | null): void {
  tokenActual = token;
}

/** Se llama cuando la API responde 401 a una petición con token (expirado o revocado). */
export function alExpirar(callback: (() => void) | null): void {
  alExpirarSesion = callback;
}

type ValorQuery = string | number | boolean | null | undefined;

interface Opciones {
  metodo?: 'GET' | 'POST' | 'PATCH';
  query?: Record<string, ValorQuery>;
  cuerpo?: unknown;
}

export async function pedir<T>(
  ruta: string,
  { metodo = 'GET', query, cuerpo }: Opciones = {},
): Promise<T> {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(query ?? {})) {
    if (valor !== undefined && valor !== null && valor !== '') params.set(clave, String(valor));
  }
  const url = `${BASE}${ruta}${params.size ? `?${params}` : ''}`;

  const headers: Record<string, string> = {};
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  if (tokenActual !== null) headers['Authorization'] = `Bearer ${tokenActual}`;
  else if (idEmpleadoActual !== null) headers['X-Empleado-Id'] = String(idEmpleadoActual);

  let respuesta: Response;
  try {
    respuesta = await fetch(url, {
      method: metodo,
      headers,
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorApi(
      0,
      'SIN_CONEXION',
      'No se pudo conectar con el servidor. ¿Está corriendo el backend?',
    );
  }

  const texto = await respuesta.text();
  let datos: unknown = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    // Respuesta que no es JSON (p. ej. el proxy de Vite sin backend)
  }

  if (!respuesta.ok) {
    if (respuesta.status === 401 && tokenActual !== null) alExpirarSesion?.();
    const e = (datos ?? {}) as {
      code?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
    const sinBackend = respuesta.status >= 500 && !e.code;
    throw new ErrorApi(
      respuesta.status,
      e.code ?? (sinBackend ? 'SIN_CONEXION' : 'ERROR'),
      e.message ??
        (sinBackend
          ? 'No se pudo conectar con el servidor. ¿Está corriendo el backend?'
          : `Error ${respuesta.status}`),
      e.details,
    );
  }
  return datos as T;
}
