import type {PrismaClient} from '@prisma/client';
import {createHash,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {seal,unseal} from './gmail.js';

export const tables=['users','user_settings','automation_settings','audit_logs','automation_runs','uploaded_documents','master_profile_versions','jobs','source_syncs','job_matches','generated_documents','ats_reports','email_messages','applications','scheduled_tasks'] as const;
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
type Snapshot=Record<string,Record<string,unknown>[]>;
export async function snapshot(db:PrismaClient,base:string,key:Buffer){
 const root=base+'/backups';
 await mkdir(root,{recursive:true,mode:0o700});
 const dir=await mkdtemp(root+'/'+Date.now()+'-');
 const records:Snapshot={};
 await db.$transaction(async tx=>{
  for(const name of tables){
   const rows=await tx.$queryRawUnsafe<{value:Record<string,unknown>}[]>('SELECT to_jsonb(t) AS value FROM "'+name+'" t');
   records[name]=rows.map(r=>r.value);
  }
 },{isolationLevel:'RepeatableRead',timeout:30000});
 for(const row of records.users){
  row.sessionHash=null;row.sessionUntil=null;row.recoveryHash=null;row.recoveryUntil=null;
 }
 for(const row of records.automation_settings){row.automationEnabled=false;row.paused=true;}
 for(const row of records.scheduled_tasks){row.owner=null;row.lease=null;}
 const files:Record<string,string>={};
 for(const name of ['uploaded_documents','generated_documents']){
  for(const row of records[name]){
   const sha=String(row.sha);
   if(!/^[a-f0-9]{64}$/.test(sha))throw Error('Invalid file reference');
   const path=name==='uploaded_documents'?'originals/'+sha:'generated/'+sha+'.pdf';
   if(files[path])continue;
   const bytes=await readFile(base+'/'+path);
   if(hash(bytes)!==sha)throw Error('Document digest mismatch');
   files[path]=sha;
   await writeFile(dir+'/'+sha,seal(bytes.toString('base64'),key),{mode:0o600});
  }
 }
 await writeFile(dir+'/manifest.enc',seal(JSON.stringify({version:1,records,files}),key),{mode:0o600,flag:'wx'});
 return dir;
}

export async function restore(db:PrismaClient,dir:string,destination:string,key:Buffer){
 const [{name}]=await db.$queryRaw<{name:string}[]>`SELECT current_database() AS name`;
 if(!/^hunter_restore_[a-f0-9]{12}$/.test(name))throw Error('Fresh isolated restore database required');
 const data=JSON.parse(unseal(await readFile(dir+'/manifest.enc'),key)) as {version:number,files:Record<string,string>,records:Snapshot};
 if(data.version!==1)throw Error('Unsupported backup');
 await mkdir(destination,{mode:0o700});
 for(const sub of ['originals','generated'])await mkdir(destination+'/'+sub,{mode:0o700});
 for(const [path,sha] of Object.entries(data.files)){
  if(!/^[a-f0-9]{64}$/.test(sha)||!['originals/'+sha,'generated/'+sha+'.pdf'].includes(path))throw Error('Invalid path');
  const bytes=Buffer.from(unseal(await readFile(dir+'/'+sha),key),'base64');
  if(hash(bytes)!==sha)throw Error('Corrupt backup');
  await writeFile(destination+'/'+path,bytes,{flag:'wx',mode:0o400});
 }
 await db.$transaction(async tx=>{
  for(const name of tables){
   const rows=data.records[name];
   if(name==='automation_settings'){
    const v=rows[0];
    await tx.automationSettings.update({where:{id:1},data:{paused:true,automationEnabled:false,mode:String(v.mode),
     automaticRecruiterEmails:v.automaticRecruiterEmails===true,minimumMatchScore:Number(v.minimumMatchScore),
     dailyApplicationLimit:Number(v.dailyApplicationLimit),weeklyApplicationLimit:Number(v.weeklyApplicationLimit)}});
    continue;
   }
   await tx.$executeRawUnsafe('INSERT INTO "'+name+'" SELECT * FROM jsonb_populate_recordset(NULL::"'+name+'", $1::jsonb)',JSON.stringify(rows));
  }
 },{timeout:30000});
}
export const backupKey=()=>randomBytes(32);
