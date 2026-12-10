import { useState, type FormEvent } from 'react';
import { aErrorApi, type ErrorApi } from '../../api/cliente';
import { Alerta, AlertaError } from '../../components/ui';
import { useSesion } from '../../context/SesionContext';

/** AUTH_MODE=jwt: login con el email y la contraseña del usuario de RRHH. */
export function LoginPage() {
  const { entrar, avisoLogin } = useSesion();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<ErrorApi | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      await entrar(email.trim(), password);
    } catch (err) {
      setError(aErrorApi(err));
      setPassword('');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="login-pagina">
      <form className="login-tarjeta" onSubmit={enviar}>
        <div className="login-marca">
          <span className="login-logo">LESGO</span>
          <span className="login-modulo">ERP · COMPRAS</span>
        </div>
        <h1 className="login-titulo">Iniciar sesión</h1>
        <p className="login-ayuda">Usa tu email corporativo y la contraseña entregada por RRHH.</p>

        {avisoLogin && !error && <Alerta tipo="aviso">{avisoLogin}</Alerta>}
        <AlertaError error={error} />

        <label className="campo">
          <span className="campo-etiqueta">Email</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        </label>
        <label className="campo">
          <span className="campo-etiqueta">Contraseña</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button type="submit" className="btn btn-primario" disabled={enviando}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </div>
  );
}
