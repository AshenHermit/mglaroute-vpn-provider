import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class CreateProviderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  slug?: string;

  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty({ description: 'ASN number or AS-prefixed value, e.g. 8359 or AS8359' })
  @IsString()
  asn: string;

  @ApiProperty()
  @IsString()
  isp: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = true;
}
