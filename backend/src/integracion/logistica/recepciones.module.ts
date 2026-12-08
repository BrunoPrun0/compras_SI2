import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HistorialModule } from '../../historial/historial.module';
import { OrdenCompra } from '../../ordenes/orden.entity';
import { IntegracionModule } from '../integracion.module';
import { RecepcionesController } from './recepciones.controller';
import { RecepcionesService } from './recepciones.service';

/**
 * Integración con Logística: sincroniza el estado de las OC con sus recepciones en muelle.
 * Módulo aparte de IntegracionModule porque escribe OC e historial (IntegracionModule solo lee
 * otros módulos y lo importa OrdenesModule: así no hay ciclo).
 */
@Module({
  imports: [TypeOrmModule.forFeature([OrdenCompra]), HistorialModule, IntegracionModule],
  controllers: [RecepcionesController],
  providers: [RecepcionesService],
})
export class RecepcionesModule {}
