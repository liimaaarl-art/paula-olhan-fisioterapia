import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {supportHandler} from '../lib/support-route.js';
import {notifySupportTicket} from '../lib/support-mail.js';

const id='2bbc0130-2420-47c6-ba70-2e8edf0acadd';
const png=Buffer.from('89504e470d0a1a0a000000','hex');
const audio=Buffer.from('OggS fake support audio');
const parts=[{type:'image/png',data:png.toString('base64')},{type:'audio/opus',data:audio.toString('base64')}];
const payload={id,category:'agenda',description:'Relato fictício para teste',attachments:parts};
const paula={id:'admin-user',role:'admin'},ana={id:'staff-user',role:'collaborator'},rodrigo={id:'support-user',role:'support'};
function setup({accept=true,putError=false,insertError=null}={}){
 const tickets=new Map(),objects=new Map(),notices=[];
 const sql=async (strings,...p)=>{
  const q=strings.join('?');
  const [first,second]=p;
  const list=()=>[...tickets.values()].filter(r=>first||r.requester_id===second);
  if(q.includes('SELECT count'))return [{count:0}];
  if(q.includes('SELECT id,notified')){const row=tickets.get(first);return row?.requester_id===second?[{id:row.id,notified:row.notified}]:[];}
  if(q.includes('SELECT attachments')){const t=tickets.get(first);return t&&(second||t.requester_id===p[2])?[t]:[];}
  if(q.includes('SELECT id,requester_role'))return list();
  if(q.includes('INSERT INTO')){if(insertError)throw Object.assign(Error('Database write failed'),{code:insertError});if(tickets.has(first))return [];tickets.set(first,{id:first,requester_id:second,requester_role:p[2],category:p[3],description:p[4],attachments:JSON.parse(p[5]),notified:false,created_at:new Date()});return [{id:first}];}
  if(q.includes('SET notified')){tickets.get(first).notified=true;return [];}
  throw Error('Unexpected query');
 };
 const storage=()=>({
  put:async(k,f)=>{if(putError&&f.type.startsWith('audio'))throw Error('Storage offline');objects.set(k,f.bytes);},
  get:k=>{assert.ok(objects.has(k));return objects.get(k);},
  remove:k=>objects.delete(k),close(){}
 });
 async function call(user,method='GET',body,query,base='https://olhan.test'){
  const h=supportHandler({session:async()=>user?{user}:null,sqlFactory:()=>sql,storage,notify:async(...args)=>{notices.push(args);if(!accept)throw Error('SMTP offline');return true;}});
  const res={headers:{},status(s){this.code=s;return this},setHeader(k,v){this.headers[k]=v;return this},end(value){this.data=typeof value==='string'?JSON.parse(value):value;}};
  await h({method,body,query,headers:{host:'olhan.test',origin:base,'content-type':'application/json'}},res);
  return res;
 }
 return {call,tickets,objects,notices};
}

