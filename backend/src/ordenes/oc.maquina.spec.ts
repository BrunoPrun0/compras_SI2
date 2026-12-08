import type { Rol, UsuarioAutenticado } from '../auth/roles';
import { ErrorDominio } from '../common/errores';
import { validarTransicion } from '../common/maquina-estados';
import { AccionOc, MAQUINA_OC } from './oc.maquina';
import { ESTADOS_OC, EstadoOc } from './orden.entity';

const usuario = (id: number, ...roles: Rol[]): UsuarioAutenticado => ({
  idEmpleado: id,
  nombre: `E${id}`,
  roles: ['SOLICITANTE', ...roles],
});
const COMPRADOR = usuario(305, 'COMPRADOR');

const intentar = (accion: AccionOc, estado: EstadoOc, u: UsuarioAutenticado = COMPRADOR) => {
  try {
    validarTransicion(MAQUINA_OC, accion, { estadoActual: estado, usuario: u, idDueno: 307 });
    return null;
  } catch (e) {
    return e instanceof ErrorDominio ? e.codigo : 'OTRO';
  }
};

describe('Máquina de estados de OC (V6, V10)', () => {
  const permitidas: Record<AccionOc, EstadoOc[]> = {
    editar: ['BORRADOR'],
    emitir: ['BORRADOR'],
    cancelar: ['BORRADOR', 'EMITIDA'],
    resolverCompletada: ['CON_PROBLEMAS'],
    resolverCancelada: ['CON_PROBLEMAS'],
  };

  for (const [accion, origenes] of Object.entries(permitidas) as [AccionOc, EstadoOc[]][]) {
    for (const estado of ESTADOS_OC) {
      const ok = origenes.includes(estado);
      const esperado = accion === 'editar' ? 'OC_INMUTABLE' : 'TRANSICION_INVALIDA';
      it(`${accion} desde ${estado} → ${ok ? 'permitido' : esperado}`, () => {
        expect(intentar(accion, estado)).toBe(ok ? null : esperado);
      });
    }
  }

  it('destinos', () => {
    expect(MAQUINA_OC.emitir.hacia).toBe('EMITIDA');
    expect(MAQUINA_OC.cancelar.hacia).toBe('CANCELADA');
    expect(MAQUINA_OC.resolverCompletada.hacia).toBe('COMPLETADA');
    expect(MAQUINA_OC.resolverCancelada.hacia).toBe('CANCELADA');
  });

  it('un COMPRADOR opera OC creadas por otro comprador', () => {
    expect(intentar('emitir', 'BORRADOR', usuario(999, 'COMPRADOR'))).toBeNull();
  });

  it('V11: sin COMPRADOR no se edita, emite ni resuelve', () => {
    const gestor = usuario(306, 'GESTOR_SC');
    for (const accion of ['editar', 'emitir', 'resolverCompletada'] as AccionOc[]) {
      expect(
        intentar(accion, accion === 'resolverCompletada' ? 'CON_PROBLEMAS' : 'BORRADOR', gestor),
      ).toBe('SIN_PERMISO');
    }
  });

  it('ADMIN cancela, pero no emite', () => {
    const admin = usuario(310, 'ADMIN');
    expect(intentar('cancelar', 'EMITIDA', admin)).toBeNull();
    expect(intentar('emitir', 'BORRADOR', admin)).toBe('SIN_PERMISO');
  });
});
