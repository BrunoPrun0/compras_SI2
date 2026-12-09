import { Module } from '@nestjs/common';
import { FinanzasController } from './finanzas.controller';
import { FinanzasService } from './finanzas.service';

/** Integración con Finanzas: expone las OC (solo lectura) para sus cuentas por pagar. */
@Module({
  controllers: [FinanzasController],
  providers: [FinanzasService],
})
export class FinanzasModule {}