test('Paula e Ana podem abrir chamados; cada uma vê apenas os seus e suporte vê a caixa',async()=>{
 const {call,objects,notices}=setup();
 assert.equal((await call(null)).code,401);
 assert.equal((await call({id:'patient',role:'member'})).code,401);
 assert.equal((await call(ana,'POST',payload,undefined,'https://outside.test')).code,403);
 assert.equal((await call(rodrigo,'POST',payload)).code,403);
 const created=await call(ana,'POST',payload);assert.equal(created.code,201);assert.equal(created.data.notified,true);
 assert.equal((await call(paula,'POST',{...payload,id:'92935df5-3c03-49fe-8d88-44bcbfca2122',attachments:[]})).code,201);
 assert.equal((await call(paula)).data.tickets.length,1);
 assert.equal((await call(ana)).data.tickets.length,1);
 const inbox=await call(rodrigo);assert.equal(inbox.data.tickets.length,2);assert.equal(inbox.data.canCreate,false);
 assert.doesNotMatch(JSON.stringify(inbox.data),/support\/|requester_id/);
 assert.equal(objects.size,2);assert.deepEqual(notices[0],[id]);
 const query={ticket:id,attachment:'1'};
 assert.equal((await call(paula,'GET',undefined,query)).code,404);
 const downloaded=await call(rodrigo,'GET',undefined,query);
 assert.deepEqual(downloaded.data,audio);
 assert.match(downloaded.headers['Content-Disposition'],/^attachment;.*\.opus/);
 assert.match(downloaded.headers['Cache-Control'],/no-store/);
 assert.equal((await call(ana,'POST',payload)).code,200);
 assert.equal(objects.size,2);assert.equal(notices.length,2);
});
test('rejeita imagem falsa e remove apenas anexos do envio que falhou',async()=>{
 let s=setup();
 assert.equal((await s.call(ana,'POST',{...payload,attachments:[{type:'image/png',data:Buffer.from('<svg/>').toString('base64')}]})).code,400);
 assert.equal(s.objects.size,0);assert.equal(s.tickets.size,0);
 s=setup({putError:true});
 assert.equal((await s.call(ana,'POST',payload)).code,503);
 assert.equal(s.tickets.size,0);assert.equal(s.objects.size,0);assert.equal(s.notices.length,0);
});
test('chamado não some se o provedor de e-mail falhar e não duplica no reenvio',async()=>{
 const s=setup({accept:false});
 const r=await s.call(ana,'POST',payload);assert.equal(r.code,201);assert.equal(r.data.notified,false);
 assert.equal((await s.call(rodrigo)).data.tickets.length,1);
 assert.equal((await s.call(ana,'POST',payload)).code,200);
 assert.equal(s.notices.length,1);
});
test('aviso SMTP usa destinatário configurado e inclui só protocolo e link',async()=>{
 const env={OLHAN_SUPPORT_EMAIL:'suporte@example.test',SMTP_HOST:'smtp.example.test',SMTP_USER:'smtp',SMTP_PASS:'fake',SMTP_FROM:'olhan@example.test'};
 let input;
 const ok=await notifySupportTicket(id,{env,transportFactory:()=>({close(){},async sendMail(mail){input=mail;return {accepted:[mail.to]};}})});
 assert.equal(ok,true);assert.equal(input.to,env.OLHAN_SUPPORT_EMAIL);assert.match(input.text,new RegExp(id));
 assert.equal(input.attachments,undefined);assert.doesNotMatch(input.text,/Relato|print|audio/);
});
test('interface não renderiza texto como HTML; mantém relato quando o envio falha',async()=>{
 const js=readFileSync(new URL('../support-ui.js',import.meta.url),'utf8');
 const sent=[];
 const dom=new JSDOM('<main></main>',{url:'https://olhan.test/',runScripts:'outside-only'});
 const w=dom.window;try{
  w.fetch=async(_,opts)=>opts.method==='POST'?(sent.push(JSON.parse(opts.body)),{ok:false,json:async()=>({error:'Falha fictícia'})}):{ok:true,json:async()=>({canCreate:true,tickets:[{id,role:'collaborator',category:'agenda',description:'<img onerror=alert(1)>',attachments:[{type:'audio/ogg'}],createdAt:'2026-12-16T01:00:00Z'}]})};
  w.eval(js);w.document.querySelector('main').innerHTML=w.OlhanSupport.template;w.OlhanSupport.mount(w.document.querySelector('[data-support-panel]'));
  const el=w.document.querySelector('form');
  await new Promise(r=>setTimeout(r,10));
  assert.equal(el.hidden,false);assert.equal(w.document.querySelector('article img'),null);
  assert.match(w.document.querySelector('article a').textContent,/áudio original/);
  const blob=new w.File([audio],'ficticio.opus',{type:'audio/ogg'});
  Object.defineProperty(el.elements.audio,'files',{value:[blob]});
  el.elements.category.value='agenda';el.elements.description.value='Descrição de teste';
  el.requestSubmit();
  for(let i=0;i<30&&!sent.length;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(sent.length,1);assert.equal(sent[0].attachments[0].data,audio.toString('base64'));
  assert.equal(el.elements.description.value,'Descrição de teste');
 }finally{w.close();}
});
test('gravação direta preserva áudio original e libera microfone ao parar',async()=>{
 const js=readFileSync(new URL('../support-ui.js',import.meta.url),'utf8');
 const dom=new JSDOM('<main></main>',{url:'https://olhan.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;try{
  let micStopped=false,uploaded;
  Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>micStopped=true}]})}});
  w.URL.createObjectURL=()=> 'blob:mock';
  w.URL.revokeObjectURL=()=>{};
  w.MediaRecorder=class{
   static isTypeSupported(t){return t==='audio/ogg;codecs=opus';}
   mimeType='audio/ogg;codecs=opus';state='inactive';
   start(){this.state='recording';}
   stop(){this.state='inactive';this.ondataavailable({data:new w.Blob([audio],{type:'audio/ogg'})});this.onstop();}
  };
  w.fetch=async(_,opts)=>{
   if(opts.method==='POST'){uploaded=JSON.parse(opts.body);return {ok:true,json:async()=>({id,notified:true})};}
   return {ok:true,json:async()=>({canCreate:true,tickets:[]})};
  };
  w.eval(js);w.document.querySelector('main').innerHTML=w.OlhanSupport.template;w.OlhanSupport.mount(w.document.querySelector('[data-support-panel]'));
  const find=s=>w.document.querySelector(s);
  await new Promise(r=>setTimeout(r,10));
  find('[data-record]').click();await new Promise(r=>setTimeout(r,10));
  assert.equal(find('[data-stop]').hidden,false);
  find('[data-stop]').click();
  assert.ok(micStopped);assert.equal(find('[data-preview]').hidden,false);
  const form=find('form');form.elements.category.value='outro';form.elements.description.value='Relato de teste';form.requestSubmit();
  for(let i=0;i<30&&!uploaded;i++)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(uploaded.attachments,[{type:'audio/ogg',data:audio.toString('base64')}]);
 }finally{w.close();}
});

