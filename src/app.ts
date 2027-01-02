import {ScheduleModule} from '@nestjs/schedule';
import {Scheduler} from './scheduler.js';
import {Dashboard} from "./dashboard.js";
import {Applications} from "./policy.js";
import {Mail} from "./mail.js";
import {Documents} from "./documents.js";
import {Matches} from "./match.js";
import {Jobs,remotive} from "./jobs.js";
import {Library} from "./library.js";
import 'reflect-metadata';
import {Controller,Get,Module,Inject,Catch,HttpException,Logger} from '@nestjs/common';
import type {ExceptionFilter, ArgumentsHost} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {SwaggerModule,DocumentBuilder} from '@nestjs/swagger';
import {Checks} from './db.js';
import {Accounts} from './accounts.js';
import {z} from 'zod';

const origins=['http://127.0.0.1:4200','http://localhost:4200'] as const;
export const config=z.object({
 SCHEDULE:z.enum(['off','on']).default('off'),
 DISCOVERY:z.enum(['off','on']).default('off'),
 DISCOVERY_MINUTES:z.coerce.number().int().min(360).default(360),
 MAIL_MINUTES:z.coerce.number().int().min(30).default(30),
 BACKUP_MINUTES:z.coerce.number().int().min(60).default(1440),
 BACKUP_KEY:z.string().regex(/^[a-f0-9]{64}$/),
 DATA_MODE:z.enum(['dev','test']).default('dev'),
 SETUP_KEY:z.string().regex(/^[a-f0-9]{64}$/),
 INTERNAL_KEY:z.string().regex(/^[a-f0-9]{64}$/),
 APP_HOST:z.literal('127.0.0.1').default('127.0.0.1'),
 APP_PORT:z.coerce.number().int().min(1024).max(65535).default(3000),
 FRONTEND_ORIGIN:z.enum(origins).default('http://127.0.0.1:4200'),
 AI_SERVICE_URL:z.literal('http://127.0.0.1:8000').default('http://127.0.0.1:8000'),
 DATABASE_URL:z.string().regex(/^postgresql:\/\/[a-zA-Z0-9_]+:[a-zA-Z0-9_-]+@127\.0\.0\.1:5433\/hunter(_test_[a-f0-9]{12})?$/),
 AUTOMATION_ENABLED:z.literal('false').default('false'),
 EMAIL_SENDING_ENABLED:z.literal('false').default('false')
});
export type Settings=z.infer<typeof config>;

@Controller('api/v1')
export class HealthController {
 constructor(@Inject(Checks) private checks:Checks){}
 @Get('health')
 async health(){
  const [database,ai]=await Promise.all([this.checks.database(),this.checks.ai()].map(async task=>
    await task.catch(()=>false)?'ok':'unavailable'));
  return {api:'ok',database,ai};
 }
}
@Catch()
class SafeErrors implements ExceptionFilter {
 catch(error:unknown,host:ArgumentsHost){
  const status=error instanceof HttpException?error.getStatus():500;
  if(status>=500) Logger.error('Request failed', 'HTTP');
  host.switchToHttp().getResponse().status(status).json({status,message:'Request failed'});
 }
}
@Module({})
class App {}
export async function createApp(settings:Settings, fake?:Partial<Checks>){
 const app=await NestFactory.create({module:App,controllers:[HealthController,Accounts,Library,Jobs,Matches,Documents,Mail,Applications,Dashboard],
  imports:[ScheduleModule.forRoot()],providers:[Scheduler,{provide:"feed",useValue:remotive},{provide:'settings',useValue:settings},fake?{provide:Checks,useValue:fake}:Checks]});
 app.useGlobalFilters(new SafeErrors());
 app.enableCors({origin:[...origins],credentials:true});
 const docs=SwaggerModule.createDocument(app,new DocumentBuilder().setTitle('Job Hunter').setVersion('1').build());
 SwaggerModule.setup('api/docs',app,docs);
 return app;
}
