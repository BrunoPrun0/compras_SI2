import { LogOut, User } from 'lucide-react';
import { listarEmpleados } from '../api/compras';
import { useSesion } from '../context/SesionContext';
import { usePeticion } from '../hooks/usePeticion';
import type { Rol } from '../types/api';

const ETIQUETA_ROL: Record<Rol, string> = {
  SOLICITANTE: 'SOLICITANTE',
  COMPRADOR: 'COMPRADOR',
  GESTOR_SC: 'GESTOR',
  INVENTARIO: 'INVENTARIO',
  ADMIN: 'ADMIN',
};

/**
 * Sin login (AUTH_MODE=dev): elige con qué empleado de RRHH se opera. El backend recibe su id en
 * el header X-Empleado-Id y calcula sus roles a partir de sus roles de RRHH (todos son
 * SOLICITANTE). Los roles que se muestran vienen de GET /auth/me.
 */
function EtiquetaRoles({ roles }: { roles: Rol[] }) {
  if (roles.length === 0) return null;
  return <span className="user-role-tag">{roles.map((r) => ETIQUETA_ROL[r]).join(' · ')}</span>;
}

/** Usuario actual en la barra superior: selector en AUTH_MODE=dev, nombre y salir en jwt. */
export function UsuarioActualBadge() {
  const { modo } = useSesion();
  return modo === 'jwt' ? <UsuarioConSesion /> : <SelectorEmpleado />;
}

/** AUTH_MODE=jwt: nombre y roles del usuario que inició sesión, con botón para salir. */
function UsuarioConSesion() {
  const { empleado, roles, cerrarSesion } = useSesion();
  return (
    <div className="user-session-badge">
      <User size={15} />
      <span>{empleado?.nombre}</span>
      <EtiquetaRoles roles={roles} />
      <button
        type="button"
        className="btn-cerrar-sesion"
        onClick={cerrarSesion}
        title="Cerrar sesión"
        aria-label="Cerrar sesión"
      >
        <LogOut size={15} />
      </button>
    </div>
  );
}

function SelectorEmpleado() {
  const { empleado, roles, seleccionar } = useSesion();
  const { datos: empleados, error } = usePeticion(() => listarEmpleados(), []);

  return (
    <label
      className="user-session-badge"
      title="Usuario con el que se opera (modo desarrollo, sin login)"
    >
      <User size={15} />
      <select
        className="selector-empleado"
        value={empleado?.idEmpleado ?? ''}
        onChange={(e) => {
          const id = Number(e.target.value);
          seleccionar(empleados?.find((x) => x.idEmpleado === id) ?? null);
        }}
        aria-label="Usuario actual"
      >
        <option value="">{error ? 'Sin conexión' : 'Elegir usuario…'}</option>
        {/* Si el guardado ya no viene en la lista, se mantiene visible */}
        {empleado && !empleados?.some((x) => x.idEmpleado === empleado.idEmpleado) && (
          <option value={empleado.idEmpleado}>{empleado.nombre}</option>
        )}
        {empleados?.map((e) => (
          <option key={e.idEmpleado} value={e.idEmpleado}>
            {e.nombre}
          </option>
        ))}
      </select>
      <EtiquetaRoles roles={roles} />
    </label>
  );
}
