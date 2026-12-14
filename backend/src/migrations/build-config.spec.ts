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
});
