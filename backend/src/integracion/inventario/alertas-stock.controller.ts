import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/roles';
import { AlertaStockDto } from './alerta-stock.dto';
import { StockInventarioService } from './stock-inventario.service';

@ApiTags('integracion')
@Controller('integracion')
export class AlertasStockController {
  constructor(private readonly service: StockInventarioService) {}

  @Get('stock-bajo-minimo')
  @Roles('SOLICITANTE')
  @ApiOperation({
    summary:
      'Productos bajo su stock mínimo (vista inventario.v_kpi_stock_bajo_bodega) con lo que ya está en tránsito',
  })
  @ApiOkResponse({ type: AlertaStockDto, isArray: true })
  alertas(): Promise<AlertaStockDto[]> {
    return this.service.alertas();
  }
}
