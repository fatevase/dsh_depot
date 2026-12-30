// File upload only prepares a selection. The single modal confirmation authorizes installation.
export async function prepareImports(client,groups,onProgress=()=>{}){
 if(!groups.length||groups.length>20)throw new Error('请选择 1—20 个离线包或成品文件夹')
 const items=[]
 for(const files of groups){
  try{items.push(await client.importFiles(files))}
  catch(e){items.push({importId:crypto.randomUUID(),packageName:files[0]?.file.name??'导入项',blockers:[{code:e.code,message:e.message}],warnings:[],checks:{}})}
  onProgress([...items])
 }
 return items
}
export function selectionProblem(items){
 const names=new Set()
 for(const item of items){
  if(item.blockers?.length)return item.blockers[0].message??'所选插件未通过检查'
  if(names.has(item.packageName))return '同一个插件只能保留一个版本，请移除重复项。'
  names.add(item.packageName)
 }
 return ''
}
export function previewChanges(items,installed){
 return items.map(item=>{
  const old=installed.find(row=>row.name===item.packageName)
  const action=old?(old.version===item.version?'重装':'替换'):'新装'
  return {...item,action,previousVersion:old?.version??null}
 })
}
export async function installPrepared(client,items,onProgress=()=>{}){
 if(!items.length)throw new Error('请先选择离线包或成品文件夹')
 const problem=selectionProblem(items)
 if(problem)throw new Error(problem)
 const results=[]
 for(const item of items){
  const plan=await client.plan({action:'install',importId:item.importId,acceptUnverified:true})
  if(item.action&&((plan.action==='replace')!==(item.action!=='新装')||
     (plan.previousVersion??null)!==item.previousVersion)){
   throw new Error(item.packageName+' 的已安装版本已变化，请刷新后重新核对。')
  }
  const operation=await client.start(plan.planId)
  const row={...operation,result:{packageName:item.packageName,...operation.result}}
  results.push(row);onProgress(row)
  if(!['awaiting_reload','succeeded'].includes(row.state))break
 }
 return results
}
