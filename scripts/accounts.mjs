import {jobs,matching,policy} from "./jobs.mjs";
import {library} from "./library.mjs";
import assert from 'node:assert/strict';
import {randomBytes,publicEncrypt,createPublicKey} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
const url=process.env.DATABASE_URL;
assert.match(new URL(url).pathname,/^\/hunter_test_[a-f0-9]{12}$/);
const db=new pg.Client({connectionString:url});
await db.connect();
const email='synthetic@example.org';
const password=randomBytes(18).toString('hex');
const request=async (endpoint,body,status,token,method='POST',extra={})=>{
 const headers={...extra,'Content-Type':'application/json'};
 if(token)headers.Authorization='Bearer '+token;
 const response=await fetch('http://127.0.0.1:3000/api/v1/'+endpoint,{method,headers,body:JSON.stringify(body)});
 assert.equal(response.status,status,endpoint+' expected '+status+' got '+response.status);
 return response.json();
};
async function seal(action,{email,password,key}){
 const {challenge,publicKey}=await request('auth/challenge',undefined,200,undefined,'GET');
 const encryptedCredentials=publicEncrypt({
  key:createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'}),
  oaepHash:'sha256',oaepLabel:Buffer.from(JSON.stringify([challenge,action,email]))
 },Buffer.from(JSON.stringify({password,key}))).toString('base64');
 return {email,challenge,encryptedCredentials};
}
const auth=async(path,body,status=201,token)=>request('auth/'+path,
 body.password?await seal(path,body):body,status,token);
const creds={email,password};
const setup={...creds,key:process.env.SETUP_KEY};
try{
 await auth('setup',{...creds,key:'0'.repeat(64)},401);
 await auth('setup',setup);
 await auth('setup',setup,409);
 await auth('login',{email,password:'incorrect_password'},401);
 const first=await auth('login',creds);
 const {token}=await auth('renew',{},201,first.token);
 const read=(t,status=200)=>request('profile',undefined,status,t,'GET');
 await read(first.token,401);
 assert.equal((await read(token)).profile,null);
 const profile={name:'Fixture',phone:'555',location:'Wellington',email,roles:['Engineer'],skills:['TypeScript'],employment:[],education:[],projects:[],achievements:[],certifications:[],languages:[],countries:[{country:'NZ',authorization:'unknown',relocate:false}],verified:true};
 const save=(version,status)=>request('profile',{version,profile},status,token,'PUT');
 await save(0,200);
 await save(0,409);
 profile.location='Christchurch';
 await save(1,200);
 assert.deepEqual((await read(token)).profile,{...profile,source:'user-attested'});
 await library(request,token);
 await jobs(request,token,db);
 await matching(request,token,db);
 await policy(request,token,db,profile);
 await request('profile',undefined,200,token,'DELETE',{'If-Match':'3'});
 assert.equal((await read(token)).profile,null);
 await auth('forgot',{email});
 const recovery=async()=>(await readFile('local-data/test/recovery','utf8')).trim();
 const expired=await recovery();
 await db.query('UPDATE users SET "recoveryUntil"=now() WHERE email=$1',[email]);
 await auth('reset',{...creds,key:expired},401);
 await auth('forgot',{email});
 const next={email,password:process.env.UI_SECRET};
 const reset={...next,key:await recovery()};
 await auth('reset',reset);
 await read(token,401);
 await auth('reset',reset,401);
 await auth("login",creds,401);
 const renewed=await auth('login',next);
 await auth('logout',{},201,renewed.token);
 await read(renewed.token,401);
 // Long, low-memory runs can span the end of an earlier rate window.
 let throttled=false;
 for(let i=0;i<13;i++){
  const result=await fetch('http://127.0.0.1:3000/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(await seal('login',{...next,email:'absent@example.org'}))});
  if(result.status===429){throttled=true;break;}
  assert.equal(result.status,401);
 }
 assert.ok(throttled);
 console.log('Account, profile, reset, replay and rate-limit checks passed');
} finally {await db.end();}
