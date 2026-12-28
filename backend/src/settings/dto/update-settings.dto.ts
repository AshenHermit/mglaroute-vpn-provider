import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateSettingsDto {
  @ApiPropertyOptional({ default: 300 })
  @IsOptional()
  @IsInt()
  @Min(1)
  intervalSeconds?: number;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  concurrency?: number;

  @ApiPropertyOptional({ default: 5000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  timeoutMs?: number;

  @ApiPropertyOptional({ default: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  anycastMinSamples?: number;

  @ApiPropertyOptional({ default: 0.5 })
  @IsOptional()
  @IsNumber()
  anycastThreshold?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ default: 5000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  latencyThresholdMs?: number;

  @ApiPropertyOptional({ default: 3600 })
  @IsOptional()
  @IsInt()
  @Min(1)
  serviceCheckExpirationSeconds?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  serviceProbeDeepEnabled?: boolean;

  @ApiPropertyOptional({ default: 32768 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1048576)
  serviceProbeBodyBytes?: number;

  @ApiPropertyOptional({ default: '' })
  @IsOptional()
  @IsString()
  serviceSuccessStatusCodes?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  geonodeEnabled?: boolean;

  @ApiPropertyOptional({ default: 'RU' })
  @IsOptional()
  @IsString()
  @Matches(/^([A-Z]{2}(,[A-Z]{2})*)?$/, {
    message: 'geonodeCountries must be comma-separated uppercase ISO-2 codes',
  })
  geonodeCountries?: string;

  @ApiPropertyOptional({ default: 500, minimum: 1, maximum: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  geonodeLimit?: number;

  @ApiPropertyOptional({ default: 3600 })
  @IsOptional()
  @IsInt()
  @Min(60)
  geonodeSyncIntervalSeconds?: number;

  @ApiPropertyOptional({ default: 900 })
  @IsOptional()
  @IsInt()
  @Min(60)
  providerResultExpirationSeconds?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  spysOneEnabled?: boolean;

  @ApiPropertyOptional({ default: 'RU' })
  @IsOptional()
  @IsString()
  @Matches(/^([A-Z]{2}(,[A-Z]{2})*)?$/, {
    message: 'spysOneCountries must be comma-separated uppercase ISO-2 codes',
  })
  spysOneCountries?: string;

  @ApiPropertyOptional({ default: 0, minimum: 0, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  spysOneXpp?: number;

  @ApiPropertyOptional({ default: 1800 })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(86400)
  scanTimeoutSeconds?: number;

  @ApiPropertyOptional({ default: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  maxProfilesPerScan?: number;
}
