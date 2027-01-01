import {Controller,Get,Headers,Inject,UnauthorizedException} from '@nestjs/common';
import {Checks} from './db.js';
import {requireSession} from './accounts.js';
@Controller('api/v1/dashboard')
export class Dashboard {
 constructor(@Inject(Checks) private service:Checks){}
 @Get()
 async read(@Headers('authorization') h:string){
  const db=this.service.db;
  const u=await db.user.findFirst({where:requireSession(h),select:{id:true,profileVersion:true}});
  if(!u)throw new UnauthorizedException();
  const userId=u.id;
  return db.$transaction(async tx=>{
   const jobs=await tx.job.findMany({where:{userId},select:{id:true,title:true,company:true,country:true,source:true,createdAt:true,updatedAt:true,expires:true}});
   const current=new Map(jobs.map(j=>[j.id,j]));
   const matches=await tx.match.findMany({where:{userId,profileVersion:u.profileVersion},select:{jobId:true,jobVersion:true}});
   const apps=await tx.application.findMany({where:{userId},orderBy:{updatedAt:'desc'}});
   const counts=await tx.application.groupBy({by:['state'],where:{userId},_count:true});
   const total=(...states:string[])=>counts.filter(r=>states.includes(r.state)).reduce((s,r)=>s+r._count,0);
   const mail=await tx.mail.findMany({where:{userId},orderBy:{createdAt:'desc'}});
   const policy=await tx.automationSettings.findUniqueOrThrow({where:{id:1}});
   const sync=await tx.sourceSync.findUnique({where:{id:'Remotive'}});
   const queue=total('queued');
   const matched=new Set(matches.filter(m=>{
    const j=current.get(m.jobId);
    return j&&+j.updatedAt===+m.jobVersion&&(!j.expires||j.expires>new Date());
   }).map(m=>m.jobId)).size;
   const submitted=apps.filter(a=>a.confirmation&&!a.confirmation.startsWith('fixture:')&&a.state==='submitted').length;
   const cards={Discovered:jobs.length,Matched:matched,Queued:queue,Intervention:total('needs_intervention'),Submitted:submitted,
    Interviews:total('interview'),Failures:total('failed'),Unknown:total('unknown'),Simulated:total('simulated')};
   const notices=[sync?.error,policy.paused?'Automation is paused':null,cards.Unknown?'Reconcile uncertain outcomes before retrying':null,
    cards.Intervention?'Some vacancies need review':null].filter(Boolean);
   return {tasks:await tx.task.findMany(),cards,policy,sync,nextAllowed:sync?new Date(+sync.attempted+21600000):null,queue,cost:0,notices,jobs,apps,mail};
  },{isolationLevel:'RepeatableRead'});
 }
}
