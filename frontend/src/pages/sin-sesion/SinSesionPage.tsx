import { ExternalLink } from 'lucide-react';
import { Alerta } from '../../components/ui';
import { PORTAL_RRHH, useSesion } from '../../context/SesionContext';

/**
 * AUTH_MODE=jwt sin sesión: Compras no tiene login propio. Se entra desde el portal de RRHH, que
 * abre el módulo con el token. El portal no admite URL de retorno: tras iniciar sesión, el
 * usuario vuelve a elegir el módulo de Compras.
 */
export function SinSesionPage() {
  const { avisoSesion } = useSesion();
  return (
    <div className="login-pagina">
      <div className="login-tarjeta">
        <div className="login-marca">
          <span className="login-logo">LESGO</span>
          <span className="login-modulo">ERP · COMPRAS</span>
        </div>
        <h1 className="login-titulo">Inicia sesión en el portal de RRHH</h1>
        {avisoSesion && <Alerta tipo="aviso">{avisoSesion}</Alerta>}
        <p className="login-ayuda">
          El acceso al ERP es único: inicia sesión en el portal de RRHH y desde ahí elige el módulo
          de Compras.
        </p>
        <a className="btn btn-primario" href={PORTAL_RRHH}>
          <ExternalLink size={16} /> Ir al portal de RRHH
        </a>
      </div>
    </div>
  );
}
