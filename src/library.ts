import {BadRequestException,Body,Controller,Get,Headers,Inject,Post,UnauthorizedException,UploadedFiles,UseInterceptors,ConflictException} from '@nestjs/common';
import {FilesInterceptor} from '@nestjs/platform-express';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {z} from 'zod';
import type {Settings} from './app.js';
import {Checks} from './db.js';
import {requireSession} from './accounts.js';

const output=z.object({pages:z.array(z.string()).max(40),issue:z.string().nullable()});
const choice=z.strictObject({document:z.uuid(),page:z.int().min(1),excerpt:z.string().trim().min(1).max(500),
 field:z.string().trim().min(1).max(80),value:z.string().trim().min(1).max(500),verified:z.literal(true)});
type Choice=z.infer<typeof choice>;
export function reconcile(facts:Choice[]){
 const unique=new Map<string,Choice>();
 for(const fact of facts){
  const k=fact.field.toLowerCase();
  const previous=unique.get(k);
  if(previous&&previous.value.toLowerCase()!==fact.value.toLowerCase())throw new ConflictException();
  if(!previous)unique.set(k,fact);
 }
 return [...unique.values()];
}
type FilePart={originalname:string,buffer:Buffer};
@Controller('api/v1/library')
export class Library {
 constructor(@Inject(Checks) private service:Checks,@Inject('settings') private settings:Settings){}
 private async owner(header?:string){
  const user=await this.service.db.user.findFirst({where:requireSession(header),select:{id:true,profileVersion:true}});
  if(!user)throw new UnauthorizedException();
  return user;
 }
 @Get()
 async list(@Headers('authorization') h?:string){
  const {id:userId,profileVersion}=await this.owner(h);
  const where={userId};
  const originals=await this.service.db.original.findMany({where,orderBy:{createdAt:'desc'}});
  const versions=await this.service.db.master.findMany({where,orderBy:{createdAt:'desc'}});
  return {originals,versions,profileVersion};
 }
 @Post()
 @UseInterceptors(FilesInterceptor('files',5,{limits:{fileSize:4194304,fields:0,parts:6}}))
 async upload(@UploadedFiles() files:FilePart[],@Headers('authorization') h?:string){
  const {id:userId}=await this.owner(h);
  if(!files?.length)throw new BadRequestException();
  const dir='local-data/'+this.settings.DATA_MODE+'/originals';
  await mkdir(dir,{mode:0o700,recursive:true});
  const results=[];
  for(const f of files){
   const kind=extname(f.originalname).slice(1).toLowerCase();
   if(!['pdf','docx','txt'].includes(kind)||!f.buffer.length){results.push({issue:'Unsupported or empty upload'});continue;}
   const sha=createHash('sha256').update(f.buffer).digest('hex');
   const where={userId_sha:{userId,sha}};
   const existing=await this.service.db.original.findUnique({where});
   if(existing){results.push({id:existing.id,duplicate:true});continue;}
   const response=await fetch(this.settings.AI_SERVICE_URL+'/extract/'+kind,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{'x-service-key':this.settings.INTERNAL_KEY},body:new Uint8Array(f.buffer)});
   if(!response.ok){
    await this.service.db.auditLog.create({data:{event:'extraction_failed:'+sha}});
    results.push({issue:'Invalid, oversized or unreadable '+kind});continue;
   }
   const extraction=output.parse(await response.json());
   const path=dir+'/'+sha;
   try{await writeFile(path,f.buffer,{flag:'wx',mode:0o400});}
   catch(e){
    if((e as NodeJS.ErrnoException).code!=='EEXIST'||!(await readFile(path)).equals(f.buffer))throw e;
   }
   const saved=await this.service.db.original.upsert({where,create:{userId,sha,kind,...extraction},update:{}});
   results.push({id:saved.id,issue:saved.issue});
  }
  return results;
 }
 @Post('approve')
 async approve(@Body() data:unknown,@Headers('authorization') h?:string){
  const {id:userId,profileVersion}=await this.owner(h);
  const parsed=z.array(choice).min(1).max(100).safeParse(data);
  if(!parsed.success)throw new BadRequestException();
  const docs=await this.service.db.original.findMany({where:{userId,id:{in:parsed.data.map(d=>d.document)}}});
  for(const f of parsed.data){
   const original=docs.find(d=>d.id===f.document);
   const text=original&&z.array(z.string()).parse(original.pages)[f.page-1];
   if(!text?.includes(f.excerpt)||!f.excerpt.includes(f.value))throw new BadRequestException();
  }
  const facts=reconcile(parsed.data);
  return this.service.db.master.create({data:{userId,profileVersion,facts}});
 }
}
