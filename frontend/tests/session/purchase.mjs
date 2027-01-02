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
  await mock('context/AuthContext.tsx', 'export const useAuth=()=>({activeCompany:{id:"test"}})');
  await mock('api/client.ts', 'export const api={get:async()=>({items:[{name:"Sample",id:"a",conversionFactor:10,batches:[{id:"b",batchNumber:"LOT-1",currentStock:20,expiryDate:"2030-05-31",mrp:50,ptr:40}]}],parties:[{name:"Vendor",id:"1"}]})}');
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
  const inputs = p.locator('tbody tr').first().locator('input');
  await focus(inputs.first());
  await p.keyboard.type('Sample');
  for (let i=1;i<12;i++) {
    await key('Enter');
    await focus(inputs.nth(i));
    if (i===3) {
      await key('ArrowDown');
      await key('Enter');
      assert.equal(await inputs.nth(i).inputValue(),'LOT-1');
      assert.equal(await inputs.nth(4).inputValue(),'05');
      await inputs.nth(i).focus();
      await p.keyboard.type('NEW-2');
      assert.equal(await inputs.nth(i).inputValue(),'NEW-2');
      assert.equal(await inputs.nth(4).inputValue(),'');
    }
  }
  await p.keyboard.type('50');
  await key('Enter');
  await p.waitForFunction(()=>document.activeElement===document.querySelectorAll('tbody tr')[1]?.querySelector('input'),null,{timeout:2500});
  await p.keyboard.down('Backspace');
  await p.keyboard.down('Backspace');
  await p.keyboard.up('Backspace');
  await focus(inputs.nth(11));
  assert.equal(await inputs.nth(11).inputValue(),'50');
  for (let i=11;i>0;i--) {
    await inputs.nth(i).fill('');
    await key('Backspace');
    await focus(inputs.nth(i-1));
  }
  await key('Enter');
  await focus(inputs.nth(1));
  assert.equal(await inputs.nth(1).inputValue(),'');
  await key('Backspace');
  await inputs.first().fill('');
  await key('Backspace');
  await focus(p.locator('input[type=date]').last());
  await key('Alt+p');
  await focus(p.locator('input[placeholder="0.00"]').last());
  console.log('Purchase keyboard flow passed');
} finally { await browser.close(); }
