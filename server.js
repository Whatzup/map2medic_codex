import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

process.env.MAP2MEDIC_PROD = '1';
process.env.NODE_ENV = 'production';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const identityFile = path.join(currentDir,'dist-server','BUILD_ID');
if (fs.existsSync(identityFile)) process.env.BUILD_ID = fs.readFileSync(identityFile,'utf8').trim();
const compiledCjs = path.join(currentDir, 'dist-server', 'server.cjs');

if (fs.existsSync(compiledCjs)) {
  const require = createRequire(import.meta.url);
  require('./dist-server/server.cjs');
} else {
  throw new Error('Missing compiled Express bundle. Run npm run build first.');
}
