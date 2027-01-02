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
  await mock('pages/POSBilling.tsx', `
    import React from '/node_modules/.vite/deps/react.js';
    import {MultiPatientReturnModal} from '/src/components/MultiPatientReturnModal.tsx';
    export default function App() {return React.createElement(MultiPatientReturnModal,{isOpen:true})}
  `);
  await mock('api/client.ts', `
    const batch={id:'b',batchNumber:'B',currentStock:10,expiryDate:'2030-10-01',mrp:189.20,conversionFactor:10};
    const item={name:'Sample',sku:'test',id:'a',conversionFactor:10,batches:[batch]};
    export const api={get:async()=>({items:[item,{...item,id:'c',name:'Second',batches:[batch,{...batch,id:'d',batchNumber:'D'}]}]}),
      post:async(url,payload)=>{window.payload=payload;return {}}};
  `);
  await p.goto(process.argv[2] || 'http://127.0.0.1:4197');
  p.setDefaultTimeout(4000);
  const key = k => p.keyboard.press(k);
  const inputs = p.locator('.modal-card input');
  const focus = async i => assert.ok(await inputs.nth(i).evaluate(el=>el===document.activeElement),'field '+i);
  await inputs.first().waitFor();
  await focus(0);
  await key('Enter');
  await focus(1);
  await key('Enter');
  await focus(2);
  await p.keyboard.type('Sample'); // Enter before the debounced response arrives
  await key('Enter');
  await p.locator('[data-batch-input]').waitFor();
  await p.waitForFunction(()=>document.activeElement===document.querySelectorAll('.modal-card input')[3]);
  await focus(3);
  assert.equal(await inputs.nth(3).inputValue(),'');
  const submit = p.getByRole('button',{name:/Submit Return/});
  assert.ok(await submit.isDisabled());
  await key('Enter');
  await p.keyboard.type('3');
  assert.equal(await inputs.nth(6).getAttribute('placeholder'),'₹56.76');
  await key('Backspace');
  await focus(4);
  await key('Backspace');
  await focus(3);
  await key('Enter');
  await p.keyboard.type('3');
  for(let i=0;i<4;i++) await key('Enter');
  await p.locator('[data-picker]').waitFor();
  await focus(2);
  await p.locator('[data-picker-option]').first().waitFor();
  await key('ArrowDown');
  await key('ArrowDown');
  await key('Enter');
  await p.locator('[role=option]').nth(1).waitFor();
  await key('ArrowDown');
  await key('Enter');
  await p.waitForFunction(()=>document.activeElement===document.querySelectorAll('.modal-card input')[3]);
  await focus(3);
  assert.equal(await inputs.nth(3).inputValue(),'');
  await p.keyboard.type('2');
  await submit.click();
  const items=await p.evaluate(()=>window.payload.items);
  assert.deepEqual(items.map(i=>[i.batchId,i.strips,i.looseQty,i.quantity]),[['b',0,3,3],['d',2,0,20]]);
  // Exercise shared controls without allowing a native submission or API call.
  await p.evaluate(() => {
    const form = document.createElement('form');
    form.onsubmit = e => {e.preventDefault(); window.submitted = true;};
    form.innerHTML = '<input id="first"><input disabled><input readonly><input hidden>' +
      '<select id="choice"><option>A</option></select><textarea id="notes"></textarea><input id="last">';
    document.querySelector('#root').append(form);
  });
  const active = () => p.evaluate(()=>document.activeElement.id);
  assert.equal(await active(),'first');
  await key('Enter');
  assert.equal(await active(),'choice');
  await key('Enter');
  assert.equal(await active(),'notes');
  await p.keyboard.type('a');
  await key('Shift+Enter');
  assert.equal(await p.locator('#notes').inputValue(),'a\n');
  await key('Enter');
  assert.equal(await active(),'last');
  await p.keyboard.down('Backspace');
  await p.keyboard.down('Backspace');
  await p.keyboard.up('Backspace');
  assert.equal(await active(),'notes');
  assert.equal(await p.locator('#notes').inputValue(),'a\n');
  assert.ok(!await p.evaluate(()=>window.submitted));
  console.log('Patient returns, mock refund, form navigation and held Backspace passed');
} finally { await browser.close(); }
