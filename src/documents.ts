import {assess,settings as qualitySettings} from './quality.js';
import {BadRequestException,Body,Controller,Get,Headers,Inject,Param,Post,StreamableFile,UnauthorizedException,ConflictException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {writeFile,readFile,mkdir} from 'node:fs/promises';
import {z} from 'zod';
import {Checks} from './db.js';
import type {Settings} from './app.js';
import {profile,requireSession} from './accounts.js';
import type {Job} from '@prisma/client';

export const personSchema=profile.extend({source:z.literal('user-attested')});
type Person=z.infer<typeof personSchema>;
export const template=(country:string)=>/^(nz|new zealand|au|australia)$/i.test(country)?'anz':
 /^(uae|united arab emirates)$/i.test(country)?'uae':
 /^(europe|eu|germany|france|ireland|netherlands|spain|italy|uk|united kingdom)$/i.test(country)?'europe':'general';
const sum=(buffer:Buffer)=>createHash('sha256').update(buffer).digest('hex');
export function compose(p:Person,j:Pick<Job,'company'|'title'|'description'|'country'>,kind:string,revision=0){
 const t=template(j.country);
 const target=j.title+' at '+j.company;
 const description=(j.title+' '+j.description).toLowerCase();
 const relevant=(s:string)=>Number(description.includes(s.toLowerCase()));
 const skills=p.skills.slice().sort((a,b)=>relevant(b)-relevant(a)).slice(0,15+revision*10);
 const contact=[p.email,p.phone,p.location].join(' | ');
 const history=(rows:Person['employment'])=>rows.map(r=>r.title+' - '+r.organization+' ('+r.start+' to '+(r.end||'present')+')');
 const sections=kind==='letter'?[{heading:p.name,lines:[contact]},{heading:'Application for '+target,lines:[
 'Dear Hiring Manager,','I am applying for the '+j.title+' position at '+j.company+'.',
 'My skills include '+skills.slice(0,4).join(', ')+'.',...p.achievements.slice(0,1),
 'Thank you for considering my application.','Sincerely,',p.name]}]:
 [{heading:p.name,lines:[contact,'Target role: '+target]},
 {heading:t==='anz'?'Key skills':'Skills',lines:[skills.join(', ')]},
 {heading:'Employment history',lines:history(p.employment)},
 {heading:'Projects',lines:p.projects},{heading:'Achievements',lines:p.achievements},
 {heading:'Education',lines:history(p.education)},{heading:'Certifications',lines:p.certifications},
 {heading:t==='europe'?'Language skills':'Languages',lines:p.languages}].filter(s=>s.lines.length);
 return {template:t,sections};
}
@Controller('api/v1/documents')
export class Documents {
 constructor(@Inject(Checks) readonly service:Checks,@Inject('settings') readonly settings:Settings){}
 private async owner(h?:string){
  const user=await this.service.db.user.findFirst({where:requireSession(h),select:{id:true,profile:true,profileVersion:true}});
  if(!user)throw new UnauthorizedException();
  return user;
 }
 private get dir(){return 'local-data/'+this.settings.DATA_MODE+'/generated';}
 @Get()
 async list(@Headers('authorization') h:string){
  const user=await this.owner(h);
  return this.service.db.generated.findMany({where:{userId:user.id},orderBy:{createdAt:'desc'},omit:{content:true,userId:true}});
 }
 @Post()
 async generate(@Body() body:unknown,@Headers('authorization') h:string){
  const user=await this.owner(h);
  const data=z.strictObject({matchId:z.uuid(),kind:z.enum(['resume','letter']),requested:z.boolean().default(false)}).safeParse(body);
  if(!data.success)throw new BadRequestException();
  const {kind,matchId,requested}=data.data;
  const db=this.service.db;
  const match=await db.match.findFirst({where:{id:matchId,userId:user.id,profileVersion:user.profileVersion}});
  if(!match)throw new ConflictException();
  const job=await db.job.findFirst({where:{id:match.jobId,userId:user.id,updatedAt:match.jobVersion}});
  if(!job||job.expires&&job.expires<=new Date())throw new ConflictException();
  if(kind==='letter'&&!requested&&!/cover letter required/i.test(job.description))throw new BadRequestException();
  return this.persist(match,job,personSchema.parse(user.profile),kind,0);
 }
 private async persist(match:{id:string,userId:string,profileVersion:number},job:Job,person:Person,kind:string,revision:number){
  const db=this.service.db;
  const content=compose(person,job,kind,revision);
  const result=await fetch(this.settings.AI_SERVICE_URL+'/render',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{'content-type':'application/json','x-service-key':this.settings.INTERNAL_KEY},body:JSON.stringify(content)});
  if(!result.ok)throw new BadRequestException();
  const buffer=Buffer.from(await result.arrayBuffer());
  if(buffer.subarray(0,5).toString()!=='%PDF-')throw new BadRequestException();
  const sha=sum(buffer);
  await mkdir(this.dir,{recursive:true,mode:0o700});
  const path=this.dir+'/'+sha+'.pdf';
  try{await writeFile(path,buffer,{mode:0o400,flag:'wx'});}
  catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST'||sum(await readFile(path))!==sha)throw e;}
  return db.generated.create({data:{kind,userId:match.userId,matchId:match.id,jobId:job.id,profileVersion:match.profileVersion,
   jobVersion:job.updatedAt,template:content.template+'-v1'+(revision?'-r'+revision:''),content,sha}});
 }
 @Post(':id/quality')
 async quality(@Param('id') id:string,@Body() body:unknown,@Headers('authorization') h:string){
  const user=await this.owner(h);
  const config=qualitySettings.safeParse(body);
  if(!config.success)throw new BadRequestException();
  const db=this.service.db;
  const original=await db.generated.findFirst({where:{id,userId:user.id,profileVersion:user.profileVersion}});
  if(!original)throw new ConflictException();
  const job=await db.job.findFirst({where:{id:original.jobId,userId:user.id,updatedAt:original.jobVersion}});
  if(!job)throw new ConflictException();
  const person=personSchema.parse(user.profile);
  let doc=original;
  for(let attempt=0;;attempt++){
   const revision=Number(doc.template.match(/-r([12])$/)?.[1]??0);
   const content=compose(person,job,doc.kind,revision);
   let pages:string[]=[];
   try{
    const bytes=await readFile(this.dir+'/'+doc.sha+'.pdf');
    if(sum(bytes)===doc.sha){
     const response=await fetch(this.settings.AI_SERVICE_URL+'/extract/pdf',{method:'POST',redirect:'error',signal:AbortSignal.timeout(18000),
      headers:{'x-service-key':this.settings.INTERNAL_KEY},body:new Uint8Array(bytes)});
     if(response.ok)pages=z.object({pages:z.array(z.string())}).parse(await response.json()).pages;
    }
   }catch{pages=[];}
   const result=assess(content,pages,job.description,person.email,person.phone,config.data.target);
   const report={...result,attempt,cost:0,costCap:config.data.costCap,originalId:id,sha:doc.sha};
   const row=await db.quality.create({data:{userId:user.id,documentId:doc.id,report,passed:result.passed}});
   if(result.passed||!result.supported||attempt>=config.data.maxRevisions||revision>=2||doc.kind!=='resume'||person.skills.length<=15+revision*10)return row;
   doc=await this.persist({id:doc.matchId,userId:user.id,profileVersion:user.profileVersion},job,person,doc.kind,revision+1);
  }
 }
 @Get(':id')
 async preview(@Headers('authorization') h:string,@Param('id') id:string){
  const user=await this.owner(h);
  const doc=await this.service.db.generated.findFirst({where:{id,userId:user.id}});
  if(!doc||!/^[a-f0-9]{64}$/.test(doc.sha))throw new BadRequestException();
  const data=await readFile(this.dir+'/'+doc.sha+'.pdf');
  if(sum(data)!==doc.sha)throw new ConflictException();
  return new StreamableFile(data,{type:'application/pdf',disposition:'inline; filename="'+doc.kind+'.pdf"'});
 }
}
