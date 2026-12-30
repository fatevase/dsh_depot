import path from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {mkdir,writeFile,readFile} from 'node:fs/promises'
import {parse as parseYaml} from 'yaml'
import {offlinePolicyArgs,offlinePolicyNotice} from '../../adapters/offline-policy.mjs'
import {fail} from '../../contracts/constants.mjs'
// Inside DSH, use its package operation service and live layer controls. The
// external bootstrap keeps its CLI adapter for environments without a running host.
export function liveInstallAdapter({profile,pluginManager,fallback,loadOperations,loadAtomic}){
 const atomicApi=()=>loadAtomic?loadAtomic():import(pathToFileURL(createRequire(profile.installAnchor).resolve('@deepseek-ai/dsh-atomic-write')))
 return{...fallback,liveInstall:true,
 async withInstallLock(host,fn){
  if(profile.dir!==host.profileDir)fail('HOST_CHANGED','当前 DSH 配置路径已改变')
  return (await atomicApi()).withFileLock(path.join(profile.dir,'package.json'),fn,{waitMs:10000})
 },
 async stageInstall(host,action,options){return this.applyDirect(host,action,options)},
 async finishInstall(host,action){
  const activated=await pluginManager.setBundleEnabled(action.packageName,true)
  if(activated.error||activated.application==='failed')fail('DSH_ENABLE_FAILED',activated.error?.diagnostic??'文件已安装，但 DSH 未能启用插件',{logPath:path.join(action.storeDir,'dsh.log')})
  return activated.application
 },
 async applyDirect(host,action,{signal,onOutput}={}){
  if(action.action==='remove')return fallback.applyDirect(host,action,{signal,onOutput})
  if(signal?.aborted)fail('ABORT_ERR','安装已取消')
  const operations=loadOperations?await loadOperations():await import(pathToFileURL(createRequire(profile.installAnchor).resolve('@deepseek-ai/dsh-plugin-manager/operations')))
  const atomic=await atomicApi()
  // Check activation as well as installation before touching the profile.
  if(typeof operations?.runProfilePnpm!=='function'||typeof atomic?.withFileLock!=='function'||typeof pluginManager?.setBundleEnabled!=='function'){
   fail('HOST_CAPABILITY_UNVERIFIED','当前 DSH 缺少安装、写锁或启用插件所需的接口，未修改配置。')
  }
  const logPath=path.join(action.storeDir,'dsh.log')
  const destination=action.stage?{...profile,dir:action.stage,home:action.home,cwd:action.stage}:profile
  await atomic.withFileLock(path.join(destination.dir,'package.json'),async()=>{
  if(signal?.aborted)fail('ABORT_ERR','安装已取消')
  let storeDir
  try{storeDir=parseYaml(await readFile(path.join(profile.dir,'node_modules/.modules.yaml'),'utf8'))?.storeDir}catch(e){if(e.code!=='ENOENT')throw e}
  if(storeDir!==undefined&&(typeof storeDir!=='string'||!path.isAbsolute(storeDir)))fail('INVALID_STORE','目标 DSH 的现有 store 路径无效')
  const lockfileArgs=offlinePolicyArgs()
  onOutput?.(offlinePolicyNotice)
  const result=await operations.runProfilePnpm({...destination,profile:profile.name},['add',action.path,'--offline','--ignore-scripts',...(storeDir?['--store-dir',storeDir]:[]),...lockfileArgs],{
   ...profile.packageManager,execution:'service',signal,outputBytes:262144,lockWaitMs:10000,lookupTimeoutMs:10000,idleTimeoutMs:30000,activateNewBundles:false,
   env:{...profile.packageManager?.env,npm_config_offline:'true',npm_config_ignore_scripts:'true',COREPACK_ENABLE_NETWORK:'0'},onOutput
  })
  await mkdir(action.storeDir,{recursive:true,mode:0o700})
  await writeFile(logPath,result.output??'',{mode:0o600})
  if(signal?.aborted)fail('ABORT_ERR','安装已取消')
  if(result.exitCode!==0||result.timedOut)fail('DSH_INSTALL_FAILED',`DSH 安装未完成：${result.output??'请查看操作日志'}`,{logPath})
  },{waitMs:10000})
  return{logPath,application:action.stage?undefined:await this.finishInstall(host,action)}
 }}
}
