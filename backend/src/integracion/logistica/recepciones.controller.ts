import { Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../auth/roles';
import { ResumenSincronizacionDto } from './recepciones.dto';
import { RecepcionesService } from './recepciones.service';

@ApiTags('integracion')
@Controller('integracion/recepciones')
export class RecepcionesController {
  constructor(private readonly service: RecepcionesService) {}

  @Post('sincronizar')
  @HttpCode(200)
  @Roles('ADMIN')
  @ApiOperation({
    summary:
      'Lee las recepciones de Logística y actualiza las OC EMITIDA / CON_PROBLEMAS (también corre cada RECEPCIONES_SYNC_MINUTOS)',
  })
  @ApiOkResponse({ type: ResumenSincronizacionDto })
  sincronizar(): Promise<ResumenSincronizacionDto> {
    return this.service.sincronizar();
  }
}
