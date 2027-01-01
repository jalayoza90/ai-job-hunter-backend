import {BadRequestException,Controller,Body,Get,Headers,Inject,Post,UnauthorizedException,HttpException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Checks} from './db.js';
import {requireSession} from './accounts.js';
const field=z.string().trim().min(1).max(300);
const date=z.iso.datetime({offset:true}).nullable().default(null);
const entry=z.strictObject({
 title:field,company:field,country:field,location:field,url:z.url().max(2048),
 description:z.string().trim().min(1).max(50000),contact:z.email().nullable().default(null),
 eligibility:z.string().max(2000).default('Unknown'),posted:date,expires:date
});
export function canonical(value:string){
 const url=new URL(value);
 if(url.protocol!=='https:'||url.username||url.password)throw new BadRequestException();
 url.hash='';
 for(const k of [...url.searchParams.keys()])if(/^utm_|^(fbclid|gclid)$/i.test(k))url.searchParams.delete(k);
 url.searchParams.sort();
 return url.href;
}
export function fingerprint(data:{title:string,company:string,location:string,country:string}){
 const parts=[data.company,data.title,data.location,data.country].map(s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim());
 return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export interface Connector {
 name:string;countries:string[];permission:string;pagination:string;minHours:number;
 load():Promise<{external:string,data:z.infer<typeof entry>}[]>;
}
const raw=z.object({jobs:z.array(z.object({id:z.number().int(),url:z.url(),title:field,company_name:field,candidate_required_location:field,description:z.string(),publication_date:z.string()})).max(25)});
export function parseFeed(payload:unknown){
 return raw.parse(payload).jobs.map(row=>{
  if(new URL(row.url).hostname!=='remotive.com')throw new Error('Unexpected link');
  const posted=new Date(/(Z|[+-]\d\d:\d\d)$/.test(row.publication_date)?row.publication_date:row.publication_date+'Z');
  return {external:String(row.id),data:entry.parse({
   title:row.title,company:row.company_name,url:canonical(row.url),posted:posted.toISOString(),
   country:row.candidate_required_location,location:'Remote',
   description:row.description.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
  })};
 });
}
export const remotive:Connector={
 name:'Remotive',permission:'public read only',countries:['Worldwide'],pagination:'latest 25',minHours:6,
 async load(){
  const response=await fetch('https://remotive.com/api/remote-jobs?limit=25',{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('Source unavailable');
  return parseFeed(await response.json());
 }
};
@Controller('api/v1/jobs')
export class Jobs {
 constructor(@Inject(Checks) private service:Checks,@Inject('feed') private feed:Connector){}
 private async owner(header?:string){
  const user=await this.service.db.user.findFirst({where:requireSession(header),select:{id:true}});
  if(!user)throw new UnauthorizedException();
  return user.id;
 }
 @Get()
 async list(@Headers('authorization') header?:string){
  const userId=await this.owner(header);
  const {name,countries,permission,pagination,minHours}=this.feed;
  return {source:{name,countries,permission,pagination,minHours,sync:await this.service.db.sourceSync.findUnique({where:{id:name}})},
   jobs:await this.service.db.job.findMany({where:{userId},orderBy:{updatedAt:'desc'}})};
 }
 @Post()
 async manual(@Body() body:unknown,@Headers('authorization') header?:string){
  const userId=await this.owner(header);
  const result=entry.safeParse(body);
  if(!result.success)throw new BadRequestException();
  return this.store(userId,'Manual',canonical(result.data.url),result.data);
 }
 private async store(userId:string,source:string,external:string,data:z.infer<typeof entry>){
  const db=this.service.db;
  const url=canonical(data.url);
  const fp=fingerprint(data);
  const fields={...data,url,fingerprint:fp};
  return db.$transaction(async tx=>{
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(40913)`;
   const existing=await tx.job.findFirst({where:{userId,OR:[{url},{source,external}]}});
   if(existing){
    if(existing.source!==source)return existing;
    if(Object.entries(fields).every(([k,v])=>JSON.stringify(Reflect.get(existing,k))===JSON.stringify(v)))return existing;
    return tx.job.update({where:{id:existing.id},data:fields});
   }
   const duplicates=await tx.job.updateMany({where:{userId,fingerprint:fp},data:{ambiguous:true}});
   return tx.job.create({data:{userId,source,external,...fields,ambiguous:duplicates.count>0}});
  });
 }
 @Post('sync')
 async sync(@Headers('authorization') header?:string){
  const userId=await this.owner(header);
  return this.syncOwner(userId);
 }
 async syncOwner(userId:string){
  const db=this.service.db.sourceSync;
  const id=this.feed.name;
  const now=new Date();
  await db.upsert({where:{id},create:{id,attempted:new Date(0)},update:{}});
  const claim=await db.updateMany({where:{id,attempted:{lte:new Date(now.getTime()-this.feed.minHours*3600000)}},data:{attempted:now}});
  if(!claim.count)throw new HttpException('Cooldown',429);
  try{
   const rows=await this.feed.load();
   for(const row of rows)await this.store(userId,id,row.external,row.data);
   await db.update({where:{id},data:{success:new Date(),error:null}});
   return {processed:rows.length};
  }catch{
   await db.update({where:{id},data:{error:'Sync failed. Retry after cooldown.'}});
   throw new HttpException('Sync failed',502);
  }
 }
}
