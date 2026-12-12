import {
  IsString, IsArray, IsOptional, IsBoolean, IsInt, Min, Max, ArrayNotEmpty, IsDefined,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ServiceTestUrl } from '../service-test-url';

export class ServiceTestUrlDto implements Partial<ServiceTestUrl> {
  @ApiProperty({ example: 'https://www.youtube.com' })
  @IsString()
  url: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  deepProbe?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  customBytes?: boolean;

  @ApiPropertyOptional({ example: 32768, maximum: 1048576 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1048576)
  bodyBytes?: number | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  customSuccessCodes?: boolean;

  @ApiPropertyOptional({ example: '200,204' })
  @IsOptional()
  @IsString()
  successCodes?: string | null;
}

export class CreateOnlineServiceDto {
  @ApiProperty({ example: 'YouTube' })
  @IsString()
  name: string;

  // Legacy strings allowed; validated/normalized in OnlineServicesService
  // because per-entry https + customBytes rules need cross-field checks.
  @ApiProperty({ type: 'array', items: { oneOf: [{ type: 'string' }, { $ref: '#/components/schemas/ServiceTestUrlDto' }] }, example: ['https://www.youtube.com'] })
  @IsDefined()
  @IsArray()
  @ArrayNotEmpty()
  testUrls: Array<string | ServiceTestUrlDto>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean = true;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean = false;
}
