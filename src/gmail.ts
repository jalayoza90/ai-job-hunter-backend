import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {once} from 'node:events';
const scopes=['gmail.send','gmail.readonly'].map(s=>'https://www.googleapis.com/auth/'+s);
export function seal(secret:string,key:Buffer){
 const iv=randomBytes(12);
 const cipher=createCipheriv('aes-256-gcm',key,iv);
 return Buffer.concat([iv,cipher.update(secret,'utf8'),cipher.final(),cipher.getAuthTag()]);
}
export function unseal(data:Buffer,key:Buffer){
 const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
 cipher.setAuthTag(data.subarray(-16));
 return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString();
}
export class GmailDesktop {
 constructor(private clientId:string,private secret:string,private key:Buffer,private dir:string,private transport=fetch){}
 private async token(params:Record<string,string>){
  const result=await this.transport('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
   body:new URLSearchParams({...params,client_id:this.clientId,client_secret:this.secret})});
  if(!result.ok)throw Error('Google authorization failed. Reconnect.');
  const data=z.object({access_token:z.string(),refresh_token:z.string().optional(),scope:z.string().optional()}).parse(await result.json());
  if(params.grant_type==='authorization_code'&&(!data.refresh_token||!scopes.every(s=>data.scope?.split(' ').includes(s))))throw Error('Missing consent');
  if(data.refresh_token)await this.store(data.refresh_token);
  return data.access_token;
 }
 private async store(value:string){
  await mkdir(this.dir,{recursive:true,mode:0o700});
  const tmp=this.dir+'/'+randomBytes(12).toString('hex');
  await writeFile(tmp,seal(value,this.key),{mode:0o600,flag:'wx'});
  await rename(tmp,this.dir+'/gmail.enc');
 }
 private async refresh(){
  const value=unseal(await readFile(this.dir+'/gmail.enc'),this.key);
  if(!value)throw Error('Reconnect required');
  return value;
 }
 async renew(){return this.token({grant_type:'refresh_token',refresh_token:await this.refresh()});}
 async revoke(){
  const result=await this.transport('https://oauth2.googleapis.com/revoke',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),body:new URLSearchParams({token:await this.refresh()})});
  if(!result.ok)throw Error('Could not revoke');
  await this.store('');
 }
 async connect(show:(url:string)=>void){
  const verifier=randomBytes(48).toString('base64url');
  const state=randomBytes(32).toString('hex');
  const server=createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
   const addr=server.address();
   if(!addr||typeof addr==='string')throw Error('Loopback unavailable');
   const redirect='http://127.0.0.1:'+addr.port+'/callback';
   const params=new URLSearchParams({client_id:this.clientId,redirect_uri:redirect,response_type:'code',access_type:'offline',prompt:'consent',
    state,scope:scopes.join(' '),code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
   const code=await new Promise<string>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Consent timed out')),180000);
    server.on('request',(req,res)=>{
     const u=new URL(req.url??'/',redirect);
     const value=u.searchParams.get('code');
     if(req.method!=='GET'||u.pathname!=='/callback'||u.searchParams.get('state')!==state||!value){res.writeHead(400).end();return;}
     res.setHeader('Cache-Control','no-store');
     res.end('Return to Job Hunter.');
     clearTimeout(timer);resolve(value);
    });
    show('https://accounts.google.com/o/oauth2/v2/auth?'+params);
   });
   await this.token({grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:redirect});
  }finally{server.close();}
 }
}
export function classify(body:string){
 if(/not (?:selected|moving forward)|unfortunately|unsuccessful/i.test(body))return 'rejected';
 if(/interview|schedule a call/i.test(body))return 'interview';
 if(/offer letter|job offer/i.test(body))return 'offer';
 return 'review';
}
export function composeMail(recipient:string,title:string,company:string,name:string,pdf:Buffer){
 if(!z.email().safeParse(recipient).success||[title,company,name].some(v=>/[\r\n]/.test(v))||pdf.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid draft');
 const subject='Application for '+title+' at '+company;
 const body='Dear Hiring Team,\n\nPlease consider my attached resume for '+title+' at '+company+'.\n\nRegards,\n'+name;
 const boundary=randomBytes(18).toString('hex');
 const raw=Buffer.from(['To: '+recipient,'Subject: =?UTF-8?B?'+Buffer.from(subject).toString('base64')+'?=','MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary,'Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64','',Buffer.from(body).toString('base64'),
  '--'+boundary,'Content-Type: application/pdf','Content-Disposition: attachment; filename="resume.pdf"','Content-Transfer-Encoding: base64','',
  pdf.toString('base64').match(/.{1,76}/g)?.join('\r\n'),'--'+boundary+'--',''].join('\r\n')).toString('base64url');
 return {subject,body,raw};
}

// Supplied transport is a fixture until the policy owner activates live operation.
export class GmailApi {
 constructor(private transport:typeof fetch){}
 async simulateSend(raw:string,token:string){
  const res=await this.transport('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{
   method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({raw}),redirect:'error'});
  if(!res.ok)throw Error('Delivery unconfirmed');
  return z.object({id:z.string().min(1),threadId:z.string()}).parse(await res.json());
 }
 async replies(threadId:string,recipient:string,token:string){
  const response=await this.transport('https://gmail.googleapis.com/gmail/v1/users/me/threads/'+encodeURIComponent(threadId)+'?format=metadata&metadataHeaders=From',{
   headers:{authorization:'Bearer '+token},redirect:'error'});
  if(!response.ok)throw Error('Reply sync unavailable');
  const data=z.object({messages:z.array(z.object({id:z.string(),snippet:z.string(),payload:z.object({headers:z.array(z.object({name:z.string(),value:z.string()}))})}))}).parse(await response.json());
  return data.messages.filter(m=>m.payload.headers.find(h=>h.name.toLowerCase()==='from')?.value.toLowerCase()===recipient.toLowerCase())
   .map(m=>({id:m.id,category:classify(m.snippet)}));
 }
}
