import { aFechaHora, esFechaReal, fechaLocal } from './fechas';
import { generarFolio } from './folios';

describe('fechas y folios', () => {
  it('formatea en America/Santiago con offset de invierno y verano', () => {
    expect(aFechaHora(new Date('2026-07-15T18:30:00Z'))).toBe('2026-07-15T14:30:00-04:00');
    expect(aFechaHora(new Date('2026-10-26T17:30:00Z'))).toBe('2026-10-26T14:30:00-03:00');
    expect(aFechaHora(null)).toBeNull();
  });

  it('folio usa el año local, no el de UTC', () => {
    // 1 de enero 02:00 UTC = 31 de diciembre 23:00 en Chile
    expect(generarFolio('SC', new Date('2027-01-01T02:00:00Z'), 7)).toBe('SC-2026-00007');
    expect(generarFolio('OC', new Date('2026-10-26T15:00:00Z'), 123)).toBe('OC-2026-00123');
  });

  it('fecha local: después de las 21:00 en Chile (verano) sigue siendo el mismo día', () => {
    // 9 de diciembre 01:30 UTC = 8 de diciembre 22:30 en Chile (UTC−3)
    expect(fechaLocal(new Date('2026-12-09T01:30:00Z'))).toBe('2026-12-08');
    expect(fechaLocal(new Date('2026-12-09T12:00:00Z'))).toBe('2026-12-09');
  });

  it('fechas reales del calendario', () => {
    expect(esFechaReal('2026-12-10')).toBe(true);
    expect(esFechaReal('2028-02-29')).toBe(true);
    expect(esFechaReal('2026-02-29')).toBe(false);
    expect(esFechaReal('2026-04-31')).toBe(false);
  });
});
