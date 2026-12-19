import {validateProductionConfig} from '../server/productionConfig.ts';
import mysql from 'mysql2/promise';
import {MYSQL_CONFIG} from '../server/config.ts';
import {verifyDigests,schemaProbes} from '../server/schemaChecks.ts';

async function verify() {
  if(process.env.M2M_LOCAL_DB!=='1' && process.env.NODE_ENV==='production'){
    validateProductionConfig();
    if(!['localhost','127.0.0.1','::1'].includes(MYSQL_CONFIG.host) && !MYSQL_CONFIG.ssl)
      throw new Error('Remote database verification required');
  }
  const db=await mysql.createConnection({...MYSQL_CONFIG,connectTimeout:5000});
  try {
    const [rows]=await db.query<mysql.RowDataPacket[]>('SELECT name,digest FROM schema_migrations');
    if(!verifyDigests(rows)) throw Error('Migration mismatch');
    for (const probe of schemaProbes) await db.query(probe);
    console.log('Database release checks passed');
  } finally {await db.end();}
}
verify().catch(()=>{
  console.error('Database release check failed. Verify production secrets, APP_URL, TLS, connectivity, migrations and schema before restart.');
  process.exitCode=1;
});
