import {Credentials} from './credentials.js';
import {BadRequestException,Body,ConflictException,Controller,Delete,Get,Header,Headers,HttpException,Inject,Post,Put,UnauthorizedException} from '@nestjs/common';
import {Prisma} from '@prisma/client';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {writeFile,rename,mkdir} from 'node:fs/promises';
import {hash,compare} from 'bcryptjs';
import {z} from 'zod';
import type {Settings} from './app.js';
import {Checks} from './db.js';

const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const email=z.email().max(254).toLowerCase();
const password=z.string().min(12).refine(s=>Buffer.byteLength(s)<=72&&!s.includes('\0'));
const login=z.strictObject({email,password});
const key=z.string().regex(/^[a-f0-9]{64}$/);
const text=z.string().trim().min(1).max(500);
const list=z.array(text).max(100);
const month=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const period=z.strictObject({title:text,organization:text,start:month,end:z.union([month,z.literal('')])})
.refine(v=>v.start<=new Date().toISOString().slice(0,7)&&(!v.end||v.start<=v.end));
export const profile=z.strictObject({
 name:text,email,phone:text,location:text,roles:list.min(1),skills:list.min(1),employment:z.array(period).max(60),
 education:z.array(period).max(60),projects:list,achievements:list,certifications:list,languages:list,
 countries:z.array(z.strictObject({country:text,authorization:z.enum(['authorized','sponsorship','unknown']),relocate:z.boolean()})).max(100)
 .refine(items=>new Set(items.map(x=>x.country.toLowerCase())).size===items.length),
 verified:z.literal(true)
});
function parse<T>(schema:z.ZodType<T>,data:unknown):T{
 const result=schema.safeParse(data);
 if(!result.success)throw new BadRequestException();
 return result.data;
}
const session=()=>({sessionUntil:new Date(Date.now()+30*60*1000),raw:token()});
export function requireSession(header?:string){
 if(!header||!/^Bearer [a-f0-9]{64}$/.test(header))throw new UnauthorizedException();
 return {sessionHash:digest(header.slice(7)),sessionUntil:{gt:new Date()}};
}
@Controller('api/v1')
export class Accounts {
 private hits:number[]=[];
 constructor(@Inject(Checks) private services:Checks,@Inject('settings') private settings:Settings){}
 private get users(){return this.services.db.user;}
 private limit(){
  this.hits=this.hits.filter(t=>Date.now()-t<60000);
  if(this.hits.length>=12)throw new HttpException('Try later',429);
  this.hits.push(Date.now());
 }
 private readonly credentials=new Credentials();
 @Get('auth/challenge')
 @Header('Cache-Control','no-store')
 challenge(){return this.credentials.issue();}
 @Post('auth/setup')
 async setup(@Body() body:unknown){
  this.limit();
  const data=parse(login.extend({key}),this.credentials.open('setup',body));
  if(!timingSafeEqual(Buffer.from(data.key),Buffer.from(this.settings.SETUP_KEY)))throw new UnauthorizedException();
  try{
   await this.users.create({data:{email:data.email,passwordHash:await hash(data.password,12),settings:{create:{}}}});
  }catch(e){
   if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')throw new ConflictException();
   throw e;
  }
  return {created:true};
 }
 @Post('auth/login')
 async signIn(@Body() body:unknown){
  this.limit();
  const data=parse(login,this.credentials.open('login',body));
  const user=await this.users.findUnique({where:{email:data.email}});
  if(!user||!await compare(data.password,user.passwordHash))throw new UnauthorizedException();
  return this.issue({id:user.id,passwordHash:user.passwordHash});
 }
 private async issue(where:Prisma.UserWhereInput){
  const {raw,sessionUntil}=session();
  const result=await this.users.updateMany({where,data:{sessionHash:digest(raw),sessionUntil}});
  if(result.count!==1)throw new UnauthorizedException();
  return {token:raw,expires:sessionUntil};
 }
 @Post('auth/renew')
 renew(@Headers('authorization') h?:string){return this.issue(requireSession(h));}
 @Post('auth/logout')
 async logout(@Headers('authorization') h?:string){
  await this.users.updateMany({where:requireSession(h),data:{sessionHash:null,sessionUntil:null}});
  return {ended:true};
 }
 @Post('auth/forgot')
 async forgot(@Body() body:unknown){
  this.limit();
  const data=parse(z.strictObject({email}),body);
  const raw=token();
  const result=await this.users.updateMany({where:{email:data.email},data:{recoveryHash:digest(raw),recoveryUntil:new Date(Date.now()+600000)}});
  if(result.count){
   const dir='local-data/'+this.settings.DATA_MODE;
   await mkdir(dir,{recursive:true,mode:0o700});
   const tmp=dir+'/'+token();
   await writeFile(tmp,raw+'\n',{flag:'wx',mode:0o600});
   await rename(tmp,dir+'/recovery');
  }
  return {accepted:true};
 }
 @Post('auth/reset')
 async reset(@Body() body:unknown){
  this.limit();
  const data=parse(login.extend({key}),this.credentials.open('reset',body));
  const passwordHash=await hash(data.password,12);
  const result=await this.users.updateMany({where:{email:data.email,recoveryHash:digest(data.key),recoveryUntil:{gt:new Date()}},
   data:{passwordHash,recoveryHash:null,recoveryUntil:null,sessionHash:null,sessionUntil:null}});
  if(!result.count)throw new UnauthorizedException();
  return {reset:true};
 }
 @Get('profile')
 async read(@Headers('authorization') h?:string){
  const user=await this.users.findFirst({where:requireSession(h),select:{profile:true,profileVersion:true,profileChanged:true}});
  if(!user)throw new UnauthorizedException();
  return user;
 }
 @Put('profile')
 async save(@Body() body:unknown,@Headers('authorization') h?:string){
  const where=requireSession(h);
  const data=parse(z.strictObject({version:z.int().nonnegative(),profile}),body);
  return this.update(where,data.version,{...data.profile,source:'user-attested'});
 }
 @Delete('profile')
 async clear(@Headers('if-match') version:string,@Headers('authorization') h?:string){
  return this.update(requireSession(h),parse(z.coerce.number().int().nonnegative(),version),Prisma.DbNull);
 }
 private async update(where:Prisma.UserWhereInput,version:number,value:Prisma.InputJsonValue|typeof Prisma.DbNull){
  const result=await this.users.updateMany({where:{...where,profileVersion:version},
   data:{profile:value,profileVersion:{increment:1},profileChanged:new Date()}});
  if(!result.count){
   if(!await this.users.findFirst({where,select:{id:true}}))throw new UnauthorizedException();
   throw new ConflictException();
  }
  return {version:version+1};
 }
}
