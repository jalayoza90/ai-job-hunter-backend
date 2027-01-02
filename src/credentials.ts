import {BadRequestException,HttpException} from '@nestjs/common';
import {constants,generateKeyPairSync,privateDecrypt,randomBytes} from 'node:crypto';
import {z} from 'zod';

const envelope=z.strictObject({
 email:z.email().max(254),
 challenge:z.string().regex(/^[a-f0-9]{64}$/),
 encryptedCredentials:z.string().regex(/^[A-Za-z0-9+/]{512}$/)
});

export class Credentials {
 private readonly keys=generateKeyPairSync('rsa',{modulusLength:3072});
 private readonly publicKey=this.keys.publicKey.export({type:'spki',format:'der'}).toString('base64');
 private readonly pending=new Map<string,number>();

 issue(){
  const now=Date.now();
  for(const [id,expiry] of this.pending)if(expiry<=now)this.pending.delete(id);
  if(this.pending.size>=128)throw new HttpException('Try later',429);
  const challenge=randomBytes(32).toString('hex');
  this.pending.set(challenge,now+60000);
  return {challenge,publicKey:this.publicKey};
 }

 open(action:'setup'|'login'|'reset',body:unknown){
  const parsed=envelope.safeParse(body);
  if(!parsed.success)throw new BadRequestException();
  const {email,challenge,encryptedCredentials}=parsed.data;
  const expiry=this.pending.get(challenge);
  this.pending.delete(challenge);
  if(!expiry||expiry<=Date.now())throw new BadRequestException();
  try{
   const bytes=privateDecrypt({
    key:this.keys.privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256',
    oaepLabel:Buffer.from(JSON.stringify([challenge,action,email]))
   },Buffer.from(encryptedCredentials,'base64'));
   const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   if(!data||typeof data!=='object'||Array.isArray(data)||'email' in data)throw Error();
   return {...data,email};
  }catch{throw new BadRequestException();}
 }
}
