import { ClipboardList, FilePen, Package, Users } from 'lucide-react';
import {
  listarAlertasStock,
  listarProductos,
  listarProveedores,
  listarSolicitudes,
} from '../../api/compras';
import { PageHeader } from '../../components/PageHeader';
import { AlertaError, FilaMensaje } from '../../components/ui';
import { usePeticion } from '../../hooks/usePeticion';

// Contadores reales a partir de los listados (solo se usa `total`).
async function cargarIndicadores() {
  const [pendientes, borradores, proveedores, productos] = await Promise.all([
    listarSolicitudes({ estado: 'PENDIENTE', pageSize: 1 }),
    listarSolicitudes({ estado: 'BORRADOR', pageSize: 1 }),
    listarProveedores({ estado: 'ACTIVO', pageSize: 1 }),
    listarProductos({ soloActivos: true, pageSize: 1 }),
  ]);
  return [
    { icon: ClipboardList, label: 'Solicitudes pendientes de aprobación', value: pendientes.total },
    { icon: FilePen, label: 'Solicitudes en borrador', value: borradores.total },
    { icon: Users, label: 'Proveedores activos', value: proveedores.total },
    { icon: Package, label: 'Productos activos en catálogo', value: productos.total },
  ];
}

/** Cuántos productos bajo mínimo se muestran en el panel (los más urgentes primero). */
const MAX_ALERTAS = 10;

export function PanelPage() {
  const { datos, error, cargando } = usePeticion(cargarIndicadores, []);
  const alertas = usePeticion(listarAlertasStock, []);

  return (
    <div className="content-container">
      <PageHeader title="Módulo de Compras" description="Gestión de adquisiciones y proveedores" />

      <AlertaError error={error} />

      {datos && (
        <section className="indicators-grid" aria-label="Indicadores" aria-busy={cargando}>
          {datos.map(({ icon: Icon, label, value }) => (
            <article key={label} className="indicator-card">
              <div className="indicator-icon">
                <Icon size={20} strokeWidth={2.2} />
              </div>
              <div>
                <p className="indicator-value">{value}</p>
                <p className="indicator-label">{label}</p>
              </div>
            </article>
          ))}
        </section>
      )}
      {cargando && !datos && <p className="placeholder-description">Cargando indicadores…</p>}

      <section className="card" aria-label="Stock bajo mínimo" aria-busy={alertas.cargando}>
        <h3 className="subtitulo">Stock bajo mínimo (Inventario)</h3>
        <p className="texto-secundario">
          Productos bajo su stock mínimo en al menos una bodega. «Sugerido» descuenta lo que ya
          está en órdenes emitidas.
          {alertas.datos && alertas.datos.length > MAX_ALERTAS &&
            ` Se muestran los ${MAX_ALERTAS} más urgentes de ${alertas.datos.length}.`}
        </p>
        <AlertaError error={alertas.error} />
        <div className="tabla-contenedor">
          <table className="tabla">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Set</th>
                <th>Bodegas bajo mínimo</th>
                <th className="num">Déficit</th>
                <th className="num">En tránsito</th>
                <th className="num">Sugerido</th>
              </tr>
            </thead>
            <tbody>
              {alertas.cargando && !alertas.datos && (
                <FilaMensaje columnas={6}>Cargando…</FilaMensaje>
              )}
              {alertas.datos?.length === 0 && (
                <FilaMensaje columnas={6}>Ningún producto está bajo su stock mínimo.</FilaMensaje>
              )}
              {alertas.datos?.slice(0, MAX_ALERTAS).map((a) => (
                <tr key={a.producto.idProducto}>
                  <td className="mono">{a.producto.sku}</td>
                  <td>
                    {a.producto.nombre}{' '}
                    {a.esQuiebre && <span className="badge badge-con-problemas">Quiebre</span>}
                  </td>
                  <td className="texto-secundario">
                    {a.bodegas
                      .map((b) => `${b.nombreBodega} (${b.cantidadDisponible}/${b.cantidadMinima})`)
                      .join(', ')}
                  </td>
                  <td className="num">{a.deficitTotal}</td>
                  <td className="num">{a.cantidadEnTransito}</td>
                  <td className="num">
                    <strong>{a.cantidadSugerida}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
