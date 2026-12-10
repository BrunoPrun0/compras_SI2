import { ExternalLink } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';

/**
 * Tablero de Power BI del módulo. La URL va en VITE_POWERBI_URL (frontend/.env):
 * - "Publicar en la Web" (https://app.powerbi.com/view?r=...): se ve sin iniciar sesión.
 * - "Insertar → Sitio web o portal" (https://app.powerbi.com/reportEmbed?...): pide la cuenta
 *   institucional dentro del marco.
 * Los datos salen de las vistas de solo lectura de database/analitica/ (docs/powerbi/).
 */
const URL_POWERBI = (import.meta.env.VITE_POWERBI_URL ?? '').trim();
const URL_VALIDA = /^https:\/\/app\.powerbi\.com\//.test(URL_POWERBI);

const KPIS: { nombre: string; detalle: string }[] = [
  {
    nombre: 'Cumplimiento de plazos',
    detalle: '% de OC completadas con recepción real en o antes de la fecha comprometida.',
  },
  {
    nombre: 'Gasto por proveedor',
    detalle: 'Total de OC emitidas y completadas, por proveedor y por mes.',
  },
  {
    nombre: 'Tiempo de ciclo SC → OC',
    detalle: 'Días entre el envío de la solicitud y la emisión de la orden; tiempo de aprobación.',
  },
  {
    nombre: 'Tasa de rechazo y problemas',
    detalle: '% de SC rechazadas y % de OC que pasaron por "con problemas".',
  },
];

export function ReportesPage() {
  return (
    <div className="content-container">
      <PageHeader
        title="Reportes"
        description="Indicadores del módulo de Compras (Power BI): vista táctica y estratégica"
      />

      {URL_VALIDA ? (
        <div className="reporte-contenedor">
          <div className="reporte-barra">
            <a className="btn btn-secundario" href={URL_POWERBI} target="_blank" rel="noreferrer">
              <ExternalLink size={16} /> Abrir en Power BI
            </a>
          </div>
          <iframe
            className="reporte-marco"
            title="Tablero de Compras en Power BI"
            src={URL_POWERBI}
            allowFullScreen
          />
        </div>
      ) : (
        <div className="placeholder-card">
          <span className="placeholder-tag">Tablero no configurado</span>
          <h2 className="placeholder-title">Indicadores del módulo</h2>
          <p className="placeholder-description">
            {URL_POWERBI
              ? 'VITE_POWERBI_URL no es un enlace de app.powerbi.com.'
              : 'Falta el enlace del tablero publicado: agrégalo como VITE_POWERBI_URL en frontend/.env y reinicia el frontend.'}
          </p>
          <ul className="reporte-kpis">
            {KPIS.map((k) => (
              <li key={k.nombre}>
                <strong>{k.nombre}:</strong> {k.detalle}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
