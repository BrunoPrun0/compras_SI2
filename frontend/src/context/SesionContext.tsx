import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { alExpirar, fijarEmpleadoActual, fijarToken } from '../api/cliente';
import { obtenerConfigAuth, obtenerUsuarioActual } from '../api/compras';
import type { EmpleadoRef, ModoAuth, Rol } from '../types/api';

// El modo lo decide el backend (GET /auth/config):
// - dev: el usuario se elige en un selector de empleados (sin contraseña) y se recuerda en el
//   navegador. Sus roles los calcula el backend (GET /auth/me).
// - jwt: Compras NO tiene login propio. El portal de RRHH abre el módulo con su token en el
//   fragmento de la URL (http://localhost:<puerto>/#token=<JWT>). Al cargar se lee, se guarda,
//   se quita de la URL y se valida con GET /auth/me. Sin token o con la sesión vencida (8 h, sin
//   renovación) se muestra el enlace al portal de RRHH para volver a iniciar sesión allí.

const CLAVE_EMPLEADO = 'compras.empleadoActual';
const CLAVE_TOKEN = 'compras.token';

/** Portal de RRHH, donde se inicia sesión en modo jwt (no admite URL de retorno). */
export const PORTAL_RRHH = (
  import.meta.env.VITE_RRHH_PORTAL_URL || 'http://localhost:8081/'
).trim();

interface Sesion {
  /** null mientras se consulta GET /auth/config. */
  modo: ModoAuth | null;
  /** Error al consultar el modo (backend caído): se muestra en vez de la app. */
  errorModo: string | null;
  empleado: EmpleadoRef | null;
  /** Roles del empleado según el backend (vacío mientras cargan o sin usuario). */
  roles: Rol[];
  /** Mensaje para la pantalla sin sesión (sesión expirada o token inválido). */
  avisoSesion: string | null;
  tieneRol: (...roles: Rol[]) => boolean;
  /** Solo AUTH_MODE=dev. */
  seleccionar: (empleado: EmpleadoRef | null) => void;
  cerrarSesion: () => void;
}

const SesionContext = createContext<Sesion | null>(null);

function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function escribir(clave: string, valor: string | null): void {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, valor);
  } catch {
    // Sin almacenamiento disponible: la sesión dura hasta recargar la página
  }
}

function leerEmpleadoGuardado(): EmpleadoRef | null {
  try {
    const valor = leer(CLAVE_EMPLEADO);
    const e = valor ? (JSON.parse(valor) as EmpleadoRef) : null;
    return e && Number.isInteger(e.idEmpleado) ? e : null;
  } catch {
    return null;
  }
}

/**
 * Token que trae el portal de RRHH en `#token=<JWT>`. Se quita de la URL de inmediato
 * (history.replaceState) para que no quede en el historial ni se copie al compartir el enlace.
 */
function tomarTokenDeLaUrl(): string | null {
  const fragmento = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = fragmento.get('token');
  if (window.location.hash) {
    fragmento.delete('token');
    const resto = fragmento.toString();
    const url = window.location.pathname + window.location.search + (resto ? `#${resto}` : '');
    window.history.replaceState(null, '', url);
  }
  return token?.trim() || null;
}

// Se toma al cargar el módulo (antes del primer render) para limpiar la URL cuanto antes
const tokenRecibido = tomarTokenDeLaUrl();

export function SesionProvider({ children }: { children: ReactNode }) {
  const [modo, setModo] = useState<ModoAuth | null>(null);
  const [errorModo, setErrorModo] = useState<string | null>(null);
  const [empleado, setEmpleado] = useState<EmpleadoRef | null>(null);
  const [roles, setRoles] = useState<Rol[]>([]);
  const [avisoSesion, setAvisoSesion] = useState<string | null>(null);

  const cerrarSesion = useCallback(() => {
    fijarToken(null);
    fijarEmpleadoActual(null);
    escribir(CLAVE_TOKEN, null);
    escribir(CLAVE_EMPLEADO, null);
    setEmpleado(null);
    setRoles([]);
  }, []);

  // 1) Modo del backend y restauración de la sesión
  useEffect(() => {
    let vigente = true;
    obtenerConfigAuth()
      .then(async ({ modo: m }) => {
        if (!vigente) return;
        if (m === 'dev') {
          escribir(CLAVE_TOKEN, null);
          const guardado = leerEmpleadoGuardado();
          fijarEmpleadoActual(guardado?.idEmpleado ?? null);
          setEmpleado(guardado);
        } else {
          escribir(CLAVE_EMPLEADO, null);
          // Un token nuevo del portal reemplaza al guardado (puede ser otro usuario)
          if (tokenRecibido) escribir(CLAVE_TOKEN, tokenRecibido);
          const token = leer(CLAVE_TOKEN);
          if (token) {
            fijarToken(token);
            try {
              const u = await obtenerUsuarioActual();
              if (!vigente) return;
              setEmpleado({ idEmpleado: u.idEmpleado, nombre: u.nombre });
              setRoles(u.roles);
            } catch (e) {
              if (!vigente) return;
              cerrarSesion();
              setAvisoSesion(
                e instanceof Error
                  ? e.message
                  : 'Tu sesión no es válida. Vuelve a entrar desde RRHH.',
              );
            }
          }
        }
        if (vigente) setModo(m);
      })
      .catch((e: unknown) => {
        if (vigente) setErrorModo(e instanceof Error ? e.message : String(e));
      });
    return () => {
      vigente = false;
    };
  }, [cerrarSesion]);

  // 2) jwt: un 401 con token (expiró o RRHH desactivó la cuenta) cierra la sesión
  useEffect(() => {
    if (modo !== 'jwt') return;
    alExpirar(() => {
      cerrarSesion();
      setAvisoSesion('Tu sesión expiró. Vuelve a iniciar sesión en el portal de RRHH.');
    });
    return () => alExpirar(null);
  }, [modo, cerrarSesion]);

  // 3) dev: al cambiar de empleado se piden sus roles
  useEffect(() => {
    if (modo !== 'dev') return;
    let vigente = true;
    setRoles([]);
    if (empleado) {
      obtenerUsuarioActual()
        .then((u) => vigente && setRoles(u.roles))
        .catch(() => vigente && setRoles([]));
    }
    return () => {
      vigente = false;
    };
  }, [modo, empleado]);

  const seleccionar = useCallback((nuevo: EmpleadoRef | null) => {
    fijarEmpleadoActual(nuevo?.idEmpleado ?? null);
    escribir(CLAVE_EMPLEADO, nuevo ? JSON.stringify(nuevo) : null);
    setEmpleado(nuevo);
  }, []);

  const tieneRol = useCallback(
    (...buscados: Rol[]) => buscados.some((r) => roles.includes(r)),
    [roles],
  );

  return (
    <SesionContext.Provider
      value={{
        modo,
        errorModo,
        empleado,
        roles,
        avisoSesion,
        tieneRol,
        seleccionar,
        cerrarSesion,
      }}
    >
      {children}
    </SesionContext.Provider>
  );
}

export function useSesion(): Sesion {
  const sesion = useContext(SesionContext);
  if (!sesion) throw new Error('useSesion debe usarse dentro de <SesionProvider>');
  return sesion;
}
