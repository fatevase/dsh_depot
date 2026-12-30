<script>
 let {url,manager=false}=$props()
 let copied=$state(''),manual=$state('')
 async function copy(){
  const value=url
  copied=manual=''
  try{await navigator.clipboard.writeText(value);copied=value}
  catch{manual=value}
 }
</script>
<div class="dv-doc-note">
 <strong>{manager?'首次安装管理器':'直接安装插件'} · DSH Plugins</strong>
 <p>打开 Plugins → 添加插件 → 安装第三方插件。在“包名或地址”中粘贴链接，或填写下载后 .tgz 文件的绝对路径。安装完成后点击「立即启用」。{manager?'侧栏出现「离线插件」后即可导入。':''}若 DSH 提示需要重启，请按提示操作。</p>
 {#if url}
  <button type="button" class="dv-primary" onclick={copy}>{copied===url?'已复制安装链接':'复制安装链接'}</button>
  {#if manager}<a class="dv-text-link" href={url}>下载管理器 .tgz ↓</a>{/if}
  {#if manual===url}<p role="status">请手动复制此链接</p><code class="dv-code">{url}</code>{/if}
 {/if}
 <p class="dv-small-note">内置安装可能联网解析依赖。{manager?'必须断网安装时，请用下方独立安装包。':'若需强制离线，请下载成品并在「离线插件」中导入。'}</p>
</div>
<style>
 button{cursor:pointer;margin:4px 12px 4px 0}
 code{overflow-wrap:anywhere;white-space:normal}
</style>
