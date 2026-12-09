import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { SoloServicio } from '../../auth/roles';
import { ListarOrdenesFinanzasQuery, OrdenFinanzasDto } from './finanzas.dto';
import { FinanzasService } from './finanzas.service';

/** Endpoints para el backend de Finanzas (X-Api-Key). Contrato acordado el 09/12/2026. */
@ApiTags('integracion')
@ApiSecurity('api-key')
@SoloServicio('FINANZAS')
@Controller('integracion/finanzas/ordenes')
export class FinanzasController {
  constructor(private readonly service: FinanzasService) {}

  @Get()
  @ApiOperation({
    summary: 'OC para cuentas por pagar (habilitada=true: solo COMPLETADA). Solo Finanzas',
  })
  @ApiOkResponse({ type: OrdenFinanzasDto, isArray: true })
  listar(@Query() query: ListarOrdenesFinanzasQuery): Promise<OrdenFinanzasDto[]> {
    return this.service.listar(query.habilitada);
  }

  @Get(':id_oc')
  @ApiOperation({ summary: 'Una OC para Finanzas (404 si no existe o está en BORRADOR)' })
  @ApiOkResponse({ type: OrdenFinanzasDto })
  detalle(@Param('id_oc', ParseIntPipe) idOc: number): Promise<OrdenFinanzasDto> {
    return this.service.detalle(idOc);
  }
}
