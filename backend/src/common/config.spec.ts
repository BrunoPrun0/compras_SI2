import { parsearRolesPrueba, validarEntorno } from './config';

const BASE = {
  DB_HOST: 'h',
  DB_NAME: 'n',
  DB_USER: 'u',
  DB_PASSWORD: 'p',
  FUENTE_EMPLEADOS: 'prueba',
};

describe('validarEntorno: fuente de empleados', () => {
  it.each(['prueba', 'rrhh'])('acepta FUENTE_EMPLEADOS=%s', (fuente) => {
    expect(validarEntorno({ ...BASE, FUENTE_EMPLEADOS: fuente }).FUENTE_EMPLEADOS).toBe(fuente);
  });

  it('FUENTE_EMPLEADOS es obligatoria (no hay valor por defecto)', () => {
    expect(() => validarEntorno({ ...BASE, FUENTE_EMPLEADOS: '' })).toThrow(/FUENTE_EMPLEADOS/);
  });

  it('rechaza una fuente desconocida', () => {
    expect(() => validarEntorno({ ...BASE, FUENTE_EMPLEADOS: 'RRHH' })).toThrow(/FUENTE_EMPLEADOS/);
  });

  it('sin RRHH_ROLES_PRUEBA no hay inyección', () => {
    expect(validarEntorno(BASE).RRHH_ROLES_PRUEBA).toEqual({});
  });
});

describe('parsearRolesPrueba (RRHH_ROLES_PRUEBA)', () => {
  it('lee id:ROL[+ROL] separados por "," y tolera espacios', () => {
    expect(
      parsearRolesPrueba(' 306:JEFE_COMPRAS , 310: Administrador + ANALISTA_COMPRAS ,'),
    ).toEqual({ 306: ['JEFE_COMPRAS'], 310: ['Administrador', 'ANALISTA_COMPRAS'] });
  });

  it('un id repetido suma sus roles sin duplicar', () => {
    expect(parsearRolesPrueba('7:ANALISTA_COMPRAS,7:JEFE_COMPRAS+ANALISTA_COMPRAS')).toEqual({
      7: ['ANALISTA_COMPRAS', 'JEFE_COMPRAS'],
    });
  });

  it('vacío → sin inyección', () => {
    expect(parsearRolesPrueba('')).toEqual({});
  });

  it.each(['306', '306:', 'abc:JEFE_COMPRAS', '-1:JEFE_COMPRAS', '306:JEFE_COMPRAS:x'])(
    'formato inválido %p → error',
    (valor) => {
      expect(() => parsearRolesPrueba(valor)).toThrow(/RRHH_ROLES_PRUEBA/);
    },
  );

  it('rechaza roles que no están en ROLES_DESDE_RRHH (un typo no daría permisos)', () => {
    expect(() => parsearRolesPrueba('306:JEFE_COMPRA')).toThrow(/JEFE_COMPRA.*desconocido/);
  });

  it('el formato antiguo con ";" se rechaza (el shell lo cortaría)', () => {
    expect(() => parsearRolesPrueba('306:JEFE_COMPRAS;310:Administrador')).toThrow(
      /debe tener la forma/,
    );
  });

  it('rechaza roles internos en vez de roles de RRHH', () => {
    expect(() => parsearRolesPrueba('306:GESTOR_SC')).toThrow(/desconocido/);
  });
});

describe('validarEntorno: RECEPCIONES_SYNC_MINUTOS', () => {
  it('por defecto 5 minutos', () => {
    expect(validarEntorno(BASE).RECEPCIONES_SYNC_MINUTOS).toBe(5);
  });

  it.each([
    ['0', 0],
    ['15', 15],
    ['1440', 1440],
  ])('acepta %p', (valor, esperado) => {
    expect(
      validarEntorno({ ...BASE, RECEPCIONES_SYNC_MINUTOS: valor }).RECEPCIONES_SYNC_MINUTOS,
    ).toBe(esperado);
  });

  it.each(['-1', '1.5', 'cinco', '1441'])('rechaza %p', (valor) => {
    expect(() => validarEntorno({ ...BASE, RECEPCIONES_SYNC_MINUTOS: valor })).toThrow(
      /RECEPCIONES_SYNC_MINUTOS/,
    );
  });
});
