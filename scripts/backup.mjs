// Run manually against this project's running private development cluster only.
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {snapshot,restore} from '../dist/backup.js';

process.umask(0o077);
const root='local-data/dev';
const get=async name=>{
 const value=(await readFile(root+'/'+name,'utf8')).trim();
 if(!/^[0-9a-f]{64}$/.test(value))throw Error('Unexpected private file');
 return value;
};
const key=Buffer.from(await get('backup-key'),'hex');
const action=process.argv[2];
const folder=process.argv[3];
const dbName=action==='snapshot'?'hunter':'hunter_restore_'+randomBytes(6).toString('hex');
const connectionString='postgresql://hunter:'+await get('app')+'@127.0.0.1:5433/'+dbName;
const db=new PrismaClient({adapter:new PrismaPg({connectionString,max:2})});
try{
 if(action==='snapshot'){
  console.log('Backup written to',await snapshot(db,root,key));
 }else if(action==='restore'&&/^\d{13}-[A-Za-z0-9_-]{6}$/.test(folder)){
  const owner=new pg.Client({user:'owner',password:await get('admin'),host:'127.0.0.1',port:5433,database:'postgres'});
  try{
   await owner.connect();
   await owner.query('CREATE DATABASE '+dbName+' OWNER hunter');
  }finally{await owner.end();}
  execFileSync('node_modules/.bin/prisma',['migrate','deploy'],{env:{...process.env,DATABASE_URL:connectionString},stdio:'ignore'});
  await restore(db,root+'/backups/'+folder,root+'/'+dbName,key);
  console.log('Paused recovery copy created in database',dbName,'and directory',root+'/'+dbName);
 }else throw Error('Use snapshot or restore with a backup directory name');
}finally{await db.$disconnect();}
