import test from 'node:test'
import assert from 'node:assert/strict'
const {prepareImports,installPrepared}=await import('../plugin/client/import-flow.mjs').catch(()=>({}))
test('dropping files prepares each package without installing, then confirmation installs exactly those imports',async()=>{
 assert.equal(typeof prepareImports,'function');const calls=[],client={importFiles:async files=>({importId:files[0].file.name,packageName:files[0].file.name,checks:{},warnings:[],blockers:[]}),plan:async input=>{calls.push(input);return{planId:input.importId}},start:async id=>({operationId:id,state:'awaiting_reload'})}
 const prepared=await prepareImports(client,[[{file:{name:'one.tgz'}}],[{file:{name:'two.tgz'}}]]);assert.equal(calls.length,0);assert.equal(prepared.length,2)
 const results=await installPrepared(client,prepared);assert.deepEqual(results.map(x=>x.operationId),['one.tgz','two.tgz']);assert.equal(calls[0].acceptUnverified,true)
})
test('a blocked package prevents the whole confirmation from installing a partial selection',async()=>{
 assert.equal(typeof installPrepared,'function');let installed=false;const client={plan:async()=>{installed=true}}
 await assert.rejects(()=>installPrepared(client,[{importId:'ok'},{importId:'bad',blockers:[{code:'INVALID_TARGET',message:'平台不匹配'}]}]),/平台不匹配/);assert.equal(installed,false)
 await assert.rejects(()=>installPrepared(client,[]),/选择/)
})
test('preview distinguishes new installs, replacements and reinstalls and rejects duplicates',async()=>{
 const {previewChanges}=await import('../plugin/client/import-flow.mjs')
 const items=['a','b','c'].map(packageName=>({packageName,version:'2.0.0'}))
 const preview=previewChanges(items,[{name:'a',version:'1.0.0'},{name:'b',version:'2.0.0'}])
 assert.deepEqual(preview.map(i=>i.action),['替换','重装','新装'])
 await assert.rejects(installPrepared({},[items[0],items[0]]),/重复/)
 await assert.rejects(installPrepared({plan:async()=>({action:'replace',previousVersion:'3.0.0'})},preview),/已安装版本已变化/)
})
test('a restored failure stops the queue and retains the completed result',async()=>{
 const client={plan:async({importId})=>({planId:importId}),start:async id=>({state:id===2?'failed_restored':'awaiting_reload'})}
 const result=await installPrepared(client,[1,2,3].map(importId=>({importId,packageName:'p'+importId})))
 assert.deepEqual(result.map(r=>r.result.packageName),['p1','p2'])
})