test('relato curto Teste com print é aceito e descrição vazia é rejeitada',async()=>{
 const s=setup();
 assert.equal((await s.call(paula,'POST',{...payload,description:'  ',attachments:[]})).code,400);
 assert.equal((await s.call(paula,'POST',{...payload,description:'Teste',attachments:[parts[0]]})).code,201);
});
test('formulário apresenta erro próximo do botão e aceita Teste com print',async()=>{
 const js=readFileSync(new URL('../support-ui.js',import.meta.url),'utf8');
 const dom=new JSDOM('<main></main>',{url:'https://olhan.test/',runScripts:'outside-only'});
 const w=dom.window;try{
  let uploaded;w.fetch=async(_,opts)=>opts.method==='POST'?(uploaded=JSON.parse(opts.body),{ok:true,json:async()=>({id,notified:true})}):{ok:true,json:async()=>({canCreate:true,tickets:[]})};
  w.eval(js);w.document.querySelector('main').innerHTML=w.OlhanSupport.template;w.OlhanSupport.mount(w.document.querySelector('[data-support-panel]'));
  const form=w.document.querySelector('form'),status=form.querySelector('[data-support-submit-status]');
  await new Promise(r=>setTimeout(r,10));
  form.elements.category.value='arquivos';form.elements.description.value=' ';form.requestSubmit();
  assert.match(status.textContent,/3 a 2000/);assert.equal(uploaded,undefined);
  form.elements.description.value='Teste';Object.defineProperty(form.elements.prints,'files',{value:[new w.File([png],'teste.png',{type:'image/png'})]});form.requestSubmit();
  for(let i=0;i<30&&!uploaded;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(uploaded.description,'Teste');assert.deepEqual(uploaded.attachments,[parts[0]]);
 }finally{w.close();}
});

test('rejeição definitiva do banco limpa anexos e não envia aviso',async()=>{
 const s=setup({insertError:'23514'});
 const r=await s.call(paula,'POST',{...payload,description:'Teste'});
 assert.equal(r.code,503);assert.equal(r.data.code,'SUPPORT_DB_REJECTED');
 assert.equal(s.tickets.size,0);assert.equal(s.objects.size,0);assert.equal(s.notices.length,0);
});
test('falha de rede ambígua não remove possíveis anexos de chamado já registrado',async()=>{
 const s=setup({insertError:'08006'});
 const r=await s.call(paula,'POST',payload);
 assert.equal(r.code,503);assert.equal(r.data.code,'SUPPORT_DB_UNCERTAIN');
 assert.equal(s.objects.size,2);assert.equal(s.notices.length,0);
});
test('migração posterior alinha regra do banco à descrição curta',()=>{
 const migration=readFileSync(new URL('../migrations/20261217-support-description.sql',import.meta.url),'utf8');
 assert.match(migration,/DROP CONSTRAINT olhan_support_tickets_description_check/);
 assert.match(migration,/char_length\(btrim\(description\)\) >= 3/);
 assert.match(migration,/char_length\(description\) <= 2000/);
});
