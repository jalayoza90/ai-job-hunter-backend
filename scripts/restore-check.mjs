import pg from 'pg';
import {randomBytes,createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {strict as assert} from 'node:assert';
import {Checks} from '../dist/db.js';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {tables,snapshot,restore} from '../dist/backup.js';
import {config} from '../dist/app.js';

const env=config.parse(process.env);
assert.equal(env.DATA_MODE,'test');
assert.match(new URL(env.DATABASE_URL).pathname,/^\/hunter_test_[a-f0-9]{12}$/);
const source=new Checks(env);
const key=Buffer.from(env.BACKUP_KEY,'hex');
const name='hunter_restore_'+randomBytes(6).toString('hex');
const destination='local-data/test/'+name;
const admin=new pg.Client({user:'owner',password:(await readFile('local-data/test/admin','utf8')).trim(),database:'postgres',host:'127.0.0.1',port:5433});
const url=new URL(env.DATABASE_URL);
url.pathname='/'+name;
const target=new PrismaClient({adapter:new PrismaPg({connectionString:url.href,max:2})});
try{
 const dir=await snapshot(source.db,'local-data/test',key);
 assert.equal((await stat(dir+'/manifest.enc')).mode&0o777,0o600);
 await assert.rejects(restore(source.db,dir,destination,key),/isolated/);
 await admin.connect();
 await admin.query('CREATE DATABASE '+name+' OWNER hunter');
 execFileSync('node_modules/.bin/prisma',['migrate','deploy'],{env:{...process.env,DATABASE_URL:url.href},stdio:'ignore'});
 await assert.rejects(restore(target,dir,destination,randomBytes(32)));
 await restore(target,dir,destination,key);
 for(const table of tables){
  const query='SELECT count(*)::int AS n FROM "'+table+'"';
  assert.deepEqual(await target.$queryRawUnsafe(query),await source.db.$queryRawUnsafe(query),table);
 }
 for(const [rows,dir,ext] of [[await target.original.findMany(),'originals',''],[await target.generated.findMany(),'generated','.pdf']]){
  assert.ok(rows.length);
  for(const row of rows){
   const file=await readFile(destination+'/'+dir+'/'+row.sha+ext);
   assert.equal(createHash('sha256').update(file).digest('hex'),row.sha);
  }
 }
 const policy=await target.automationSettings.findFirstOrThrow();
 assert.ok(policy.paused&&!policy.automationEnabled);
 const user=await target.user.findFirstOrThrow();
 assert.ok(!user.sessionHash&&!user.recoveryHash);
 console.log('Encrypted isolated restore verified for',tables.length,'tables, originals and PDFs, disabled automation and invalid key refusal');
}finally{await Promise.all([target.$disconnect(),source.onModuleDestroy(),admin.end()]);}
