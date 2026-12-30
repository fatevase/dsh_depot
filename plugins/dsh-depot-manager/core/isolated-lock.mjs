import path from 'node:path'
import {parse,parseDocument} from 'yaml'
import {fail} from '../contracts/constants.mjs'

// Only transplant a self-contained file: leaf. Never union an arbitrary
// dependency graph with the host's graph, or prune old shared resolutions.
export function isolatedLeaf(source,stage,profile,plan){
 const lock=parse(source),name=plan.packageName,ref=lock.importers?.['.']?.dependencies?.[name]
 const key=name+'@'+ref?.version,pkg=lock.packages?.[key],snapshot=lock.snapshots?.[key]
 if(String(lock.lockfileVersion)!=='9.0'||!ref?.version?.startsWith('file:')||
    pkg?.resolution?.tarball!==ref.version||!pkg.resolution.integrity||pkg.version!==plan.version||
    !snapshot||Object.keys(snapshot).length||Object.keys(lock.packages).length!==1||pkg.hasBin)
   fail('UNSUPPORTED_OFFLINE_GRAPH','成品需要额外依赖或全局命令，请先打包为独立插件。原配置未变动。')
 const archive=path.resolve(stage,ref.version.slice(5))
 if(archive!==path.resolve(plan._inspection.archivePath))fail('ARTIFACT_CHANGED','临时安装记录的成品路径不一致')
 const version='file:'+path.relative(profile,archive).split(path.sep).join('/')
 const specifier='file:'+archive.split(path.sep).join('/')
 return {name,version,specifier,pkg:{...pkg,resolution:{...pkg.resolution,tarball:version}},settings:lock.settings}
}

export function mergeLock(text,leaf){
 const {name,version,specifier,pkg,settings}=leaf
 const doc=parseDocument(text??"lockfileVersion: '9.0'\nimporters:\n  .: {}\n")
 if(doc.errors.length||String(doc.get('lockfileVersion'))!=='9.0'||!doc.hasIn(['importers','.']))
   fail('UNSUPPORTED_LOCKFILE','无法安全更新此格式的 pnpm 锁文件，原依赖已保留。')
 if(text===null)doc.set('settings',settings)
 const entry=['importers','.','dependencies',name],key=name+'@'+version
 const old=doc.getIn([...entry,'version'])
 // Keep the previous resolution if anything else still references it.
 if(typeof old==='string'&&old.startsWith('file:')&&old!==version){
  const oldKey=name+'@'+old
  const data=doc.toJS()
  delete data.importers['.'].dependencies[name]
  if(data.packages)delete data.packages[oldKey]
  if(data.snapshots)delete data.snapshots[oldKey]
  if(!JSON.stringify(data).includes(old)){
   doc.deleteIn(['packages',oldKey])
   doc.deleteIn(['snapshots',oldKey])
  }
 }
 doc.setIn(entry,{specifier,version})
 doc.setIn(['packages',key],pkg)
 doc.setIn(['snapshots',key],{})
 return doc.toString({lineWidth:0})
}
