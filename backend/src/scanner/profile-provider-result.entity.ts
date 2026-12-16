import {
  Entity,
  Column,
  PrimaryColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { ProviderProxy } from '../provider-proxies/provider.entity';

@Entity('profile_provider_results')
export class ProfileProviderResult {
  @PrimaryColumn()
  profileId: string;

  @ManyToOne(() => Profile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'profileId' })
  profile: Profile;

  @PrimaryColumn()
  providerId: string;

  @ManyToOne(() => ProviderProxy, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'providerId' })
  provider: ProviderProxy;

  @Column({ default: false })
  reachable: boolean;

  @Column({ type: 'int', nullable: true })
  latencyMs: number | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  serviceIds: string[];

  @Column({ type: 'timestamp', nullable: true })
  servicesCheckedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  servicesFingerprint: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  anycastWindow: boolean[];

  @Column({ type: 'decimal', precision: 3, scale: 2, nullable: true })
  anycastScore: number | null;

  @Column({ type: 'int', default: 0 })
  anycastSamples: number;

  @Column({ type: 'varchar', nullable: true })
  resolvedIp: string | null;

  @Column({ type: 'varchar', nullable: true })
  failureCode: string | null;

  @Column({ type: 'varchar', nullable: true })
  message: string | null;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  checkedAt: Date;
}
