if(process.env.DATA_MODE!=='test')throw Error('Test environment required');
const native=globalThis.fetch;
let calls=0;
globalThis.fetch=(url,opts)=>{
 if(String(url)==='https://remotive.com/api/remote-jobs?limit=25'){
  if(!calls++)return Promise.resolve(new Response('',{status:503}));
  return Promise.resolve(Response.json({jobs:[{id:123,url:'https://remotive.com/jobs/123',company_name:'Fixture',candidate_required_location:'NZ',title:'Tester',description:'<p>TypeScript</p>',publication_date:'2026-12-01T00:00:00'}]}));
 }
 if(new URL(String(url)).hostname!=='127.0.0.1')throw Error('Unexpected external request');
 return native(url,opts);
};
