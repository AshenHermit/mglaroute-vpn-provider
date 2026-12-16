import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { QueryService } from './query.service';
import { QueryServersDto } from './query.dto';

@Controller('servers')
@ApiTags('Servers')
@UseGuards(JwtAuthGuard)
export class QueryController {
  constructor(private queryService: QueryService) {}

  @Get()
  @ApiQuery({ name: 'provider', required: false, type: String, description: 'Provider id or slug' })
  async queryServers(@Query() dto: QueryServersDto) {
    return this.queryService.queryServers(dto);
  }

  @Get('anycast')
  async getAnycastList() {
    return this.queryService.getAnycastList();
  }

  @Get(':id/anycast')
  async getAnycastDetail(@Param('id') id: string) {
    return this.queryService.getAnycastDetail(id);
  }
}