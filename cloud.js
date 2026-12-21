/* Server is authoritative. Legacy browser records are kept until explicit import. */
(() => {
 'use strict';
 const initial=window.__OLHAN_CLOUD__;if(!initial)return;
 let revision=initial.revision,ready=revision>0,pending=null,running=null,blocked=false,exclusive=false,confirmed=JSON.stringify(db);
 const bar=document.createElement('div');bar.id='cloud-status';bar.setAttribute('role','status');
 bar.style.cssText='position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:10000;background:#173e39;color:white;padding:12px 18px;border-radius:12px;max-width:95vw;font:14px sans-serif;box-shadow:0 4px 24px #0004';document.body.append(bar);
 const label=document.createElement('span');bar.append(label);
 function status(text){label.textContent=text;}
 function download(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(db)],{type:'application/json'}));a.download='olhan-alteracoes-pendentes.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
 const exportButton=document.createElement('button');exportButton.textContent='Exportar cópia';exportButton.style.cssText='margin-left:12px;color:inherit;background:transparent;border:1px solid white;border-radius:4px;padding:4px 8px;cursor:pointer';exportButton.onclick=download;bar.append(exportButton);
 async function api(url,body,method='POST'){
  const r=await fetch(url,{method,credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json();if(!r.ok){const e=Error(j.error||'O servidor não confirmou o salvamento.');e.status=r.status;throw e;}return j;
 }
 async function sendFile(file,patient,name,type,migration=false){
  if(typeof file!=='string'&&!migration){
   if(file.size>52428800)throw Error('Limite de 50 MB por arquivo.');
   const pending=await api('/api/media-upload',{action:'init',patient,name,type:type||file.type,size:file.size});
   try{for(let i=0;i<pending.chunks;i++){
    status('Enviando arquivo… '+Math.round(i/pending.chunks*100)+'%');
    const blob=file.slice(i*pending.chunkSize,Math.min(file.size,(i+1)*pending.chunkSize));
    const encoded=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(blob)});
    await api('/api/media-upload',{action:'chunk',patient,id:pending.id,index:i,base64:encoded});
    if(i%3===2||i===pending.chunks-1)await api('/api/media-upload',{action:'assemble',patient,id:pending.id,part:Math.floor(i/3)});
   }return await api('/api/media-upload',{action:'finish',patient,id:pending.id});
   }catch(e){await api('/api/media-upload',{action:'abort',patient,id:pending.id}).catch(()=>{});throw e;}
  }
  const encoded=typeof file==='string'?file:await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
  const parts=/^data:([^;,]+);base64,(.*)$/.exec(encoded);if(!parts)throw Error('Anexo local inválido: '+name);
  return api('/api/files',{patient,name,type:type||parts[1],base64:parts[2],migration});
 }
 async function migrateFiles(data){
  for(const file of data.files){if(!String(file.data||'').startsWith('data:'))continue;
   status('Enviando anexo ao servidor: '+file.name);
   const uploaded=await sendFile(file.data,file.patient,file.name,file.type,true);
   file.cloudId=uploaded.id;file.data=uploaded.data;file.type=uploaded.type;
  }return data;
 }
 async function drain(){
  try{while(pending!==null){const next=pending;pending=null;status('Salvando no servidor…');const data=JSON.parse(next);await migrateFiles(data);
   const result=await api('/api/workspace',{revision,data},'PUT');revision=result.revision;confirmed=JSON.stringify(data);savedSnapshot=confirmed;
   // Keep metadata converted during a legacy import, unless newer edits exist.
   if(pending===null){db=data;render();}status(result.portalPending?'Dados salvos. O pré-cadastro de acesso será tentado novamente ao gerar o link.':'Salvo no servidor · versão '+revision);
  }}catch(e){blocked=true;pending=JSON.stringify(db);status(e.message+' Exporte sua cópia antes de sair.');throw e;}
 }
 function persist(){
  if(!ready||blocked||exclusive){toast('Salvamento bloqueado. Aguarde a operação atual ou exporte suas alterações pendentes.');return false;}
  pending=JSON.stringify(db);if(!running){running=drain().catch(()=>{}).finally(()=>{running=null;});}return true;
 }
 window.OlhanCloud={save:persist,async flush(){if(!ready||blocked)throw Error('Dados ainda não disponíveis no servidor.');if(running)await running;if(blocked)throw Error('Há alterações sem confirmação do servidor.');},status:()=>({revision,ready,pending:!!running,blocked})};
 window.OlhanCloud.deletion=async function(plan){
  if(exclusive)throw Error('Aguarde a operação atual.');
  await window.OlhanCloud.flush();
  if(exclusive)throw Error('Aguarde a operação atual.');
  exclusive=true;const before=JSON.stringify(db);status('Confirmando operação no servidor…');
  try{
   const result=await api('/api/workspace',{action:'manage-exclusions',revision,kind:plan.kind,ref:plan.ref,scope:plan.scope,plan});
   if(JSON.stringify(db)!==before){blocked=true;pending=JSON.stringify(db);throw Error('Outras alterações ocorreram durante a operação. Exporte sua cópia e recarregue para conferir a versão do servidor.');}
   revision=result.revision;db=result.data;confirmed=JSON.stringify(db);savedSnapshot=confirmed;
   status(result.portalPending?'Operação salva. O acesso do paciente já segue o cadastro atualizado.':'Salvo no servidor · versão '+revision);
  }catch(e){status(e.message);throw e;}finally{exclusive=false;}
 };
 save=persist;
 const oldToast=toast;toast=function(message){if(running&&/salv|registrad|atualizad|criad|anexad|excluí|removid/i.test(message))return oldToast('Alteração em processamento. Confira a confirmação de salvamento no servidor.');return oldToast(message);};
 window.addEventListener('beforeunload',e=>{if(running||pending!==null||exclusive){e.preventDefault();e.returnValue='';}});
 uploadFile=async function(el){const file=el.files?.[0];el.value='';if(!file)return;if(file.size>52428800)return toast('Limite de 50 MB por arquivo.');const pid=el.dataset?.patient||patientId,folder=el.dataset?.folder||'Geral';
  if(!db.patients.some(p=>p.id===pid)||!db.fileFolders?.includes(folder))return toast('Abra o prontuário e selecione uma pasta válida antes de anexar.');
  try{await OlhanCloud.flush();status('Enviando arquivo ao servidor…');const item=await sendFile(file,pid,file.name,file.type);db.files.push({...item,cloudId:item.id,patient:pid,folder,date:today});persist();await OlhanCloud.flush();render();}
  catch(e){status(e.message||'Não foi possível salvar o arquivo.');}
 };
 // Legacy data stays in the browser until the administrator explicitly imports
 // it. Having a local copy must not prevent support from opening the server.
 function mergeLegacy(server,local){
  if(Array.isArray(server)&&Array.isArray(local)){
   const keys=new Set(server.map(x=>x&&typeof x==='object'&&x.id?'id:'+x.id:'value:'+JSON.stringify(x)));
   return [...server,...local.filter(x=>{const key=x&&typeof x==='object'&&x.id?'id:'+x.id:'value:'+JSON.stringify(x);if(keys.has(key))return false;keys.add(key);return true;})];
  }
  if(server&&local&&typeof server==='object'&&typeof local==='object'&&!Array.isArray(server)&&!Array.isArray(local)){
   const out={};for(const key of new Set([...Object.keys(local),...Object.keys(server)])){
    if(['__proto__','prototype','constructor'].includes(key))continue;
    out[key]=key in server?(key in local?mergeLegacy(server[key],local[key]):server[key]):local[key];
   }return out;
  }
  return server===undefined?local:server;
 }
 function offerLegacyImport(){
  if(initial.role!=='admin'||!initial.hadLegacy)return;
  const button=document.createElement('button');button.id='cloud-import-legacy';button.textContent='Importar cópia antiga';button.style.cssText=exportButton.style.cssText;bar.append(button);
  button.onclick=async()=>{
   if(!confirm('Adicionar os dados antigos deste navegador à base do servidor? Registros com o mesmo identificador serão mantidos conforme o servidor. A cópia antiga continuará intacta.'))return;
   button.disabled=true;
   const progress=document.createElement('dialog');progress.style.cssText='max-width:90vw;border:0;border-radius:12px;padding:28px';progress.textContent='Importando a cópia antiga. Aguarde a confirmação do servidor…';progress.addEventListener('cancel',e=>e.preventDefault());document.body.append(progress);progress.showModal();
   try{await OlhanCloud.flush();const local=JSON.parse(localStorage.getItem('olhan-v1'));if(!local||!Array.isArray(local.patients)||!Array.isArray(local.files))throw Error('A cópia local não é válida.');
    const imported=await migrateFiles(local);
    // Importing an old browser copy must not silently restore excluded rows.
    const excludedPatients=new Set((db.recycleBin||[]).filter(i=>i.kind==='patient').map(i=>i.patient.id));
    const excludedAppointments=new Set((db.recycleBin||[]).filter(i=>i.kind==='appointments').flatMap(i=>i.items.map(a=>a.id)));
    imported.patients=imported.patients.filter(p=>!excludedPatients.has(p.id));
    imported.appointments=(imported.appointments||[]).filter(a=>!excludedAppointments.has(a.id)&&!excludedPatients.has(a.patient));
    const excludedEvolutions=new Set((db.recycleBin||[]).filter(i=>i.kind==='evolution').map(i=>i.record.id));
    imported.records=(imported.records||[]).filter(r=>!excludedEvolutions.has(r.id));
    const cancelledIds=new Set((db.cancelledInvoices||[]).map(i=>i.id));
    imported.invoices=(imported.invoices||[]).filter(i=>!cancelledIds.has(i.id));
    delete imported.cancelledInvoices;
    imported.recycleBin=[];
    const data=mergeLegacy(JSON.parse(JSON.stringify(db)),imported);
    const result=await api('/api/workspace',{revision,data},'PUT');revision=result.revision;db=data;confirmed=JSON.stringify(data);savedSnapshot=confirmed;render();status('Cópia antiga adicionada. Registros já existentes foram preservados no servidor.');button.remove();
   }catch(e){status(e.message+' A cópia antiga continua intacta.');button.disabled=false;}finally{progress.close();progress.remove();}
  };
 }
 if(ready){status('Dados carregados do servidor · versão '+revision);offerLegacyImport();return;}
 if(initial.role==='support'){
  status('Abrindo o sistema com a base do servidor…');
  const retry=document.createElement('button');retry.id='cloud-open-system';retry.textContent='Tentar abrir novamente';retry.style.cssText=exportButton.style.cssText;retry.hidden=true;bar.append(retry);
  async function initialize(){retry.disabled=true;retry.hidden=true;
   try{const result=await api('/api/workspace',{action:'initialize'});if(!result.data||result.revision<1)throw Error('O servidor ainda não confirmou a abertura.');location.reload();}
   catch(e){status(e.message+' Seus dados antigos foram preservados.');retry.hidden=false;retry.disabled=false;}
  }
  retry.onclick=initialize;initialize();return;
 }
 // Import must happen on the device containing the original records.
 const overlay=document.createElement('div');overlay.style.cssText='position:fixed;inset:0;z-index:9999;background:#f6f2ea;display:grid;place-items:center;padding:24px;overflow:auto';
 const panel=document.createElement('section');panel.style.cssText='max-width:600px;background:white;padding:32px;border-radius:16px;box-shadow:0 8px 40px #193c3820';overlay.append(panel);document.body.append(overlay);
 const title=document.createElement('h1');title.textContent='Seus dados, agora no servidor';panel.append(title);
 const copy=document.createElement('p');copy.textContent=initial.role==='admin'?(initial.hadLegacy?'Encontramos os dados deste navegador. Confira e importe a cópia original da Paula. Os dados antigos continuarão preservados neste aparelho.':'Abra este sistema no navegador que já contém os cadastros da Paula para importar os dados. Inicie vazio somente se ainda não houver cadastros.'): 'A Paula precisa abrir o sistema no navegador que contém seus cadastros e importar os dados. Depois, o suporte verá a mesma base.';panel.append(copy);
 const info=document.createElement('p');info.textContent=initial.hadLegacy?(db.patients?.length||0)+' pacientes · '+(db.appointments?.length||0)+' agendamentos · '+(db.files?.length||0)+' anexos neste navegador':'Sem cadastros locais para importar. Exemplos não serão enviados.';panel.append(info);
 const button=document.createElement('button');button.className='btn';button.textContent=initial.hadLegacy?'Importar estes dados para o servidor':'Iniciar uma base vazia';panel.append(button);
 button.onclick=async()=>{if(!confirm(initial.hadLegacy?'Importar os dados e anexos deste navegador para a base compartilhada da Olhan? A cópia antiga será preservada.':'Confirma iniciar uma base vazia? Se a Paula já tem dados em outro navegador, cancele e importe por ele.'))return;
  button.disabled=true;
  try{let data=JSON.parse(JSON.stringify(db));if(!initial.hadLegacy){for(const key of Object.keys(data))if(Array.isArray(data[key]))data[key]=[];}
   data=await migrateFiles(data);const result=await api('/api/workspace',{revision:0,data},'PUT');revision=result.revision;db=data;confirmed=JSON.stringify(data);savedSnapshot=confirmed;ready=true;overlay.remove();render();status('Importação concluída. Dados salvos no servidor.');
  }catch(e){status(e.message+' A cópia antiga continua preservada.');button.disabled=false;}
 };
 status('Aguardando confirmação da importação.');
})();

