import {apiFixture} from "./adapters.js";
import {BadRequestException,Body,Controller,Get,Headers,Inject,Post,UnauthorizedException} from '@nestjs/common';
import type {Prisma,AutomationSettings} from '@prisma/client';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Checks} from './db.js';
import {requireSession} from './accounts.js';
import type {Settings} from './app.js';
import {GmailApi,composeMail} from './gmail.js';
import {personSchema} from './documents.js';

export const windows=(now:Date)=>{
 const offset=330*60000;
 const midnight=new Date(Math.floor((+now+offset)/86400000)*86400000);
 return {day:new Date(+midnight-offset),week:new Date(+midnight-offset-((midnight.getUTCDay()+6)%7)*86400000)};
};
export function capacity(today:number,week:number,policy:Pick<AutomationSettings,'dailyApplicationLimit'|'weeklyApplicationLimit'>){
 return today<Math.min(20,policy.dailyApplicationLimit)&&week<Math.min(100,policy.weeklyApplicationLimit);
}
export async function lock(tx:Prisma.TransactionClient){
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(40914)`;
}
export async function room(tx:Prisma.TransactionClient,policy:AutomationSettings,now:Date){
 const {day,week}=windows(now);
 return capacity(await tx.application.count({where:{reservedAt:{gte:day}}}),await tx.application.count({where:{reservedAt:{gte:week}}}),policy);
}
const attempt=z.strictObject({documentId:z.uuid(),route:z.enum(['email','api','browser']),approved:z.boolean().default(false),
 answersVerified:z.boolean(),captcha:z.boolean().default(false),outcome:z.enum(['confirmed','unknown','failed']).default('confirmed')});
const change=z.strictObject({paused:z.boolean(),mode:z.enum(['FULL_AUTO','SEMI_AUTO','MANUAL'])});
export const transitions:Record<string,string[]>={
 simulated:['interview','rejected','withdrawn'],interview:['offer','rejected','withdrawn'],offer:['withdrawn'],
 unknown:['failed','simulated'],failed:['withdrawn'],needs_intervention:['withdrawn']
};
export function policyBlock(mode:string,approved:boolean,authorized:boolean,captcha:boolean,answers:boolean){
 if(captcha||!answers)return 'Unresolved questions or access challenge';
 if(!authorized)return 'No authorized route';
 if(!['FULL_AUTO','SEMI_AUTO','MANUAL'].includes(mode)||mode!=='FULL_AUTO'&&!approved)return 'Manual approval required';
 return null;
}
@Controller('api/v1/applications')
export class Applications{
 constructor(@Inject(Checks) private service:Checks,@Inject('settings') private settings:Settings){}
 private async owner(h:string){
  const u=await this.service.db.user.findFirst({where:requireSession(h),select:{id:true,profileVersion:true,profile:true}});
  if(!u)throw new UnauthorizedException();
  return u;
 }
 @Get()
 async list(@Headers('authorization') h:string){
  const u=await this.owner(h);
  return this.service.db.application.findMany({where:{userId:u.id},orderBy:{updatedAt:'desc'}});
 }
 @Post('settings')
 async settingsChange(@Headers('authorization') h:string,@Body() body:unknown){
  await this.owner(h);
  const patch=change.safeParse(body);
  if(!patch.success)throw new BadRequestException();
  return this.service.db.$transaction(async tx=>{
   await lock(tx);
   await tx.auditLog.create({data:{event:'policy:'+patch.data.mode+':paused='+patch.data.paused}});
   return tx.automationSettings.update({where:{id:1},data:patch.data});
  });
 }
 @Post('track')
 async track(@Headers('authorization') h:string,@Body() body:unknown){
  const user=await this.owner(h);
  const data=z.strictObject({id:z.uuid(),state:z.string(),evidence:z.string().trim().min(1).max(500)}).safeParse(body);
  if(!data.success)throw new BadRequestException();
  const {id,state,evidence}=data.data;
  return this.service.db.$transaction(async tx=>{
   await lock(tx);
   const row=await tx.application.findFirst({where:{id,userId:user.id}});
   if(!row||!transitions[row.state]?.includes(state))throw new BadRequestException();
   await tx.auditLog.create({data:{event:'track:'+id+':'+state+':'+evidence}});
   return tx.application.update({where:{id},data:{state,confirmation:row.state==='unknown'&&state==='simulated'?'fixture:'+evidence:row.confirmation}});
  });
 }
 @Post()
 async simulate(@Headers('authorization') h:string,@Body() body:unknown){
  const u=await this.owner(h);
  const parsed=attempt.safeParse(body);
  if(!parsed.success)throw new BadRequestException();
  const a=parsed.data;
  const db=this.service.db;
  return db.$transaction(async tx=>{
   await lock(tx);
   const policy=await tx.automationSettings.findUniqueOrThrow({where:{id:1}});
   const doc=await tx.generated.findFirst({where:{id:a.documentId,userId:u.id,kind:'resume'}});
   if(!doc)throw new BadRequestException();
   const job=await tx.job.findFirstOrThrow({where:{id:doc.jobId,userId:u.id}});
   const existing=await tx.application.findFirst({where:{userId:u.id,OR:[{jobId:job.id},{fingerprint:job.fingerprint}]}});
   if(existing?.reservedAt||existing?.state==='withdrawn')return existing;
   const match=await tx.match.findFirst({where:{id:doc.matchId,userId:u.id}});
   const quality=await tx.quality.findFirst({where:{documentId:doc.id,userId:u.id},orderBy:{createdAt:'desc'}});
   const draft=await tx.mail.findFirst({where:{userId:u.id,jobId:job.id,documentId:doc.id}});
   const allowed=a.route==='email'?!!draft&&policy.automaticRecruiterEmails&&draft.recipient===job.contact:
    this.settings.DATA_MODE==='test'&&new URL(job.url).hostname==='example.org';
   const now=new Date();
   const person=personSchema.safeParse(u.profile);
   const bytes=await readFile('local-data/'+this.settings.DATA_MODE+'/generated/'+doc.sha+'.pdf').catch(()=>null);
   const reason=policy.paused?'Paused':policyBlock(policy.mode,a.approved,allowed,a.captcha,a.answersVerified)??
    (!person.success||!match?.eligible||match.score<Math.max(80,policy.minimumMatchScore)?'Eligibility or score':
    !quality?.passed||!bytes||createHash('sha256').update(bytes).digest('hex')!==doc.sha?'Quality check required':
    doc.profileVersion!==u.profileVersion||+doc.jobVersion!==+job.updatedAt||job.ambiguous||job.expires&&job.expires<=now?'Stale or ambiguous':
    !await room(tx,policy,now)?'Quota reached':null);
   const values={documentId:doc.id,jobId:job.id,route:a.route,state:reason?'needs_intervention':'queued',reason,reservedAt:reason?null:now};
   const row=existing?await tx.application.update({where:{id:existing.id},data:values}):
    await tx.application.create({data:{...values,userId:u.id,fingerprint:job.fingerprint}});
   await tx.auditLog.create({data:{event:'dry:'+row.id+':'+row.state}});
   if(reason||!bytes||!person.success)return row;
   let confirmation=null;
   if(a.outcome==='confirmed'){
    if(a.route==='email'&&draft){
     const mail=composeMail(draft.recipient,job.title,job.company,person.data.name,bytes);
     const mock=new GmailApi(async()=>Response.json({id:'fixture:'+row.id,threadId:row.id}));
     confirmation=(await mock.simulateSend(mail.raw,'fixture')).id;
     await tx.mail.update({where:{id:draft.id},data:{messageId:confirmation,status:'simulated'}});
    }else if(a.route==="api")confirmation=await apiFixture(row.id,async id=>Response.json({id,confirmed:true}));else confirmation="fixture:browser:"+row.id;
   }
   const state=confirmation?'simulated':a.outcome;
   await tx.auditLog.create({data:{event:'dry:'+row.id+':'+state}});
   return tx.application.update({where:{id:row.id},data:{state,confirmation}});
  },{timeout:12000});
 }
}
