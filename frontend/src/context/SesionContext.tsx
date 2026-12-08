import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { fijarEmpleadoActual } from '../api/cliente';
import { obtenerUsuarioActual } from '../api/compras';
import type { EmpleadoRef, Rol } from '../types/api';

// Sin login (AUTH_MODE=dev): el usuario actual se elige en un selector de empleados (RRHH)
// y se recuerda en el navegador. Sus roles los decide el backend (GET /auth/me).

const CLAVE = 'compras.empleadoActual';

interface Sesion {
  empleado: EmpleadoRef | null;
  /** Roles del empleado según el backend (vacío mientras cargan o sin usuario). */
  roles: Rol[];
  tieneRol: (...roles: Rol[]) => boolean;
  seleccionar: (empleado: EmpleadoRef | null) => void;
}

const SesionContext = createContext<Sesion | null>(null);

function leerGuardado(): EmpleadoRef | null {
  try {
    const valor = localStorage.getItem(CLAVE);
    const e = valor ? (JSON.parse(valor) as EmpleadoRef) : null;
    return e && Number.isInteger(e.idEmpleado) ? e : null;
  } catch {
    return null;
  }
}

export function SesionProvider({ children }: { children: ReactNode }) {
  const [empleado, setEmpleado] = useState<EmpleadoRef | null>(() => {
    const guardado = leerGuardado();
    fijarEmpleadoActual(guardado?.idEmpleado ?? null);
    return guardado;
  });
  const [roles, setRoles] = useState<Rol[]>([]);

  useEffect(() => {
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
  }, [empleado]);

  const seleccionar = useCallback((nuevo: EmpleadoRef | null) => {
    fijarEmpleadoActual(nuevo?.idEmpleado ?? null);
    try {
      if (nuevo) localStorage.setItem(CLAVE, JSON.stringify(nuevo));
      else localStorage.removeItem(CLAVE);
    } catch {
      // Sin almacenamiento disponible: la selección dura hasta recargar la página
    }
    setEmpleado(nuevo);
  }, []);

  const tieneRol = useCallback(
    (...buscados: Rol[]) => buscados.some((r) => roles.includes(r)),
    [roles],
  );

  return (
    <SesionContext.Provider value={{ empleado, roles, tieneRol, seleccionar }}>
      {children}
    </SesionContext.Provider>
  );
}

export function useSesion(): Sesion {
  const sesion = useContext(SesionContext);
  if (!sesion) throw new Error('useSesion debe usarse dentro de <SesionProvider>');
  return sesion;
}
