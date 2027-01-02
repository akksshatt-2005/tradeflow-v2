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
  await mock('components/TaxInvoiceModal.tsx','export const TaxInvoiceModal=()=>null');
  await mock('api/client.ts', `
    const batch={id:"b",batchNumber:"B",mrp:200,currentStock:100,conversionFactor:10,expiryDate:"2030-10-01"};
    const item={id:"m",sku:"sku",name:"Demo",unit:"TAB",conversionFactor:10,batches:[batch]};
    window.sales=[];
    export const api={
      get:async()=>({items:[item,{...item,name:"Other",id:"n",batches:[batch,{...batch,id:"c",batchNumber:"C",expiryDate:"2029-01-31"},{...batch,id:"e",batchNumber:"OLD",expiryDate:"2020-01-01"},{...batch,id:"z",batchNumber:"ZERO",currentStock:0}]}],
        parties:[{name:"Cash Customer",isCash:true},{name:"Test Party",id:"1",phone:"123"}],
        invoice:{invoiceNumber:"TEST"}}),
      post:async(url,bill)=>{window.sales.push(bill);return {invoice:{id:"test"}}}
    }`);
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
  const enter = () => key('Enter');
  const back = () => key('Backspace');
  const type = text => p.keyboard.type(text);
  const active = async label => assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('aria-label')),label);
  const sales = () => p.evaluate(()=>window.sales);
  const aboveTable = async () => assert.ok(await p.evaluate(() =>
    document.activeElement.getBoundingClientRect().bottom <= document.querySelector('table').getBoundingClientRect().top
  ));
  await aboveTable();
  await type('Demo');
  await enter();
  await active('Strips 1');
  assert.equal(await p.getByLabel('Strips 1').inputValue(),'');
  await key('F2');
  assert.equal((await sales()).length,0);
  await enter();
  await active('Loose tablets 1');
  await type('3');
  await enter();
  await focus('Next medicine');
  await aboveTable();
  await type('Other');
  await enter();
  await active('Batch 2');
  await key('Escape');
  await focus('Next medicine');
  await type('Other');
  await enter();
  await active('Batch 2');
  assert.match(await p.locator('[role=option][aria-selected=true]').innerText(),/^C/);
  await type('old');
  await enter();
  await active('Batch 2');
  await p.getByLabel('Batch 2').fill('');
  await key('ArrowDown');
  await key('ArrowUp');
  await p.getByLabel('Batch 2').fill('c');
  await enter();
  await active('Strips 2');
  await type('2');
  await enter();
  await enter();
  await focus('Next medicine');
  await back();
  await active('Loose tablets 2');
  await back();
  await active('Strips 2');
  await back();
  await p.keyboard.down('Backspace');
  await p.keyboard.down('Backspace');
  await p.keyboard.up('Backspace');
  await active('Loose tablets 1');
  assert.equal(await p.getByLabel('Strips 2').count(),0);
  assert.equal(await p.getByLabel('Loose tablets 1').inputValue(),'3');
  await enter();
  await type('end');
  await p.getByRole('button',{name:/End of list/}).waitFor({timeout:2000});
  await enter();
  await active('Amount received');
  assert.equal(await p.getByLabel('Amount received').inputValue(),'');
  await enter();
  assert.equal((await sales()).length,0);
  await back();
  await focus('Next medicine');
  await type('END');
  await enter();
  await type('40.50');
  await enter();
  const bills=await sales();
  assert.equal(bills.length,1);
  assert.equal(bills[0].paidAmount,40.5);
  assert.deepEqual(bills[0].items.map(i=>[i.itemId,i.quantity,i.strips,i.looseQty]),[['m',3,0,3]]);
  console.log('POS keyboard, reverse removal and payment passed');
} finally { await browser.close(); }
