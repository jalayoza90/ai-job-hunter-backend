import {chromium} from 'playwright-core';
import {browserFixture} from '../dist/adapters.js';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true});
try{
 const page=await browser.newPage();
 await page.route('**/*',r=>r.abort());
 await page.setContent('<button data-fixture onclick="document.querySelector(\'output\').textContent=\'confirmed\'">Simulate</button><output></output>');
 assert.equal(await browserFixture(page),'confirmed');
 await page.setContent('<div data-challenge></div><button data-fixture>Restricted</button>');
 assert.equal(await browserFixture(page),null);
 console.log('Offline browser fixture and challenge stop passed');
}finally{await browser.close();}
