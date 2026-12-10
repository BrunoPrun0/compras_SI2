import { Printer, X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { obtenerDocumentoOrden } from '../../api/ordenes';
import { AlertaError } from '../../components/ui';
import { usePeticion } from '../../hooks/usePeticion';
import { clp, fecha, fechaHora, rutConPuntos } from '../../utils/formato';

/**
 * Documento imprimible de la OC (HU4.2), con los datos de GET /ordenes/:id/documento.
 * Se dibuja fuera de #root: al imprimir, el CSS (@media print) oculta la app y deja solo la
 * hoja. "Guardar como PDF" del diálogo de impresión sirve para enviarla al proveedor.
 */
export function DocumentoOrden({ idOc, onCerrar }: { idOc: number; onCerrar: () => void }) {
  const { datos: oc, error } = usePeticion(() => obtenerDocumentoOrden(idOc), [idOc]);

  useEffect(() => {
    const alPresionar = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', alPresionar);
    document.body.classList.add('imprimiendo-documento');
    return () => {
      window.removeEventListener('keydown', alPresionar);
      document.body.classList.remove('imprimiendo-documento');
    };
  }, [onCerrar]);

  return createPortal(
    <div className="documento-capa" role="dialog" aria-modal="true" aria-label="Documento de la OC">
      <div className="documento-barra no-imprimir">
        <span>Vista previa del documento</span>
        <div className="documento-barra-acciones">
          <button
            type="button"
            className="btn btn-primario"
            disabled={!oc}
            onClick={() => window.print()}
          >
            <Printer size={16} /> Imprimir / Guardar PDF
          </button>
          <button type="button" className="btn btn-secundario" onClick={onCerrar}>
            <X size={16} /> Cerrar
          </button>
        </div>
      </div>

      <div className="documento-hoja">
        <AlertaError error={error} />
        {!oc && !error && <p className="texto-secundario">Cargando…</p>}
        {oc && (
          <>
            <header className="doc-cabecera">
              <div>
                <div className="doc-empresa">LESGO</div>
                <div className="texto-secundario">ERP · Módulo de Compras</div>
              </div>
              <div className="doc-folio">
                <div className="doc-titulo">ORDEN DE COMPRA</div>
                <div className="doc-numero mono">{oc.folio}</div>
                <div className="texto-secundario">Emitida: {fechaHora(oc.fechaEmision)}</div>
              </div>
            </header>

            {oc.estado === 'CANCELADA' && (
              <div className="doc-anulada">
                ORDEN CANCELADA: sin validez
                {oc.motivoCancelacion ? ` (${oc.motivoCancelacion})` : ''}
              </div>
            )}

            <section className="doc-bloques">
              <div className="doc-bloque">
                <h3>Proveedor</h3>
                <p>
                  <strong>{oc.proveedor.razonSocial}</strong>
                </p>
                <p className="mono">RUT {rutConPuntos(oc.proveedor.rutNit)}</p>
                {oc.proveedor.direccion && <p>{oc.proveedor.direccion}</p>}
                {oc.proveedor.email && <p>{oc.proveedor.email}</p>}
                {oc.proveedor.telefono && <p>{oc.proveedor.telefono}</p>}
              </div>
              <div className="doc-bloque">
                <h3>Condiciones</h3>
                <p>
                  Entrega comprometida: <strong>{fecha(oc.fechaEntregaEsperada)}</strong>
                </p>
                <p>Comprador: {oc.comprador.nombre}</p>
                <p>Moneda: pesos chilenos (CLP)</p>
              </div>
            </section>

            <table className="doc-tabla">
              <thead>
                <tr>
                  <th>#</th>
                  <th>SKU</th>
                  <th>Producto</th>
                  <th className="num">Cantidad</th>
                  <th className="num">Precio unitario</th>
                  <th className="num">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {oc.lineas.map((l, i) => (
                  <tr key={l.idDetalle}>
                    <td>{i + 1}</td>
                    <td className="mono">{l.producto.sku}</td>
                    <td>{l.producto.nombre}</td>
                    <td className="num">{l.cantidad}</td>
                    <td className="num">{clp(l.precioUnitario)}</td>
                    <td className="num">{clp(l.subtotalLinea)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <dl className="totales doc-totales">
              <dt>Subtotal</dt>
              <dd>{clp(oc.subtotal)}</dd>
              <dt>IVA 19 %</dt>
              <dd>{clp(oc.impuesto)}</dd>
              <dt className="totales-final">Total</dt>
              <dd className="totales-final">{clp(oc.total)}</dd>
            </dl>

            <footer className="doc-pie">
              <p>
                Respaldo interno: solicitudes{' '}
                {[...new Set(oc.lineas.map((l) => l.folioSc))].join(', ')}.
              </p>
              <p>
                Indique el folio {oc.folio} en la guía de despacho y en la factura. La recepción se
                registra en bodega contra esta orden.
              </p>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
