import path from 'node:path'
import {lstat,mkdir,readFile,rename,rm,writeFile,realpath} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {parse} from 'yaml'
import {isDeepStrictEqual} from 'node:util'
import {auditTree,digest,readJson,atomicJson,fileHash} from './files.mjs'
import {configurationFingerprint} from './snapshots.mjs'
import {isolatedLeaf,mergeLock} from './isolated-lock.mjs'
import {checkedId} from './receipts.mjs'
import {validPackageName} from '../contracts/validate.mjs'
import {fail} from '../contracts/constants.mjs'

const metadata=['pnpm-lock.yaml','node_modules/.pnpm/lock.yaml','package.json']
const missing=e=>{if(e.code!=='ENOENT')throw e;return null}
const stat=file=>lstat(file).catch(missing)
const conflict=()=>fail('RECOVERY_CONFLICT','插件或配置在安装期间被其他程序改动，已保留恢复点，拒绝覆盖。')
const json=p=>JSON.stringify(p,null,2)+'\n'
const checkAbort=signal=>{if(signal?.aborted)fail('ABORT_ERR','安装已取消')}
function paths(host,op){
 const root=host.profileDir,name=op.plan.packageName
 if(!validPackageName(name)||!/^[-\w]+$/.test(host.profileName))
  fail('RECOVERY_HOST_MISMATCH','目标配置或插件名称不一致')
 const work=path.join(root,'.depot-install-'+checkedId(op.operationId))
 return {root,work,target:path.join(root,'node_modules',name),previous:path.join(work,'previous'),
  stage:path.join(work,'profiles',host.profileName),journal:path.join(work,'journal.json')}
}
async function checkPaths(host,op){
 const p=paths(host,op)
 if(await realpath(p.root)!==op.plan.beforeState.profileDir)fail('RECOVERY_HOST_MISMATCH','配置目录已改变')
 for(const dir of [p.root,p.work,path.join(p.root,'node_modules'),path.dirname(p.target),path.join(p.root,'node_modules/.pnpm')]){
  const s=await stat(dir)
  if(s&&!s.isDirectory())fail('UNSAFE_PROFILE','安装目录不能是链接或非目录文件')
 }
 return p
}
async function readText(file){
 const s=await stat(file)
 if(!s)return null
 if(!s.isFile())fail('UNSAFE_PROFILE','配置文件不能是链接')
 return readFile(file,'utf8')
}
async function tree(dir){
 const s=await stat(dir)
 if(!s)return null
 if(!s.isDirectory())fail('UNSAFE_PROFILE','请先通过 DSH 解除目标插件链接，安装器不会覆盖链接')
 return digest(JSON.stringify(await auditTree(dir)))
}
async function replace(file,expected,next){
 if(await readText(file)!==expected)conflict()
 if(expected===next)return
 if(next===null)return rm(file)
 const tmp=file+'.'+randomUUID()+'.tmp'
 await writeFile(tmp,next,{mode:0o600,flag:'wx'})
 try{
  if(await readText(file)!==expected)conflict()
  await rename(tmp,file)
 }finally{await rm(tmp,{force:true})}
}
function enabledManifest(manifest,name){
 const p=structuredClone(manifest)
 p.dsh??={};p.dsh.profile??={};const bundles=p.dsh.profile.bundles??=[]
 if(!bundles.some(b=>b===name||b?.name===name))bundles.push(name)
 return p
}

// A fresh DSH home keeps pnpm from seeing any installed registry or Git
// dependencies. Both staging and backup stay on the target volume for rename.
export async function stageInstall(host,op,adapter,action,options){
 const {work,stage,root}=await checkPaths(host,op)
 const workspace=parse(await readText(path.join(root,'pnpm-workspace.yaml'))??'{}')
 if(workspace?.nodeLinker&&workspace.nodeLinker!=='hoisted')
  fail('UNSUPPORTED_LAYOUT','此配置未使用 DSH 的 hoisted 目录布局，已停止安装。')
 await mkdir(work,{mode:0o700})
 op.isolated=true
 await mkdir(stage,{recursive:true,mode:0o700})
 await atomicJson(path.join(stage,'package.json'),{name:'depot-staging',private:true,dependencies:{},dsh:{profile:{bundles:[]}}})
 await writeFile(path.join(stage,'pnpm-workspace.yaml'),'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n')
 options.onOutput?.('仅在临时配置中安装新成品，保留已有插件的依赖。\n')
 const result=await adapter.stageInstall(host,{...action,stage,home:work},options)
 checkAbort(options.signal)
 if(await fileHash(action.path)!==op.plan.packageSha256)fail('ARTIFACT_CHANGED','安装时成品已改变')
 return result
}

