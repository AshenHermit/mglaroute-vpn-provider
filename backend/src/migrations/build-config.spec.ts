import * as fs from 'fs';
import * as path from 'path';

describe('production build configuration', () => {
  it('excludes jest specs from the emitted dist output', () => {
    const configPath = path.join(__dirname, '..', '..', 'tsconfig.build.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    expect(config.exclude).toEqual(
      expect.arrayContaining([expect.stringContaining('spec.ts')]),
    );
  });

  it('runs migrations from the freshly built backend image', () => {
    const composePath = path.join(__dirname, '..', '..', '..', 'docker-compose.prod.yml');
    const compose = fs.readFileSync(composePath, 'utf8');
    const backendBlock = compose.match(/^  backend:\r?\n([\s\S]*?)(?=^  [a-z]|\z)/m)?.[1] ?? '';
    const migrateBlock = compose.match(/^  migrate:\r?\n([\s\S]*?)(?=^  [a-z]|\z)/m)?.[1] ?? '';

    expect(backendBlock).toContain('image: mglaroute-vpn-provider-backend:latest');
    expect(migrateBlock).toContain('image: mglaroute-vpn-provider-backend:latest');
    expect(migrateBlock).not.toContain('build:');
  });
});
