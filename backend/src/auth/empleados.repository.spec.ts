import { DataSource } from 'typeorm';
import { EmpleadosPruebaRepository, EmpleadosRrhhRepository } from './empleados.repository';

/** DataSource falso: responde según un fragmento del SQL y guarda las consultas. */
function dsFalso(respuestas: { contiene: string; filas: unknown[] }[]) {
  const query = jest.fn((sql: string, _params?: unknown[]) =>
    Promise.resolve(respuestas.find((r) => sql.includes(r.contiene))?.filas ?? []),
  );
  return { ds: { query } as unknown as DataSource, query };
}

describe('EmpleadosPruebaRepository', () => {
  const CARLOS = { id_empleado: 301, nombre: 'Carlos Gómez' };

  it('paraSesion: sin roles propios; solo los inyectados', async () => {
    const { ds } = dsFalso([{ contiene: 'test_log_rrhh_empleado', filas: [CARLOS] }]);
    const repo = new EmpleadosPruebaRepository(ds, { 301: ['JEFE_COMPRAS'] });
    expect(await repo.paraSesion(301)).toEqual({
      idEmpleado: 301,
      nombre: 'Carlos Gómez',
      rolesRrhh: ['JEFE_COMPRAS'],
    });
  });

  it('paraSesion: empleado inexistente → null', async () => {
    const { ds } = dsFalso([]);
    expect(await new EmpleadosPruebaRepository(ds, {}).paraSesion(999)).toBeNull();
  });
});

describe('EmpleadosRrhhRepository', () => {
  const VALENTINA = { id_empleado: 7, nombre: 'Valentina Pérez' };

  it('paraSesion: suma roles reales de RRHH e inyectados, sin repetir', async () => {
    const { ds } = dsFalso([
      {
        contiene: 'rrhh.empleado_rol',
        filas: [{ nombre: 'Analista' }, { nombre: 'ANALISTA_COMPRAS' }],
      },
      { contiene: 'FROM rrhh.empleado e WHERE e.id_empleado = $1', filas: [VALENTINA] },
    ]);
    const repo = new EmpleadosRrhhRepository(ds, { 7: ['ANALISTA_COMPRAS', 'JEFE_COMPRAS'] });
    expect(await repo.paraSesion(7)).toEqual({
      idEmpleado: 7,
      nombre: 'Valentina Pérez',
      rolesRrhh: ['Analista', 'ANALISTA_COMPRAS', 'JEFE_COMPRAS'],
    });
  });

  it('paraSesion: solo empleados activos (filtra por estado)', async () => {
    const { ds, query } = dsFalso([]);
    expect(await new EmpleadosRrhhRepository(ds, {}).paraSesion(7)).toBeNull();
    expect(query.mock.calls[0][0]).toContain("lower(e.estado::text) = 'activo'");
  });

  it('porIds: incluye inactivos (nombres en el historial) y rellena los desconocidos', async () => {
    const { ds, query } = dsFalso([{ contiene: 'ANY($1::int[])', filas: [VALENTINA] }]);
    const mapa = await new EmpleadosRrhhRepository(ds, {}).porIds([7, 7, 301]);
    expect([...mapa.values()]).toEqual([
      { idEmpleado: 7, nombre: 'Valentina Pérez' },
      { idEmpleado: 301, nombre: 'Empleado 301' },
    ]);
    expect(query.mock.calls[0][0]).not.toContain('estado');
    expect(query.mock.calls[0][1]).toEqual([[7, 301]]);
  });

  it('porIds sin ids no consulta la BD', async () => {
    const { ds, query } = dsFalso([]);
    expect((await new EmpleadosRrhhRepository(ds, {}).porIds([])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
