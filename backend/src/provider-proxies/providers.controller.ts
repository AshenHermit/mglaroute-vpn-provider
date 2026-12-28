import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CreateProviderDto } from './dto/create-provider.dto';
import { UpdateProviderDto } from './dto/update-provider.dto';
import { CreateProviderEndpointDto } from './dto/create-provider-endpoint.dto';
import { UpdateProviderEndpointDto } from './dto/update-provider-endpoint.dto';
import { ProvidersService } from './providers.service';

@ApiTags('Providers')
@ApiBearerAuth()
@Controller('providers')
@UseGuards(JwtAuthGuard)
export class ProvidersController {
  constructor(private providersService: ProvidersService) {}

  @Get()
  @ApiOperation({ summary: 'List providers' })
  list(): Promise<unknown> {
    return this.providersService.list();
  }

  @Post()
  @ApiOperation({ summary: 'Create provider' })
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateProviderDto): Promise<unknown> {
    return this.providersService.create(dto);
  }

  @Post('sync')
  @ApiOperation({ summary: 'Sync all providers from GeoNode and spys.one (when enabled)' })
  syncAll(): Promise<unknown> {
    return this.providersService.syncAll();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get provider by id' })
  findOne(@Param('id') id: string): Promise<unknown> {
    return this.providersService.findOne(id);
  }

  @Post(':id/refresh')
  @ApiOperation({ summary: 'Refresh one provider from GeoNode and spys.one (when enabled)' })
  syncProvider(@Param('id') id: string): Promise<unknown> {
    return this.providersService.syncProvider(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update provider' })
  update(@Param('id') id: string, @Body() dto: UpdateProviderDto): Promise<unknown> {
    return this.providersService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete provider' })
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string): Promise<void> {
    return this.providersService.remove(id);
  }

  @Get(':id/endpoints')
  @ApiOperation({ summary: 'List provider endpoints' })
  listEndpoints(@Param('id') id: string): Promise<unknown> {
    return this.providersService.listEndpoints(id);
  }

  @Post(':id/endpoints')
  @ApiOperation({ summary: 'Create provider endpoint' })
  @HttpCode(HttpStatus.CREATED)
  createEndpoint(
    @Param('id') id: string,
    @Body() dto: CreateProviderEndpointDto,
  ): Promise<unknown> {
    return this.providersService.createEndpoint(id, dto);
  }

  @Put(':id/endpoints/:endpointId')
  @ApiOperation({ summary: 'Update provider endpoint' })
  updateEndpoint(
    @Param('id') id: string,
    @Param('endpointId') endpointId: string,
    @Body() dto: UpdateProviderEndpointDto,
  ): Promise<unknown> {
    return this.providersService.updateEndpoint(id, endpointId, dto);
  }

  @Delete(':id/endpoints/:endpointId')
  @ApiOperation({ summary: 'Delete provider endpoint' })
  @HttpCode(HttpStatus.NO_CONTENT)
  removeEndpoint(
    @Param('id') id: string,
    @Param('endpointId') endpointId: string,
  ): Promise<void> {
    return this.providersService.removeEndpoint(id, endpointId);
  }
}
