import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { alExpirar, fijarEmpleadoActual, fijarToken } from '../api/cliente';
import { iniciarSesion, obtenerConfigAuth, obtenerUsuarioActual } from '../api/compras';
import type { EmpleadoRef, ModoAuth, Rol } from '../types/api';

// El modo lo decide el backend (GET /auth/config):
// - dev: el usuario se elige en un selector de empleados (sin contraseña) y se recuerda en el
//   navegador. Sus roles los calcula el backend (GET /auth/me).
// - jwt: login con email y contraseña de RRHH (POST /auth/login). El token se guarda en el
//   navegador; si expira, la API responde 401 y se vuelve a la pantalla de login.

const CLAVE_EMPLEADO = 'compras.empleadoActual';
const CLAVE_TOKEN = 'compras.token';

interface Sesion {
  /** null mientras se consulta GET /auth/config. */
  modo: ModoAuth | null;
  /** Error al consultar el modo (backend caído): se muestra en vez de la app. */
  errorModo: string | null;
  empleado: EmpleadoRef | null;
  /** Roles del empleado según el backend (vacío mientras cargan o sin usuario). */
  roles: Rol[];
  /** Mensaje para la pantalla de login (p. ej. sesión expirada). */
  avisoLogin: string | null;
  tieneRol: (...roles: Rol[]) => boolean;
  /** Solo AUTH_MODE=dev. */
  seleccionar: (empleado: EmpleadoRef | null) => void;
  /** Solo AUTH_MODE=jwt. Lanza ErrorApi si las credenciales no son válidas. */
  entrar: (email: string, password: string) => Promise<void>;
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

export function SesionProvider({ children }: { children: ReactNode }) {
  const [modo, setModo] = useState<ModoAuth | null>(null);
  const [errorModo, setErrorModo] = useState<string | null>(null);
  const [empleado, setEmpleado] = useState<EmpleadoRef | null>(null);
  const [roles, setRoles] = useState<Rol[]>([]);
  const [avisoLogin, setAvisoLogin] = useState<string | null>(null);

  const cerrarSesion = useCallback(() => {
    fijarToken(null);
    fijarEmpleadoActual(null);
    escribir(CLAVE_TOKEN, null);
    escribir(CLAVE_EMPLEADO, null);
    setEmpleado(null);
    setRoles([]);
  }, []);

  // 1) Modo del backend y restauración de la sesión guardada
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
          const token = leer(CLAVE_TOKEN);
          if (token) {
            fijarToken(token);
            try {
              const u = await obtenerUsuarioActual();
              if (!vigente) return;
              setEmpleado({ idEmpleado: u.idEmpleado, nombre: u.nombre });
              setRoles(u.roles);
            } catch {
              // Token expirado o inválido: se pide login de nuevo
              if (vigente) cerrarSesion();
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

  // 2) jwt: un 401 con token (expiró o RRHH desactivó al empleado) cierra la sesión
  useEffect(() => {
    if (modo !== 'jwt') return;
    alExpirar(() => {
      cerrarSesion();
      setAvisoLogin('Tu sesión expiró. Vuelve a iniciar sesión.');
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

  const entrar = useCallback(async (email: string, password: string) => {
    const { token, usuario } = await iniciarSesion(email, password);
    fijarToken(token);
    escribir(CLAVE_TOKEN, token);
    setAvisoLogin(null);
    setRoles(usuario.roles);
    setEmpleado({ idEmpleado: usuario.idEmpleado, nombre: usuario.nombre });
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
        avisoLogin,
        tieneRol,
        seleccionar,
        entrar,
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
