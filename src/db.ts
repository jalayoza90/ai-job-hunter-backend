import {Injectable,Inject} from '@nestjs/common';
import {PrismaPg} from '@prisma/adapter-pg';
import {PrismaClient} from '@prisma/client';
import type {Settings} from './app.js';
@Injectable()
export class Checks {
 readonly db:PrismaClient;
 constructor(@Inject('settings') private settings:Settings){
  this.db=new PrismaClient({adapter:new PrismaPg({connectionString:settings.DATABASE_URL,connectionTimeoutMillis:2000,query_timeout:2500,max:3})});
 }
 async onModuleDestroy(){await this.db.$disconnect();}
 async database(){return !!await this.db.automationSettings.findUnique({where:{id:1}});}
 async ai(){
  const result=await fetch(this.settings.AI_SERVICE_URL+'/health',{signal:AbortSignal.timeout(2500),redirect:'error'});
  return result.ok && (await result.json()).status==='ok';
 }
}
