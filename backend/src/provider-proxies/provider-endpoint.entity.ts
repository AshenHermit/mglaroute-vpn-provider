import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ProviderProxy } from './provider.entity';

export type ProviderEndpointProtocol =
  | 'socks5'
  | 'http'
  | 'https'
  | 'vless'
  | 'vmess'
  | 'trojan'
  | 'ss';

@Entity('provider_proxy_endpoints')
@Index(['providerId', 'protocol', 'host', 'port'], { unique: true })
export class ProviderProxyEndpoint {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  providerId: string;

  @ManyToOne(() => ProviderProxy, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'providerId' })
  provider: ProviderProxy;

  @Column({ type: 'varchar' })
  protocol: ProviderEndpointProtocol;

  @Column()
  host: string;

  @Column({ type: 'int' })
  port: number;

  @Column({ type: 'text', nullable: true })
  configUri: string | null;

  @Column({ type: 'int', default: 0 })
  priority: number;

  @Column({ default: true })
  enabled: boolean;

  @Column({ type: 'timestamp', nullable: true })
  lastCheckedAt: Date | null;

  @Column({ type: 'boolean', nullable: true })
  lastCheckOk: boolean | null;

  @Column({ type: 'int', nullable: true })
  healthLatencyMs: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