// Caller holds DSH's package.json lock. Persist the journal and its digest
// before the first rename so a killed process can resume the same rollback.
export async function commitInstall(host,op,{live,persist,signal}){
 const {root,stage,target,previous,journal}=await checkPaths(host,op)
 const {plan}=op,name=plan.packageName
 const staged=path.join(stage,'node_modules',name)
 const pkg=await readJson(path.join(staged,'package.json'))
 if(pkg.name!==name||pkg.version!==plan.version)fail('INSTALL_IDENTITY_MISMATCH','临时安装结果与成品不符')
 const leaf=isolatedLeaf(await readFile(path.join(stage,'pnpm-lock.yaml'),'utf8'),stage,root,plan)
 const before=await Promise.all(metadata.map(f=>readText(path.join(root,f))))
 const manifest=JSON.parse(before[2])
 if(!isDeepStrictEqual(manifest,plan.beforeState.manifest))fail('HOST_CHANGED','安装期间配置发生变化')
 const existing=await tree(target)
 if(existing&&!Object.hasOwn(manifest.dependencies??{},name))fail('TARGET_IN_USE','目标目录已被其他依赖占用')
 const empty=!Object.keys(manifest.dependencies??{}).length
 manifest.dependencies??={}
 manifest.dependencies[name]=leaf.specifier
 const enabled=enabledManifest(manifest,name)
 const wanted=before[0]!==null||empty?mergeLock(before[0],leaf):null
 // DSH may remove just the installed lock. In an existing pnpm virtual
 // store, seed it from the wanted lock without running resolution again.
 const virtualStore=await stat(path.join(root,'node_modules/.pnpm'))
 const installed=before[1]!==null?mergeLock(before[1],leaf):virtualStore?wanted:null
 const after=[wanted,installed,json(live?manifest:enabled)]
 const record={before,after,enabled,existing,incoming:await tree(staged)}
 if(!record.incoming||await configurationFingerprint(root)!==plan.beforeState.fingerprint)
  fail('HOST_CHANGED','安装期间配置发生变化')
 checkAbort(signal)
 await atomicJson(journal,record)
 op.installJournal=digest(JSON.stringify(record))
 await persist()
 checkAbort(signal)
 if(await tree(target)!==existing)conflict()
 await mkdir(path.dirname(target),{recursive:true})
 if(existing)await rename(target,previous)
 await rename(staged,target)
 for(const [i,f] of metadata.entries()){
  checkAbort(signal)
  await replace(path.join(root,f),before[i],after[i])
 }
}

export async function rollbackInstall(host,op){
 const {root,target,previous,journal,work}=await checkPaths(host,op)
 const record=JSON.parse(await readText(journal))
 if(!record||digest(JSON.stringify(record))!==op.installJournal)fail('SNAPSHOT_CORRUPT','安装恢复记录不完整')
 const {before,after,existing,incoming,enabled}=record
 const now=await Promise.all(metadata.map(f=>readText(path.join(root,f))))
 for(const [i,value] of now.entries()){
  if(value===before[i]||value===after[i])continue
  if(i===2&&value&&isDeepStrictEqual(JSON.parse(value),enabled))continue
  conflict()
 }
 const saved=await tree(previous),current=await tree(target)
 if(saved&&(saved!==existing||current&&current!==incoming))conflict()
 if(!saved&&current!==existing&&(existing||current!==incoming))conflict()
 if(current&&(saved||!existing))await rename(target,path.join(work,'rejected'))
 if(saved)await rename(previous,target)
 for(const [i,f] of metadata.entries())await replace(path.join(root,f),now[i],before[i])
 if(await tree(target)!==existing)conflict()
}
export async function cleanupInstall(host,op){
 const {work}=await checkPaths(host,op)
 await rm(work,{recursive:true,force:true})
}
