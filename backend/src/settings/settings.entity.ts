import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('scanner_settings')
export class ScannerSettings {
  @PrimaryColumn({ default: 'singleton' })
  id: string;

  @Column({ default: 300 })
  intervalSeconds: number;

  @Column({ default: 10 })
  concurrency: number;

  @Column({ default: 5000 })
  timeoutMs: number;

  @Column({ default: 3 })
  anycastMinSamples: number;

  @Column({ type: 'decimal', precision: 3, scale: 2, default: 0.5 })
  anycastThreshold: number;

  @Column({ default: true })
  enabled: boolean;

  @Column({ default: 5000 })
  latencyThresholdMs: number;

  @Column({ default: 3600 })
  serviceCheckExpirationSeconds: number;

  @Column({ default: true })
  serviceProbeDeepEnabled: boolean;

  @Column({ default: 32768 })
  serviceProbeBodyBytes: number;

  @Column({ type: 'varchar', default: '' })
  serviceSuccessStatusCodes: string;

  @Column({ default: true })
  geonodeEnabled: boolean;

  @Column({ type: 'varchar', default: 'RU' })
  geonodeCountries: string;

  @Column({ default: 500 })
  geonodeLimit: number;

  @Column({ default: 3600 })
  geonodeSyncIntervalSeconds: number;

  @Column({ default: 900 })
  providerResultExpirationSeconds: number;

  @Column({ default: false })
  spysOneEnabled: boolean;

  @Column({ type: 'varchar', default: 'RU' })
  spysOneCountries: string;

  @Column({ default: 0 })
  spysOneXpp: number;

  @Column({ default: 1800 })
  scanTimeoutSeconds: number;

  @Column({ default: 500 })
  maxProfilesPerScan: number;

  @Column({ default: '' })
  profileScanCursor: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}