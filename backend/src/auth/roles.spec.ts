import { ROLES, ROLES_DESDE_RRHH, rolesInternos } from './roles';

describe('rolesInternos (mapa RRHH → Compras)', () => {
  it('todo empleado activo es SOLICITANTE, aunque no tenga roles de RRHH', () => {
    expect(rolesInternos([])).toEqual(['SOLICITANTE']);
  });

  it.each([
    [['JEFE_COMPRAS'], ['SOLICITANTE', 'GESTOR_SC', 'COMPRADOR']],
    [['ANALISTA_COMPRAS'], ['SOLICITANTE', 'COMPRADOR']],
    [['ASISTENTE_COMPRAS'], ['SOLICITANTE']],
    [['Administrador'], ['SOLICITANTE', 'GESTOR_SC', 'COMPRADOR', 'INVENTARIO', 'ADMIN']],
    [['JEFE_BODEGA'], ['SOLICITANTE', 'INVENTARIO']],
    [['OPERADOR_BODEGA'], ['SOLICITANTE', 'INVENTARIO']],
  ])('%p → %p', (rrhh, esperado) => {
    expect(rolesInternos(rrhh)).toEqual(esperado);
  });

  it('roles de RRHH de otros módulos no dan permisos en Compras', () => {
    expect(rolesInternos(['LOG_COORDINADOR', 'Vendedor', 'Jefe RRHH'])).toEqual(['SOLICITANTE']);
  });

  it('combina varios roles sin repetir y en el orden de ROLES', () => {
    expect(rolesInternos(['JEFE_BODEGA', 'ANALISTA_COMPRAS', 'JEFE_COMPRAS'])).toEqual([
      'SOLICITANTE',
      'GESTOR_SC',
      'COMPRADOR',
      'INVENTARIO',
    ]);
  });

  it('ADMIN tiene todos los roles internos', () => {
    expect(rolesInternos(['Administrador', 'OPERADOR_BODEGA'])).toEqual([...ROLES]);
  });

  it('el mapa solo usa roles internos existentes', () => {
    for (const roles of Object.values(ROLES_DESDE_RRHH)) {
      for (const r of roles) expect(ROLES).toContain(r);
    }
  });
});
