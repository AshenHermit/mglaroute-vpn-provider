import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ProviderEndpointProtocol } from '../provider-endpoint.entity';

const PROTOCOLS: ProviderEndpointProtocol[] = [
  'socks5',
  'http',
  'https',
  'vless',
  'vmess',
  'trojan',
  'ss',
];

export class CreateProviderEndpointDto {
  @ApiProperty({ enum: PROTOCOLS })
  @IsString()
  protocol: ProviderEndpointProtocol;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  host?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  configUri?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  priority?: number = 0;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = true;
}
