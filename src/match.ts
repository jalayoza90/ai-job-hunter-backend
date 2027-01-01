import {BadRequestException,Body,Controller,Get,Headers,Inject,Post,UnauthorizedException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Checks} from './db.js';
import {profile,requireSession} from './accounts.js';
import type {Job} from '@prisma/client';

const categories=['skills','experience','responsibilities','leadership','industry','location'] as const;
const weights=[30,20,20,15,10,5];
const options=z.strictObject({
 jobId:z.uuid(),weights:z.array(z.int().min(0).max(100)).length(6).refine(w=>w.reduce((s,v)=>s+v,0)===100).default(weights),
 threshold:z.int().min(0).max(100).default(80),
 review:z.enum(['unknown','verified','ineligible']).default('unknown'),
 reason:z.string().trim().max(500).default(''),override:z.int().min(0).max(100).optional()
}).refine(o=>(o.override===undefined&&o.review==='unknown')||o.reason.length>0);
const verified=profile.extend({source:z.literal('user-attested')});
type Person=z.infer<typeof profile>;
const words=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu,' ').trim();
const includes=(s:string,v:string)=>!!words(v)&&(' '+words(s)+' ').includes(' '+words(v)+' ');
export function score(person:Person,job:Pick<Job,'country'|'title'|'description'|'eligibility'|'expires'|'ambiguous'>,input:z.infer<typeof options>){
 const lines=(job.description+'\n'+job.eligibility).split(/[\n;.!?]+\s*/).map(s=>s.trim()).filter(Boolean);
 const mandatory=lines.filter(s=>/\b(must|required|mandatory|visa|authorization|essential|minimum)\b/i.test(s));
 const preferred=lines.filter(s=>/\b(preferred|bonus|desirable|nice to have)\b/i.test(s));
 const area=person.countries.find(c=>words(c.country)===words(job.country));
 const evidence=[
 person.skills,person.employment.map(e=>e.title),[...person.projects,...person.achievements],
 [...person.achievements,...person.employment.map(e=>e.title)].filter(x=>/\b(led|leader|manager|director|head|managed|supervised)\b/i.test(x)),
 person.employment.map(e=>e.organization),[person.location,...person.countries.filter(c=>c.relocate).map(c=>c.country)]];
 const sections=categories.map((category,i)=>{
  const explicit=lines.filter(l=>l.toLowerCase().startsWith(category+':')).flatMap(l=>l.slice(category.length+1).split(',')).map(x=>x.trim()).filter(Boolean);
  const targets=explicit.length?explicit:i===5?[job.country]:[job.title+' '+job.description];
  const matches=targets.map(t=>({criterion:t.slice(0,500),evidence:evidence[i].filter(e=>includes(t,e)||(explicit.length>0&&includes(e,t)))}));
  const matched=matches.filter(m=>m.evidence.length);
  return {category,weight:input.weights[i],matched,missing:matches.filter(m=>!m.evidence.length).map(m=>m.criterion),
   points:input.weights[i]*matched.length/matches.length};
 });
 const calculated=Math.round(sections.reduce((n,s)=>n+s.points,0));
 const finalScore=input.override??calculated;
 const blockers:string[]=[];
 if(area?.authorization!=='authorized')blockers.push('Country work authorization unverified');
 if(!person.roles.some(role=>includes(job.title,role)))blockers.push('Role outside preferences');
 if(input.review!=='verified')blockers.push('Mandatory review: '+input.review);
 if(job.ambiguous)blockers.push('Possible duplicate');
 if(job.expires&&job.expires<=new Date())blockers.push('Expired');
 if(finalScore<Math.max(80,input.threshold))blockers.push('Below policy threshold');
 return {sections,calculated,score:finalScore,mandatory,preferred,blockers,eligible:!blockers.length,criteria:input};
}
@Controller('api/v1/matches')
export class Matches{
 constructor(@Inject(Checks) private service:Checks){}
 private async user(header?:string){
  const person=await this.service.db.user.findFirst({where:requireSession(header),select:{id:true,profile:true,profileVersion:true}});
  if(!person)throw new UnauthorizedException();
  return person;
 }
 @Get()
 async list(@Headers('authorization') header?:string){
  const user=await this.user(header);
  const db=this.service.db;
  const rows=await db.match.findMany({where:{userId:user.id,profileVersion:user.profileVersion},orderBy:[{score:'desc'},{createdAt:'desc'}]});
  const jobs=await db.job.findMany({where:{userId:user.id}});
  return rows.filter(m=>jobs.some(j=>j.id===m.jobId&&+j.updatedAt===+m.jobVersion&&(!j.expires||j.expires>new Date())));
 }
 @Post()
 async rank(@Headers('authorization') header:string,@Body() body:unknown){
  const user=await this.user(header);
  const person=verified.safeParse(user.profile);
  const params=options.safeParse(body);
  if(!person.success||!params.success)throw new BadRequestException();
  const db=this.service.db;
  const job=await db.job.findFirst({where:{id:params.data.jobId,userId:user.id}});
  if(!job)throw new BadRequestException();
  const cacheKey=createHash('sha256').update(JSON.stringify([user.id,user.profileVersion,job.updatedAt,params.data,!!job.expires&&job.expires<=new Date()])).digest('hex');
  const report=score(person.data,job,params.data);
  return db.$transaction(async tx=>{
   const result=await tx.match.upsert({where:{cacheKey},update:{},create:{
    cacheKey,jobId:job.id,userId:user.id,profileVersion:user.profileVersion,jobVersion:job.updatedAt,report,score:report.score,eligible:report.eligible}});
   if(params.data.review!=='unknown'||params.data.override!==undefined)
    await tx.auditLog.create({data:{event:'match_review:'+result.id}});
   return result;
  });
 }
}
