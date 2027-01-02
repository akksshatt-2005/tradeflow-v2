import assert from 'node:assert/strict';
import prisma from '../src/prisma.js';
import { correctPack, packReport } from '../src/routes/packCorrection.js';

// Use a disposable local Postgres instance with the schema already installed.
const url = new URL(process.env.DATABASE_URL!);
assert.equal(url.hostname, 'localhost');
assert.ok(url.searchParams.get('host')?.startsWith('/'));
assert.equal(process.env.DIRECT_URL, process.env.DATABASE_URL);
const [{ dir }] = await prisma.$queryRaw<{dir:string}[]>`SELECT current_setting('data_directory') AS dir`;
assert.equal(dir, url.searchParams.get('host') + '/db');
const {id: companyId} = await prisma.company.create({data:{name:'Test'}});
const {id: createdBy} = await prisma.user.create({data:{username:companyId,passwordHash:'unused'}});
const {id: supplierId} = await prisma.party.create({data:{companyId,name:'Test',type:'supplier'}});
const {id: itemId} = await prisma.item.create({data:{companyId,name:'Syrup',sku:'S'}});
const expiryDate = new Date();
const other = await prisma.batch.create({data:{companyId,itemId,batchNumber:'Other',expiryDate,mrp:40,ptr:10,pts:20,currentStock:70,conversionFactor:5}});
for (const factor of [1,10]) {
  const batchNumber = 'B' + factor;
  const {id: batchId} = await prisma.batch.create({data:{companyId,itemId,batchNumber,expiryDate,mrp:40,ptr:10,pts:20,currentStock:3*factor,conversionFactor:factor}});
  const common = {batchId,itemId,batchNumber,expiryDate,mrp:40,totalAmount:10};
  const entry = {companyId,itemId,batchId,createdBy,unitPrice:10};
  let id = '';
  for (const n of [1,2,3]) {
    const {id: purchaseId} = await prisma.purchase.create({data:{companyId,supplierId,createdBy,purchaseDate:new Date(),invoiceNumber:batchNumber+n}});
    const quantity = n===3 ? 30 : 10;
    ({id} = await prisma.purchaseItem.create({data:{...common,purchaseId,quantity,pack:'1*10',purchaseRate:10,gstAmount:0,taxableValue:10}}));
    await prisma.stockLedger.create({data:{...entry,referenceId:purchaseId,entryType:'PURCHASE',quantity}});
  }
  const {id: invoiceId} = await prisma.invoice.create({data:{companyId,createdBy,invoiceDate:new Date(),invoiceNumber:batchNumber,customerName:'Test'}});
  const sale = await prisma.invoiceItem.create({data:{...common,invoiceId,quantity:factor,strips:1,pack:'1*'+factor,unitPrice:10,taxableAmount:10,cgstAmount:0,sgstAmount:0,igstAmount:0}});
  await prisma.stockLedger.create({data:{...entry,referenceId:invoiceId,entryType:'SALE',quantity:-factor}});
  const {id: purchaseReturnId} = await prisma.purchaseReturn.create({data:{
    companyId, supplierId, createdBy, returnNumber:batchNumber, returnDate:new Date()
  }});
  const returned = await prisma.purchaseReturnItem.create({data:{
    ...common, purchaseReturnId, pack:'1*'+factor, quantity:factor, strips:1, returnRate:10, taxableValue:10, gstAmount:0
  }});
  await prisma.stockLedger.create({data:{...entry,referenceId:purchaseReturnId,entryType:'PURCHASE_RETURN',quantity:-factor}});
  if (factor===1) await prisma.stockLedger.create({data:{...entry,entryType:'ADJUSTMENT',quantity:-45}});
  await assert.rejects(correctPack('other',createdBy,id));
  const {token,after} = await correctPack(companyId,createdBy,id);
  assert.equal(after,3);
  await assert.rejects(correctPack(companyId,createdBy,id,{token,count:4}));
  await prisma.invoiceItem.update({where:{id:sale.id},data:{looseQty:1}});
  await assert.rejects(correctPack(companyId,createdBy,id));
  await prisma.invoiceItem.update({where:{id:sale.id},data:{looseQty:0}});
  await prisma.batch.update({where:{id:batchId},data:{mrp:41}});
  await assert.rejects(correctPack(companyId,createdBy,id,{token,count:3}));
  const review = await correctPack(companyId,createdBy,id);
  await correctPack(companyId,createdBy,id,{token:review.token,count:3});
  await assert.rejects(correctPack(companyId,createdBy,id));
  assert.equal((await prisma.batch.findUniqueOrThrow({where:{id:batchId}})).currentStock,3);
  assert.equal(await prisma.purchaseItem.count({where:{batchId,pack:'1*1',totalAmount:10}}),3);
  assert.equal((await prisma.stockLedger.aggregate({where:{batchId},_sum:{quantity:true}}))._sum.quantity,3);
  assert.equal((await prisma.purchaseReturnItem.findUniqueOrThrow({where:{id:returned.id}})).quantity,1);
  assert.equal((await prisma.invoiceItem.findUniqueOrThrow({where:{id:sale.id}})).quantity,1);
}
const batchNumber = 'LTA-54242';
const {id: batchId} = await prisma.batch.create({data:{companyId,itemId,batchNumber,expiryDate,mrp:50,ptr:33.33,pts:40,currentStock:450,conversionFactor:15}});
const {id: purchaseId} = await prisma.purchase.create({data:{companyId,supplierId,createdBy,purchaseDate:new Date(),invoiceNumber:'T001309'}});
const common = {batchId,itemId,batchNumber,expiryDate,mrp:50};
const {id} = await prisma.purchaseItem.create({data:{...common,purchaseId,quantity:450,pack:'1*15',purchaseRate:33.33,gstAmount:49.99,taxableValue:999.9,totalAmount:1049.89}});
const entry = {companyId,itemId,batchId,createdBy,unitPrice:33.33};
await prisma.stockLedger.create({data:{...entry,entryType:'PURCHASE',quantity:450}});
for (const n of [0,-1,1.5,2147483648]) await assert.rejects(correctPack(companyId,createdBy,id,undefined,n));
const preview = await correctPack(companyId,createdBy,id,undefined,10);
assert.equal(preview.after,300);
await assert.rejects(correctPack(companyId,createdBy,id,{token:preview.token,count:360},12));
await correctPack(companyId,createdBy,id,{token:preview.token,count:300},10);
const {id: invoiceId} = await prisma.invoice.create({data:{companyId,createdBy,invoiceDate:new Date(),invoiceNumber:batchNumber,customerName:'Test'}});
const sale = await prisma.invoiceItem.create({data:{...common,invoiceId,quantity:42,strips:4,looseQty:2,pack:'1*10',unitPrice:50,totalAmount:210,taxableAmount:210,cgstAmount:0,sgstAmount:0,igstAmount:0}});
await prisma.stockLedger.create({data:{...entry,entryType:'SALE',quantity:-42}});
await prisma.batch.update({where:{id:batchId},data:{currentStock:258}});
const reverse = await correctPack(companyId,createdBy,id,undefined,15);
assert.equal(reverse.after,388);
await correctPack(companyId,createdBy,id,{token:reverse.token,count:388},15);
const updated = await prisma.invoiceItem.findUniqueOrThrow({where:{id:sale.id}});
assert.deepEqual([updated.strips,updated.looseQty,updated.quantity,Number(updated.totalAmount)],[4,2,62,210]);
await prisma.invoiceItem.update({where:{id:sale.id},data:{quantity:62,strips:0,looseQty:62}});
await assert.rejects(correctPack(companyId,createdBy,id,undefined,2), /negative stock/);
await prisma.invoiceItem.update({where:{id:sale.id},data:{freeQuantity:1}});
await assert.rejects(correctPack(companyId,createdBy,id,undefined,10), /ambiguous/);
let report: any;
await packReport({company:{id:companyId,role:'owner'},query:{}} as any,
  {json:(data:unknown) => {report=data;}} as any);
assert.ok(report.issues.some((row:any) => row.id===id && row.size===15));
assert.deepEqual(await prisma.batch.findUnique({where:{id:other.id}}),other);
await prisma.$disconnect();
console.log('Pack correction tests passed');
