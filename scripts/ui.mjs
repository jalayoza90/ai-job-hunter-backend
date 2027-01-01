import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {browserFixture} from '../dist/adapters.js';
const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
try{
 const page=await browser.newPage({viewport:{width:1200,height:760}});
 const errors=[];
 page.on('pageerror',err=>errors.push(err.name));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4201'?r.continue():r.abort());
 await page.goto('http://127.0.0.1:4201/account');
 await page.locator('input[name=email]').fill('synthetic@example.org');
 await page.locator('input[name=password]').fill(process.env.UI_SECRET);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByText('Work authorization',{exact:true}).waitFor();
 for(const [href,selector] of [['overview','.metrics'],['applications','.filters'],['emails','.filters'],['library','details'],['jobs','details'],['health','section']]){
  await page.locator('nav a[href="/'+href+'"]').click();
  await page.locator(selector).first().waitFor();
  if(href==='overview')assert.equal(await page.locator('.metrics strong').count(),9);
  if(href==='health')await page.getByText('Ready',{exact:true}).first().waitFor();
 }
 await page.setViewportSize({width:375,height:720});
 await page.getByRole('button',{name:'Menu'}).click();
 await page.locator('nav a[href="/overview"]').click();
 await page.locator('.metrics').waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);
 await page.goto('about:blank');
 await page.setContent('<button data-fixture onclick="document.querySelector(\'output\').textContent=\'confirmed\'">Simulate</button><output></output>');
 assert.equal(await browserFixture(page),'confirmed');
 await page.setContent('<div data-challenge></div><button data-fixture>Restricted</button>');
 assert.equal(await browserFixture(page),null);
 console.log('Chrome login, route navigation, desktop and mobile dashboard, health and browser challenge passed');
}finally{await browser.close();}
