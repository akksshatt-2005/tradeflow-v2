// Run against the local Vite dev server. No real account or invoice API calls.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'chrome'});
try {
  const p = await browser.newPage();
  p.on('pageerror', console.error);
  await p.route('**/src/main.tsx*', async route => {
    const res = await route.fetch();
    const body = (await res.text()).replace('/src/App.tsx','/src/pages/Parties.tsx');
    await route.fulfill({response:res, body});
  });
  const mock = (path, body) => p.route('**/src/'+path+'*', route => route.fulfill({contentType:'application/javascript',body}));
  await mock('context/AuthContext.tsx', 'export const useAuth=()=>({activeCompany:{id:"test"}})');
  await mock('api/client.ts', `
    const party={id:"p",type:"supplier",name:"ADAPT HEALTHCARE",station:"LOCAL",gstin:"09TEST000000000",address:"SUBHASH CHANDRA BOSE COMPLEX",outstandingBalance:1800};
    export const api={get:async url=>url.includes('unpaid-bills') ? {invoices:[],purchases:[{id:'one',invoiceNumber:'T001309',date:'2027-01-03',balanceDue:900}]} : url.includes('/statement') ? {
      summary:{openingBalance:0,totalPurchases:1800,purchaseCount:1,totalPayments:0,totalReturns:0,netOutstanding:1800},
      transactions:[{type:"PURCHASE",typeLabel:"Purchase",date:"2027-01-03",voucherNo:"T001309",debit:1800,credit:0,runningBalance:1800}]
    }:{parties:[party]}};
  `);
  p.setDefaultTimeout(3000);
  await p.goto(process.argv[2] || 'http://127.0.0.1:4197');
  await p.getByRole('button',{name:'Statement',exact:true}).click();
  const dialog=p.getByRole('dialog');
  await dialog.getByText('T001309').waitFor();
  for(const width of [540,390,320,1366]){
    await p.setViewportSize({width,height:760});
    await p.screenshot({path:'/tmp/st'+width+'.png'});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok((await dialog.locator('tbody').boundingBox()).y<760);
  }
  await dialog.getByText('Last month').click();
  await dialog.getByText('Refresh').click();
  assert.ok(await dialog.getByLabel('From date').inputValue());
  assert.match(await dialog.innerText(),/1 bill\b/);
  await dialog.getByLabel('From date').focus();
  await p.keyboard.press('Backspace');
  assert.equal(await dialog.count(),1);
  await p.setViewportSize({width:390,height:420});
  await dialog.evaluate(el => { el.scrollTop=el.scrollHeight; });
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  const open=p.getByRole('button',{name:'Statement',exact:true});
  await open.click();
  await dialog.getByText('T001309').waitFor();
  await dialog.getByLabel('To date').focus();
  await p.keyboard.press('Backspace');
  await dialog.waitFor({state:'hidden'});
  await open.click();
  await dialog.getByText('T001309').click();
  await p.keyboard.press('Backspace');
  await dialog.waitFor({state:'hidden'});
  await open.click();
  await dialog.getByText('Record payment').click();
  await p.keyboard.press('Escape');
  await p.keyboard.press('Backspace');
  assert.equal(await dialog.count(),2);
  const voucher=p.locator('.party-voucher');
  await voucher.getByText('Cancel').click();
  await p.keyboard.press('Escape');
  await p.getByRole('button',{name:'Pay',exact:true}).click();
  await voucher.getByLabel('Apply to bill').selectOption('one');
  assert.equal(await voucher.getByLabel('Amount').inputValue(),'900');
  for(const [width,height] of [[1418,854],[390,600]]){
    await p.setViewportSize({width,height});
    assert.deepEqual(await p.locator('.voucher-overlay').boundingBox(),{x:0,y:0,width,height});
    const box=await voucher.boundingBox();
    assert.ok(Math.abs(box.x*2+box.width-width)<2);
    assert.ok(await voucher.locator('.voucher-body').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await voucher.screenshot({path:'/tmp/v'+width+'.png'});
  }
  await voucher.getByText('Receipt · Money in').click();
  await voucher.getByText('Save receipt').waitFor();
} finally {await browser.close()}
