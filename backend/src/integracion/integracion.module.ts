import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlertasStockController } from './inventario/alertas-stock.controller';
import { ProductoInv, TemaInv } from './inventario/inventario.entities';
import { ProductosInventarioService } from './inventario/productos-inventario.service';
import { StockInventarioService } from './inventario/stock-inventario.service';

/** Acceso aislado (solo lectura) a tablas y vistas de otros módulos: catálogo y stock de Inventario. */
@Module({
  imports: [TypeOrmModule.forFeature([ProductoInv, TemaInv])],
  controllers: [AlertasStockController],
  providers: [ProductosInventarioService, StockInventarioService],
  exports: [ProductosInventarioService],
})
export class IntegracionModule {}
