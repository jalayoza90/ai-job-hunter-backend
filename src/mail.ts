import {Body,Controller,Get,Headers,Inject,Post,ForbiddenException,ConflictException,UnauthorizedException} from '@nestjs/common';
import {z} from 'zod';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Checks} from './db.js';
import {requireSession} from './accounts.js';
import type {Settings} from './app.js';
import {personSchema} from './documents.js';
import {classify,composeMail} from './gmail.js';
@Controller('api/v1/mail')
export class Mail {
 constructor(@Inject(Checks) private service:Checks,@Inject('settings') private settings:Settings){}
 private async user(h:string){
  const u=await this.service.db.user.findFirst({where:requireSession(h),select:{id:true,profile:true,profileVersion:true}});
  if(!u)throw new UnauthorizedException();
  return u;
 }
 @Get()
 async list(@Headers('authorization') h:string){
  return this.service.db.mail.findMany({where:{userId:(await this.user(h)).id},orderBy:{createdAt:'desc'}});
 }
 @Post()
 async draft(@Headers('authorization') h:string,@Body() body:unknown){
  const u=await this.user(h);
  const db=this.service.db;
  const input=z.strictObject({documentId:z.uuid(),recipient:z.email(),verified:z.literal(true),provenance:z.url().startsWith('https://')}).safeParse(body);
  if(!input.success)throw new ForbiddenException();
  const {documentId,recipient,provenance}=input.data;
  const doc=await db.generated.findFirst({where:{id:documentId,userId:u.id,profileVersion:u.profileVersion,kind:'resume'}});
  const qa=await db.quality.findFirst({where:{documentId,userId:u.id},orderBy:{createdAt:'desc'}});
  if(!doc||!qa?.passed)throw new ForbiddenException();
  const j=await db.job.findFirst({where:{id:doc.jobId,userId:u.id,updatedAt:doc.jobVersion,ambiguous:false}});
  if(!j||j.contact!==recipient||j.url!==provenance||j.expires&&j.expires<=new Date())throw new ForbiddenException();
  const pdf=await readFile('local-data/'+this.settings.DATA_MODE+'/generated/'+doc.sha+'.pdf');
  if(createHash('sha256').update(pdf).digest('hex')!==doc.sha)throw new ForbiddenException();
  const {subject,body:text,raw}=composeMail(recipient,j.title,j.company,personSchema.parse(u.profile).name,pdf);
  const messageId='dry-'+createHash('sha256').update(raw).digest('hex');
  if(await db.mail.findFirst({where:{userId:u.id,jobId:j.id}}))throw new ConflictException();
  return db.mail.create({data:{userId:u.id,jobId:j.id,documentId,recipient,subject,body:text,status:'draft',messageId}});
 }
 @Post('fixture-reply')
 async reply(@Headers('authorization') h:string,@Body() body:unknown){
  const user=await this.user(h);
  const input=z.strictObject({messageId:z.string(),sender:z.email(),text:z.string().max(5000)}).safeParse(body);
  if(this.settings.DATA_MODE!=='test'||!input.success)throw new ForbiddenException();
  const {messageId,sender,text}=input.data;
  const row=await this.service.db.mail.findFirst({where:{messageId,recipient:sender,userId:user.id}});
  if(!row)throw new ForbiddenException();
  return this.service.db.mail.update({where:{id:row.id},data:{reply:classify(text)}});
 }
}
