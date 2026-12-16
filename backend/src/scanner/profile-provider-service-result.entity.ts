import {
  Entity,
  Column,
  PrimaryColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { OnlineService } from '../online-services/online-service.entity';
import { ProfileProviderResult } from './profile-provider-result.entity';

@Entity('profile_provider_service_results')
export class ProfileProviderServiceResult {
  @PrimaryColumn()
  profileId: string;

  @PrimaryColumn()
  providerId: string;

  @PrimaryColumn()
  serviceProfileId: string;

  @ManyToOne(() => OnlineService, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'serviceProfileId' })
  serviceProfile: OnlineService;

  @ManyToOne(() => ProfileProviderResult, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'profileId', referencedColumnName: 'profileId' },
    { name: 'providerId', referencedColumnName: 'providerId' },
  ])
  providerResult: ProfileProviderResult;

  @Column({ default: false })
  reachable: boolean;

  @Column({ type: 'int', nullable: true })
  latencyMs: number | null;

  @Column({ type: 'varchar', nullable: true })
  failureCode: string | null;

  @Column({ type: 'varchar', nullable: true })
  message: string | null;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  checkedAt: Date;
}
