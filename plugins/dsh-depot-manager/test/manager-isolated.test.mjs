import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir,writeFile,readFile,readdir,access,rm} from 'node:fs/promises'
import path from 'node:path'
import {parse} from 'yaml'
import {fixture} from './manager-helpers.mjs'
import {createOperationPlan} from '../core/plans.mjs'
import {executePlan,inspectRecovery,recoverOperation} from '../core/operations.mjs'
import {commitInstall,stageInstall} from '../core/isolated-install.mjs'
import {saveOperation} from '../core/receipts.mjs'

async function setup(t,{replace=false,finish=async()=>{}}={}){
 const f=await fixture(t),root=f.profile,name='new-plugin',storeDir=path.join(f.dir,'state')
 const file=relative=>path.join(root,relative),read=relative=>readFile(file(relative),'utf8')
 const manifest={dependencies:{old:'github:example/uncached'},dsh:{profile:{bundles:['old']}}}
 const target=file('node_modules/'+name)
 if(replace){
  manifest.dependencies[name]='1.0.0'
  manifest.dsh.profile.bundles.push(name)
  await mkdir(target)
  await writeFile(path.join(target,'package.json'),json({name,version:'1.0.0'}))
  await writeFile(path.join(target,'keep'),'previous')
 }
 const lock="lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      old: {specifier: 'github:example/uncached', version: 'https://example.invalid/no-cache'}\npackages: {}\nsnapshots: {}\n"
 await mkdir(file('node_modules/.pnpm'))
 await writeFile(file('package.json'),json(manifest))
 for(const p of ['pnpm-lock.yaml','node_modules/.pnpm/lock.yaml'])await writeFile(file(p),lock)
 const plan=await createOperationPlan({host:f.host,inspection:f.inspection,action:'install'})
 let locked=false
 const adapter={
  async isRunning(){return false},
  async withInstallLock(host,fn){assert.equal(locked,false);locked=true;try{return await fn()}finally{locked=false}},
  async stageInstall(host,{stage,path:archive}){
   assert.deepEqual(JSON.parse(await readFile(path.join(stage,'package.json'))).dependencies,{})
   const version='file:'+path.relative(stage,archive).split(path.sep).join('/'),key=name+'@'+version
   await writeFile(path.join(stage,'pnpm-lock.yaml'),json({lockfileVersion:'9.0',importers:{'.':{dependencies:{[name]:{version}}}},packages:{[key]:{version:'1.0.0',resolution:{integrity:'test',tarball:version}}},snapshots:{[key]:{}}}))
   await mkdir(path.join(stage,'node_modules',name),{recursive:true})
   await writeFile(path.join(stage,'node_modules',name,'package.json'),json({name,version:'1.0.0'}))
  },
  async finishInstall(){assert.equal(locked,false);await finish({file,read})}
 }
 const options={host:f.host,adapter,storeDir,quiesced:true}
 return {root,plan,options,read,file,lock,manifest,run:()=>executePlan(plan,options)}
}
const json=x=>JSON.stringify(x)
test('isolated install merges one local leaf with both v9 locks and keeps an uncached Git dependency',async t=>{
 const f=await setup(t),op=await f.run()
 assert.equal(op.state,'awaiting_reload',op.error?.message)
 const text=await f.read('pnpm-lock.yaml')
 assert.equal(text,await f.read('node_modules/.pnpm/lock.yaml'))
 const deps=parse(text).importers['.'].dependencies
 assert.deepEqual(deps.old,parse(f.lock).importers['.'].dependencies.old)
 assert.equal(deps['new-plugin'].version,'file:../archive.tgz')
 assert.deepEqual(JSON.parse(await f.read('package.json')).dsh.profile.bundles,['old','new-plugin'])
 assert.equal(await f.read('node_modules/old/index.js'),'old content')
 assert.ok(!(await readdir(f.root)).some(n=>n.startsWith('.depot-install-')))
})
for(const replace of [false,true])test('post-install failure restores original bytes and target, replace='+replace,async t=>{
 const f=await setup(t,{replace,finish(){throw Error('activation failed')}}),op=await f.run()
 assert.equal(op.state,'failed_restored',op.error?.message)
 assert.equal(op.result.rollback,true)
 assert.equal(await f.read('package.json'),json(f.manifest))
 assert.equal(await f.read('pnpm-lock.yaml'),f.lock)
 assert.equal(await f.read('node_modules/.pnpm/lock.yaml'),f.lock)
 if(replace)assert.equal(await f.read('node_modules/new-plugin/keep'),'previous')
 else await assert.rejects(access(f.file('node_modules/new-plugin')),{code:'ENOENT'})
})
test('external edits stop rollback and menu recovery is bound to the preview',async t=>{
 let original
 const f=await setup(t,{replace:true,async finish({file,read}){
  original=await read('package.json')
  await writeFile(file('package.json'),json({...JSON.parse(original),user:'keep'}))
  throw Error('activation failed')
 }}),op=await f.run()
 assert.equal(op.state,'recovery_required')
 assert.equal(JSON.parse(await f.read('package.json')).user,'keep')
 const preview=await inspectRecovery(op.operationId,f.options)
 assert.ok(preview.canRestore)
 await assert.rejects(recoverOperation(op.operationId,{...f.options,expectedCurrentFingerprint:preview.currentFingerprint}),{code:'RECOVERY_CONFLICT'})
 await writeFile(f.file('package.json'),original)
 await assert.rejects(recoverOperation(op.operationId,{...f.options,expectedCurrentFingerprint:preview.currentFingerprint}),{code:'RECOVERY_CONFLICT'})
 const next=await inspectRecovery(op.operationId,f.options)
 const recovered=await recoverOperation(op.operationId,{...f.options,expectedCurrentFingerprint:next.currentFingerprint})
 assert.equal(recovered.state,'failed_restored')
 assert.equal(await f.read('node_modules/new-plugin/keep'),'previous')
})
test('an unsupported host lock stops before changing the target',async t=>{
 const f=await setup(t,{replace:true})
 await writeFile(f.file('node_modules/.pnpm/lock.yaml'),"lockfileVersion: '99'\n")
 const op=await f.run()
 assert.equal(op.state,'failed')
 assert.equal(op.result.changed,false)
 assert.equal(await f.read('node_modules/new-plugin/keep'),'previous')
 assert.equal(await f.read('package.json'),json(f.manifest))
})
test('a missing installed lock is rebuilt offline and removed again on rollback',async t=>{
 for(const reject of [false,true]){
  const f=await setup(t,{async finish({read}){
   assert.equal(await read('node_modules/.pnpm/lock.yaml'),await read('pnpm-lock.yaml'))
   if(reject)throw Error('installation check failed')
  }})
  const snapshot=f.file('node_modules/.pnpm/lock.yaml')
  await rm(snapshot)
  const op=await f.run()
  assert.equal(op.state,reject?'failed_restored':'awaiting_reload')
  if(reject)await assert.rejects(access(snapshot),{code:'ENOENT'})
  else assert.equal(await readFile(snapshot,'utf8'),await f.read('pnpm-lock.yaml'))
 }
})
test('after interruption a new manager can restore a committed replacement from disk',async t=>{
 const f=await setup(t,{replace:true}),{host,adapter,storeDir}=f.options
 const op={hostId:host.hostId,operationId:'simulated-exit',state:'backing_up',plan:f.plan}
 await stageInstall(host,op,adapter,{path:f.plan._inspection.archivePath},{})
 await adapter.withInstallLock(host,()=>commitInstall(host,op,{persist:()=>saveOperation(op,{storeDir})}))
 await assert.rejects(access(f.file('node_modules/new-plugin/keep')),{code:'ENOENT'})
 const preview=await inspectRecovery(op.operationId,{host,storeDir})
 assert.equal(preview.canRestore,true)
 const restored=await recoverOperation(op.operationId,{...f.options,expectedCurrentFingerprint:preview.currentFingerprint})
 assert.equal(restored.state,'failed_restored')
 assert.equal(await f.read('package.json'),json(f.manifest))
 assert.equal(await f.read('node_modules/new-plugin/keep'),'previous')
 await assert.rejects(recoverOperation(op.operationId,f.options),{code:'NO_SNAPSHOT'})
})
test('external writes inside the new plugin are preserved even when activation fails',async t=>{
 const f=await setup(t,{async finish({file}){
  await writeFile(file('node_modules/new-plugin/other'),'external')
  throw Error('activation failed')
 }})
 const op=await f.run()
 assert.equal(op.state,'recovery_required')
 assert.equal(op.error.recovery.code,'RECOVERY_CONFLICT')
 assert.equal(await f.read('node_modules/new-plugin/other'),'external')
})
