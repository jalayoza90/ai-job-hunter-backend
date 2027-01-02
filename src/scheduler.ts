import {Inject,Injectable,Logger} from '@nestjs/common';
import {Interval} from '@nestjs/schedule';
import {randomUUID} from 'node:crypto';
import {networkInterfaces} from 'node:os';
import {resolve4} from 'node:dns/promises';
import type {Settings} from './app.js';
import {Checks} from './db.js';
import {Jobs,remotive} from './jobs.js';
import {Documents,personSchema} from './documents.js';
import {snapshot} from './backup.js';
import {lock} from './policy.js';
export const backoff=(n:number)=>Math.min(3600000,60000*2**Math.min(6,n));
@Injectable()
export class Scheduler{
 private busy=false;
 constructor(@Inject(Checks) private service:Checks,@Inject('settings') private settings:Settings){}
 async online(){
  if(!Object.values(networkInterfaces()).flat().some(a=>a&&!a.internal))return false;
  // Resolve a host only. Do not fetch a feed or contact a mailbox to check connectivity.
  try{return (await resolve4('remotive.com')).length>0;}catch{return false;}
 }
 @Interval(60000)
 async tick(){
  if(this.busy||this.settings.SCHEDULE!=='on')return;
  this.busy=true;
  try{if(await this.online())await this.scan(new Date());}catch{Logger.error('Schedule scan failed');}finally{this.busy=false;}
 }
 async scan(now:Date){
  const db=this.service.db;
  const periods:Record<string,number>={discovery:this.settings.DISCOVERY_MINUTES,mail:this.settings.MAIL_MINUTES,documents:15,backup:this.settings.BACKUP_MINUTES};
  for(const name of Object.keys(periods)){
   const owner=randomUUID();
   const claimed=await db.$transaction(async tx=>{
    await lock(tx);
    if((await tx.automationSettings.findUniqueOrThrow({where:{id:1}})).paused)return false;
    await tx.task.upsert({where:{name},create:{name,due:now},update:{}});
    return (await tx.task.updateMany({where:{name,due:{lte:now},OR:[{lease:null},{lease:{lt:now}}]},data:{owner,lease:new Date(+now+300000)}})).count===1;
   });
   if(!claimed)continue;
   const task=await db.task.findUniqueOrThrow({where:{name}});
   let result='complete';
   let failures=0;
   try{result=await this.execute(name);}
   catch{result='retry';failures=task.failures+1;}
   const due=new Date(+now+(failures?backoff(failures-1):periods[name]*60000));
   await db.task.updateMany({where:{name,owner},data:{last:now,failures,result,due,lease:null,owner:null}});
   Logger.log(name+' '+result+' last '+now.toISOString()+' next '+due.toISOString(),'Schedule');
  }
 }
 async execute(name:string){
  const db=this.service.db;
  if(name==='backup'){
   await snapshot(db,'local-data/'+this.settings.DATA_MODE,Buffer.from(this.settings.BACKUP_KEY,'hex'));
   return 'encrypted';
  }
  if(name==='mail')return 'blocked: consent required';
  const user=await db.user.findFirst({select:{id:true,profile:true,profileVersion:true}});
  if(!user)return 'no account';
  if(name==='discovery'){
   if(this.settings.DISCOVERY!=='on')return 'source disabled';
   const prior=await db.sourceSync.findUnique({where:{id:remotive.name}});
   if(prior&&Date.now()-+prior.attempted<21600000)return 'cooldown';
   await new Jobs(this.service,remotive).syncOwner(user.id);
   return 'synced';
  }
  const person=personSchema.safeParse(user.profile);
  if(!person.success)return 'profile required';
  const matches=await db.match.findMany({where:{userId:user.id,eligible:true,profileVersion:user.profileVersion},orderBy:{createdAt:'desc'}});
  let count=0;
  for(const m of matches){
   if(count>=2)break;
   const job=await db.job.findFirst({where:{id:m.jobId,userId:user.id,ambiguous:false,updatedAt:m.jobVersion}});
   if(!job||job.expires&&job.expires<=new Date())continue;
   if(await db.generated.findFirst({where:{userId:user.id,jobId:job.id,jobVersion:job.updatedAt,profileVersion:user.profileVersion,kind:'resume'}}))continue;
   await new Documents(this.service,this.settings).persist(m,job,person.data,'resume',0);
   count++;
  }
  return 'generated '+count;
 }
}
