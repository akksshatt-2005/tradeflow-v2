// Run against the local Vite dev server. No real account or invoice API calls.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'chrome'});
try {
  const p = await browser.newPage();
  p.on('pageerror', console.error);
  await p.route('**/src/main.tsx*', async route => {
    const res = await route.fetch();
    const body = (await res.text()).replace('/src/App.tsx','/src/pages/POSBilling.tsx');
    await route.fulfill({response:res, body});
  });
  const mock = (path, body) => p.route('**/src/'+path+'*', route => route.fulfill({contentType:'application/javascript',body}));
  await mock('context/AuthContext.tsx', 'export const useAuth=()=>({activeCompany:{id:"test"}})');
  await mock('api/client.ts', 'export const api={get:async()=>({items:[],parties:[{name:"Cash Customer",isCash:true},{name:"Test Party",id:"1",phone:"123"}]})}');
  await p.goto(process.argv[2] || 'http://127.0.0.1:4197');
  await p.getByPlaceholder(/Search Account/).waitFor({timeout:5000});
  const focus = async prefix => assert.ok((await p.evaluate(()=>document.activeElement.placeholder))?.startsWith(prefix),prefix);
  const key = k => p.keyboard.press(k);
  const order = ['Search Account','Customer / Patient','Mobile','Patient Address','Dr. Name','MCI Reg','Search by brand'];
  await focus(order[0]);
  for (const field of order.slice(1)) { await key('Enter'); await focus(field); }
  for (const field of order.slice(0,-1).reverse()) { await key('Backspace'); await focus(field); }
  await key('Enter');
  await p.keyboard.type('Sam');
  await key('Enter');
  await p.keyboard.type('12');
  await key('Backspace');
  assert.equal(await p.getByPlaceholder('Mobile',{exact:true}).inputValue(),'1');
  await p.keyboard.down('Backspace');
  await p.keyboard.down('Backspace');
  await p.keyboard.up('Backspace');
  await focus('Mobile');
  await p.keyboard.down('Backspace');
  await p.keyboard.down('Backspace');
  await p.keyboard.up('Backspace');
  await focus('Customer / Patient');
  assert.equal(await p.evaluate(()=>document.activeElement.value),'Sam');
  await key('ControlOrMeta+a');
  await key('Backspace');
  await key('Backspace');
  await p.keyboard.type('Test');
  await key('ArrowDown');
  await key('Enter');
  await focus('Customer / Patient');
  assert.equal(await p.getByPlaceholder(/Search Account/).inputValue(),'Test Party');
  await key('F3');
  await focus('Search by brand');
  console.log('POS keyboard flow passed');
} finally { await browser.close(); }
