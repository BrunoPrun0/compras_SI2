import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HistorialModule } from '../historial/historial.module';
import { IntegracionModule } from '../integracion/integracion.module';
import { Proveedor } from '../proveedores/proveedor.entity';
import { Solicitud, SolicitudDetalle } from '../solicitudes/solicitud.entity';
import { OrdenesController } from './ordenes.controller';
import { OrdenesService } from './ordenes.service';
import { OrdenCompra, OrdenDetalle } from './orden.entity';

/**
 * OC: endpoints y servicio. Registra también las entidades de SC y proveedor que lee
 * (en vez de importar sus módulos, que a su vez importan este: se evita el ciclo).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([OrdenCompra, OrdenDetalle, Proveedor, Solicitud, SolicitudDetalle]),
    HistorialModule,
    IntegracionModule,
  ],
  controllers: [OrdenesController],
  providers: [OrdenesService],
  exports: [TypeOrmModule],
})
export class OrdenesModule {}
