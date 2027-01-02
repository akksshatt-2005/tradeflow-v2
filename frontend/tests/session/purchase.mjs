// Run against the local Vite dev server. No real account or invoice API calls.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'chrome'});
try {
  const p = await browser.newPage();
  p.on('pageerror', console.error);
  await p.route('**/src/main.tsx*', async route => {
    const res = await route.fetch();
    const body = (await res.text()).replace('/src/App.tsx','/src/pages/NewPurchase.tsx');
    await route.fulfill({response:res, body});
  });
  const mock = (path, body) => p.route('**/src/'+path+'*', route => route.fulfill({contentType:'application/javascript',body}));
  await mock('pages/NewPurchase.tsx', `
    import React from '/node_modules/.vite/deps/react.js';
    import Purchase from '/src/pages/NewPurchase.tsx?test-purchase';
    export default function App(){return React.createElement(Purchase,{onCreated:()=>{},onBack:()=>{}})}
  `);
  await p.route('**/src/pages/NewPurchase.tsx?test-purchase', route => route.continue());
  await mock('context/AuthContext.tsx', 'export const useAuth=()=>({activeCompany:{id:"test"}})');
  await mock('api/client.ts', 'window.bills=[];export const api={post:async(url,data)=>window.bills.push(data),get:async()=>({items:[{name:"Sample",id:"a",conversionFactor:10,batches:[{id:"b",batchNumber:"LOT-1",currentStock:20,expiryDate:"2030-05-31",mrp:50,ptr:40}]}],parties:[{name:"Vendor",id:"1"}]})}');
  await p.goto(process.argv[2] || 'http://127.0.0.1:4197');
  const party = p.getByPlaceholder(/Type party/);
  await party.waitFor({timeout:5000});
  const key = k => p.keyboard.press(k);
  const focus = async locator => assert.ok(await locator.evaluate(el=>el===document.activeElement),String(locator));
  await focus(party);
  await p.keyboard.type('Vendor');
  await key('Enter');
  assert.match(await p.evaluate(()=>document.activeElement.value),/^PUR-/);
  await key('Enter');
  await focus(p.locator('input[type=date]').first());
  await key('Enter');
  await focus(p.getByPlaceholder('e.g. INV-9901'));
  await p.keyboard.type('123');
  await key('Backspace');
  assert.equal(await p.evaluate(()=>document.activeElement.value),'12');
  await key('Enter');
  await focus(p.locator('input[type=date]').last());
  await key('Enter');
  const search = p.getByLabel('Search purchase medicines');
  const paid = p.getByLabel('Amount paid');
  await focus(search);
  assert.ok(await search.evaluate(el=>el.getBoundingClientRect().bottom < document.querySelector('table').getBoundingClientRect().top));
  const enter = () => key('Enter');
  const type = s => p.keyboard.type(s);
  const rows = p.locator('tbody tr');
  const inputs = rows.first().locator('input');
  await type('Sample');
  await enter();
  for (let i=0;i<11;i++) {
    await focus(inputs.nth(i));
    if(i===2) {
      await key('ArrowDown');
      await enter();
      assert.equal(await inputs.nth(i).inputValue(),'LOT-1');
      assert.equal(await inputs.nth(3).inputValue(),'05');
      await inputs.nth(i).focus();
      await type('NEW-2');
      assert.equal(await inputs.nth(i).inputValue(),'NEW-2');
      assert.equal(await inputs.nth(3).inputValue(),'');
    }
    if(i===3) await type('5');
    if(i===4) { await type('30'); continue; }
    if(i===5 || i===6) assert.equal(await inputs.nth(i).inputValue(),'');
    if(i===5) await type('3');
    await enter();
  }
  await focus(search);
  await type('Sample');
  await enter();
  assert.equal(await rows.count(),2);
  const second=rows.nth(1).locator('input');
  for(let i=10;i>=0;i--){
    await second.nth(i).fill('');
    await key('Backspace');
    if(i) await focus(second.nth(i-1));
  }
  await focus(inputs.nth(10));
  assert.equal(await rows.count(),1);
  assert.equal(await inputs.nth(5).inputValue(),'3');
  await enter();
  await type('end');
  await p.getByText(/End of list/).waitFor({timeout:2000});
  await enter();
  await focus(paid);
  assert.equal(await paid.inputValue(),'');
  await enter();
  assert.equal(await p.evaluate(()=>window.bills.length),0);
  await key('Backspace');
  await focus(search);
  await type('END');
  await enter();
  const amount=process.argv[3] ?? '40.50';
  await type(amount);
  await enter();
  const bills=await p.evaluate(()=>window.bills);
  assert.equal(bills.length,1);
  assert.equal(bills[0].paidAmount,Number(amount));
  assert.deepEqual(bills[0].items.map(i=>[i.medicineName,i.batchNumber,i.quantity]),[['Sample','NEW-2','3']]);
  console.log('Purchase keyboard flow and payment passed');
} finally { await browser.close(); }
