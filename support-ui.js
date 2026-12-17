(()=>{'use strict';
const names={acesso:'Acesso',agenda:'Agenda',evolucao:'Evoluções e prontuário',arquivos:'Arquivos',outro:'Outro'};
const origin='/api/support';
const template=`<section class="card olhan-support" data-support-panel>
 <p role="status" data-support-status>Carregando chamados…</p>
 <form data-support-form hidden novalidate>
  <label>Assunto<select name="category" required><option value="">Selecione</option>${Object.entries(names).map(([key,value])=>'<option value="'+key+'">'+value+'</option>').join('')}</select></label>
  <label>O que aconteceu?<textarea name="description" minlength="3" maxlength="2000" rows="4" required placeholder="Ex.: Na agenda, toquei em Salvar e apareceu uma mensagem de erro."></textarea></label>
  <p>Não inclua nomes, prontuários ou outros dados de pacientes. Recorte ou cubra esses dados também nos prints.</p>
  <label>Prints do erro (até 2)<input type="file" name="prints" accept="image/png,image/jpeg,image/webp" multiple></label>
  <label>Áudio original (sem transcrição)<input type="file" name="audio" accept="audio/*,.opus,.m4a,.ogg,.wav,.mp3,.webm"></label>
  <div data-recorder hidden>
   <button type="button" data-record>Gravar áudio</button>
   <button type="button" data-stop hidden>Parar gravação</button>
   <button type="button" data-discard hidden>Descartar áudio gravado</button>
   <audio data-preview controls hidden></audio>
   <p role="status" data-record-status></p>
  </div>
  <p>Áudio e prints são opcionais. Limite total: 3 MB por chamado.</p>
  <p data-support-submit-status role="status" aria-live="polite" tabindex="-1"></p>
  <button class="olhan-support-send" type="submit">Enviar chamado</button>
 </form>
 <h2 data-support-heading>Chamados</h2>
 <div data-support-list></div>
 </section>`;
const guessed={opus:'audio/opus',ogg:'audio/ogg',m4a:'audio/mp4',mp3:'audio/mpeg',wav:'audio/wav',webm:'audio/webm',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
function asAttachment(f){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=reader.onabort=()=>reject(Error('Não consegui ler um dos anexos.'));
  reader.onload=()=>resolve({type:guessed[f.name.toLowerCase().split('.').pop()]||f.type,data:String(reader.result).split(',')[1]});
  reader.readAsDataURL(f);
 });
}
async function request(body){
 const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),45000);
 try{
  const options={credentials:'same-origin',cache:'no-store',signal:controller.signal};
  const r=await fetch(origin,body?{...options,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:options);
  const d=await r.json().catch(()=>null);
  if(!r.ok||!d){
   const message=r.status===413?'Os anexos ultrapassam o limite de envio. Reduza os arquivos e tente novamente.':r.status===401?'Sua sessão expirou. Preserve seu relato e entre novamente.':d?.error||'Não consegui acessar o suporte agora.';
   throw Object.assign(Error(message),{code:d?.code||'SUPPORT_HTTP_ERROR'});
  }
  return d;
 }catch(e){
  if(controller.signal.aborted)throw Error('O envio demorou além do esperado. Confira Meus chamados e tente novamente com o mesmo protocolo.');
  if(e instanceof TypeError)throw Error('Não consegui conectar ao suporte. Verifique sua internet e tente novamente.');
  throw e;
 }finally{clearTimeout(timeout);}
}
function mount(panel){
 if(!panel||panel.dataset.mounted)return;
 panel.dataset.mounted='true';
 const form=panel.querySelector('form'),status=panel.querySelector('[data-support-status]'),list=panel.querySelector('[data-support-list]');
 const submitStatus=form.querySelector('[data-support-submit-status]');
 const sendButton=form.querySelector('button[type="submit"]');
 const feedback=(message,error=false)=>{submitStatus.textContent=message;submitStatus.classList.toggle('support-error',error);if(error)submitStatus.focus({preventScroll:false});};
 let busy=false,nextId=null,clip=null,rec=null,stream=null,timer=null,previewUrl=null;
 const recBox=form.querySelector('[data-recorder]'),start=recBox.querySelector('[data-record]'),
  stop=recBox.querySelector('[data-stop]'),discard=recBox.querySelector('[data-discard]'),
  audioPreview=recBox.querySelector('[data-preview]'),micStatus=recBox.querySelector('[data-record-status]');
 const cleanTracks=()=>{clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());stream=null;};
 const clearClip=()=>{clip=null;discard.hidden=true;audioPreview.hidden=true;audioPreview.removeAttribute('src');if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;};
 const stopRecording=()=>{if(rec?.state==='recording')rec.stop();};
 form.elements.audio.addEventListener('change',()=>{clearClip();micStatus.textContent='';});
 if(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder){
  recBox.hidden=false;
  const onHide=()=>{if(document.hidden)stopRecording();};
  document.addEventListener('visibilitychange',onHide);
  const watcher=new MutationObserver(()=>{if(!panel.isConnected){stopRecording();cleanTracks();clearClip();document.removeEventListener('visibilitychange',onHide);watcher.disconnect();}});
  watcher.observe(document.body,{childList:true,subtree:true});
  start.addEventListener('click',async()=>{
   if(busy||rec?.state==='recording')return;
   start.disabled=true;
   try{
    stream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(!panel.isConnected||document.hidden){cleanTracks();start.disabled=false;return;}
    const mime=['audio/mp4','audio/webm;codecs=opus','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
    rec=new MediaRecorder(stream,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:48000});
    const chunks=[];let failed=false;
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    rec.onerror=()=>{failed=true;cleanTracks();start.disabled=false;stop.hidden=true;micStatus.textContent='Não consegui gravar. Você pode anexar um áudio.';};
    rec.onstop=()=>{
     cleanTracks();start.disabled=false;stop.hidden=true;
     if(failed||!panel.isConnected)return;
     const type=(rec.mimeType||chunks[0]?.type||'').split(';')[0],extensions={'audio/mp4':'m4a','audio/webm':'webm','audio/ogg':'ogg'};
     const file=new File(chunks,'gravacao.'+(extensions[type]||'audio'),{type});
     if(!extensions[type]||!file.size||file.size>3*1024*1024){micStatus.textContent='Gravação vazia ou grande demais. Tente um áudio mais curto ou anexe um arquivo.';return;}
     clearClip();form.elements.audio.value='';clip=file;previewUrl=URL.createObjectURL(file);
     audioPreview.src=previewUrl;audioPreview.hidden=false;discard.hidden=false;
     micStatus.textContent='Áudio pronto para enviar.';
    };
    rec.start();stop.hidden=false;micStatus.textContent='Gravando… até 90 segundos.';timer=setTimeout(stopRecording,90000);
   }catch{cleanTracks();start.disabled=false;stop.hidden=true;micStatus.textContent='Microfone indisponível. Você pode anexar um áudio.';}
  });
  stop.addEventListener('click',stopRecording);
  discard.addEventListener('click',()=>{clearClip();micStatus.textContent='';});
 }
 const line=(tag,t)=>{const el=document.createElement(tag);el.textContent=t;return el;};
 async function refresh(){
  const {tickets,canCreate}=await request();
  form.hidden=!canCreate;
  panel.querySelector('[data-support-heading]').textContent=canCreate?'Meus chamados':'Caixa de suporte';
  list.replaceChildren();
  if(!tickets.length)list.append(line('p','Nenhum chamado por aqui.'));
  for(const t of tickets){
   const entry=document.createElement('article');entry.className='olhan-support-ticket';
   const role=t.role==='admin'?'Administração':'Colaboração';
   entry.append(line('h3',names[t.category]||'Chamado'),line('p','Protocolo '+t.id+' · '+role),line('p',new Date(t.createdAt).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})),line('p',t.description));
   t.attachments.forEach((a,i)=>{
    const link=line('a',a.type.startsWith('audio/')?'Baixar áudio original':'Baixar print '+(i+1));
    link.href=origin+'?ticket='+encodeURIComponent(t.id)+'&attachment='+i;
    entry.append(link,document.createTextNode(' '));
   });
   list.append(entry);
  }
 }
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(busy)return;
  if(rec?.state==='recording'||start.disabled){feedback('Finalize a gravação antes de enviar.',true);return;}
  const category=form.elements.category.value,description=form.elements.description.value.trim();
  if(!Object.hasOwn(names,category)){feedback('Selecione o assunto do chamado.',true);form.elements.category.focus();return;}
  if(description.length<3||description.length>2000){feedback('Descreva o problema em 3 a 2000 caracteres.',true);form.elements.description.focus();return;}
  const pics=Array.from(form.elements.prints.files),audio=clip||form.elements.audio.files[0];
  const files=audio?[...pics,audio]:pics;
  if(pics.length>2||files.reduce((n,f)=>n+f.size,0)>3*1024*1024){feedback('Envie até 2 prints e 1 áudio, com no máximo 3 MB no total.',true);return;}
  const fields=[...form.elements].filter(c=>!c.disabled);fields.forEach(c=>c.disabled=true);busy=true;
  sendButton.textContent='Enviando…';feedback('Enviando chamado…');
  try{
   nextId||=crypto.randomUUID();
   const data=await request({id:nextId,category,description,attachments:await Promise.all(files.map(asAttachment))});
   const msg=data.notified?'Chamado registrado e aviso enviado ao suporte.':'Chamado registrado na caixa de suporte. O aviso por e-mail não foi confirmado.';
   nextId=null;form.reset();clearClip();micStatus.textContent='';await refresh().catch(()=>{});feedback(msg);
  }catch(e){feedback(e.message,true);}
  finally{busy=false;fields.forEach(c=>c.disabled=false);sendButton.textContent='Enviar chamado';}
 });
 refresh().then(()=>status.textContent='').catch(e=>status.textContent=e.message);
}
window.OlhanSupport={template,mount};
})();
