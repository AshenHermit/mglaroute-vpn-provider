import {
  Entity, Column, PrimaryColumn, ManyToOne, JoinColumn, UpdateDateColumn,
} from 'typeorm';
import { Profile } from '../profiles/profile.entity';
import { OnlineService } from '../online-services/online-service.entity';

@Entity('profile_service_results')
export class ProfileServiceResult {
  @PrimaryColumn()
  profileId: string;

  @ManyToOne(() => Profile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'profileId' })
  profile: Profile;

  @PrimaryColumn()
  serviceProfileId: string;

  @ManyToOne(() => OnlineService, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'serviceProfileId' })
  serviceProfile: OnlineService;

  @Column({ default: false })
  reachable: boolean;

  @Column({ type: 'int', nullable: true })
  latencyMs: number | null;

  @Column({ type: 'varchar', nullable: true })
  failureCode: string | null;

  @Column({ type: 'varchar', nullable: true })
  message: string | null;

  @UpdateDateColumn()
  checkedAt: Date;
}
