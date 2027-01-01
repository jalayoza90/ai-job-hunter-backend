import type {Page} from 'playwright-core';
export async function browserFixture(page:Page){
 if(page.url()!=='about:blank'||await page.locator('[data-challenge],iframe,input[required]:invalid').count())return null;
 const button=page.locator('button[data-fixture]');
 if(await button.count()!==1)return null;
 await button.click({timeout:2000});
 return page.locator('output').textContent({timeout:2000});
}
export async function apiFixture(id:string,transport:(id:string)=>Promise<Response>){
 const result=await transport(id);
 if(!result.ok)return null;
 const value=await result.json();
 return value.confirmed===true&&value.id===id?'fixture:api:'+id:null;
}
