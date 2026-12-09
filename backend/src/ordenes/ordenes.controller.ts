import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles, Usuario, UsuarioAutenticado } from '../auth/roles';
import { Paginado } from '../common/paginacion.dto';
import {
  ActualizarOrdenDto,
  CancelarOrdenDto,
  CrearOrdenDto,
  ListarOrdenesQuery,
  OrdenDetalleDto,
  OrdenDocumentoDto,
  OrdenPaginadoDto,
  OrdenResumenDto,
  ResolverOrdenDto,
} from './orden.dto';
import { OrdenesService } from './ordenes.service';

@ApiTags('ordenes')
@Controller('ordenes')
export class OrdenesController {
  constructor(private readonly service: OrdenesService) {}

  @Get()
  @Roles('COMPRADOR', 'GESTOR_SC', 'INVENTARIO', 'ADMIN')
  @ApiOperation({ summary: 'Listado con filtros (estado, proveedor, fechas de creación, texto)' })
  @ApiOkResponse({ type: OrdenPaginadoDto })
  listar(@Query() query: ListarOrdenesQuery): Promise<Paginado<OrdenResumenDto>> {
    return this.service.listar(query);
  }

  @Get(':id')
  @Roles('COMPRADOR', 'GESTOR_SC', 'INVENTARIO', 'ADMIN')
  @ApiOperation({ summary: 'Detalle: cabecera + líneas (con folio de SC origen) + historial' })
  @ApiOkResponse({ type: OrdenDetalleDto })
  detalle(@Param('id', ParseIntPipe) id: number): Promise<OrdenDetalleDto> {
    return this.service.detalle(id);
  }

  @Get(':id/documento')
  @Roles('COMPRADOR', 'ADMIN')
  @ApiOperation({ summary: 'Datos del documento imprimible (HU4.2): detalle + proveedor completo' })
  @ApiOkResponse({ type: OrdenDocumentoDto })
  documento(@Param('id', ParseIntPipe) id: number): Promise<OrdenDocumentoDto> {
    return this.service.documento(id);
  }

  @Post()
  @Roles('COMPRADOR')
  @ApiOperation({ summary: 'Crear OC en BORRADOR con líneas de SC aprobadas (V7, V8)' })
  @ApiCreatedResponse({ type: OrdenDetalleDto })
  crear(
    @Body() dto: CrearOrdenDto,
    @Usuario() usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.service.crear(dto, usuario);
  }

  @Patch(':id')
  @Roles('COMPRADOR')
  @ApiOperation({ summary: 'Editar OC (solo BORRADOR, V10); `lineas` reemplaza el conjunto' })
  @ApiOkResponse({ type: OrdenDetalleDto })
  actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarOrdenDto,
    @Usuario() usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.service.actualizar(id, dto, usuario);
  }

  @Post(':id/emitir')
  @HttpCode(200)
  @Roles('COMPRADOR')
  @ApiOperation({ summary: 'BORRADOR → EMITIDA (V9: proveedor activo, ≥ 1 línea, fecha ≥ hoy)' })
  @ApiOkResponse({ type: OrdenDetalleDto })
  emitir(
    @Param('id', ParseIntPipe) id: number,
    @Usuario() usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.service.emitir(id, usuario);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @Roles('COMPRADOR', 'ADMIN')
  @ApiOperation({ summary: 'BORRADOR | EMITIDA → CANCELADA, con motivo' })
  @ApiOkResponse({ type: OrdenDetalleDto })
  cancelar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelarOrdenDto,
    @Usuario() usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.service.cancelar(id, dto, usuario);
  }

  @Post(':id/resolver')
  @HttpCode(200)
  @Roles('COMPRADOR')
  @ApiOperation({ summary: 'CON_PROBLEMAS → COMPLETADA | CANCELADA, con la solución acordada' })
  @ApiOkResponse({ type: OrdenDetalleDto })
  resolver(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResolverOrdenDto,
    @Usuario() usuario: UsuarioAutenticado,
  ): Promise<OrdenDetalleDto> {
    return this.service.resolver(id, dto, usuario);
  }
}
