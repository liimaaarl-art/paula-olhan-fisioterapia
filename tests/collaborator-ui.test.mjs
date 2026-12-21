import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM,VirtualConsole } from 'jsdom';
import { applyCollaboratorAction,projectCollaboratorWorkspace } from '../lib/collaborator-access.mjs';

const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const email='tanaka.ana91@gmail.com';
const visit=(id,patient,date,time,service='Fisioterapia domiciliar')=>({id,patient,pro:'ana',date,time,service,status:'Agendado',duration:60});
const fixture=()=>({revision:4,data:{
  team:[{id:'ana',name:'Ana',email,role:'Fisioterapeuta colaboradora'},{id:'other',name:'Outra'}],
  patients:[{id:'p1',name:'Pessoa atribuída',pro:'ana',treatmentStartDate:'2026-11-10'},{id:'p2',name:'Paciente de outra conta',pro:'other'},{id:'p3',name:'Segundo paciente',pro:'ana'}],
  appointments:[visit('a1','p1','2026-11-24','09:00'),visit('a2','p3','2026-11-24','09:00'),visit('a3','p1','2026-11-25','11:00','Avaliação inicial'),visit('a4','p1','2026-12-01','09:00'),visit('a5','p2','2026-11-24','10:00')],
  records:[],files:[],contracts:[],invoices:[],fileFolders:['Geral','Documentos']
}});
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}assert.fail('Interface não chegou ao estado esperado.')}
async function app(options={}){
 let db=fixture(),count=0;options.prepare?.(db.data);const requests=[],errors=[];
 const console=new VirtualConsole();console.on('jsdomError',e=>errors.push(e));
 const scripts=[];
 const html=read('collaborator.html').replace(/<script defer src="\/([^"]+)"><\/script>/g,(_,f)=>{scripts.push('<script>'+read(f)+'</script>');return ''}).replace('</body>',scripts.join('')+'</body>');
 const dom=new JSDOM(html,{url:'https://olhan.test/',runScripts:'dangerously',virtualConsole:console,beforeParse(w){
  const D=w.Date;w.Date=class extends D{constructor(...a){super(...(a.length?a:['2026-11-25T15:00:00Z']))}static now(){return D.parse('2026-11-25T15:00:00Z')}};
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.fetch=async(url,opts)=>{
   if(opts.method==='GET')return {ok:true,json:async()=>structuredClone(projectCollaboratorWorkspace(db,email))};
   const body=JSON.parse(opts.body);requests.push({url,body});
   if(url==='/api/files')return {ok:true,json:async()=>({id:'test-file-'+(++count),data:'/api/files?id=test-file-'+count,name:body.name,type:body.type})};
   if(url==='/api/ai')return {ok:true,json:async()=>({fields:{general:'Sugestão',pain:'0'},text:'Transcrição'})};
   options.concurrent?.(db,body,requests.length);
   if(body.revision!==db.revision)return {ok:false,json:async()=>({error:'Atualize a tela antes de salvar.',code:'REVISION_CONFLICT'})};
   if(options.reject?.(body))return {ok:false,json:async()=>({error:'Falha simulada no servidor'})};
   try{db={revision:db.revision+1,data:applyCollaboratorAction(db,email,body.action,body.payload,()=> 'new-'+(++count))};return {ok:true,json:async()=>({revision:db.revision})}}
   catch(e){return {ok:false,json:async()=>({error:e.message})};}
  };
 }});
 const w=dom.window,$=s=>w.document.querySelector(s);await until(()=>$('#person').textContent==='Ana');assert.deepEqual(errors,[]);
 return {w,$,requests,db:()=>db};
}
test('visão semanal exibe horários simultâneos e abre evolução vinculada pelo atendimento',async()=>{
 const {w,$,db,requests}=await app();try{
  $('[data-page="agenda"]').click();assert.equal(w.document.querySelectorAll('.week-grid thead th').length,8);
  assert.equal(w.document.querySelectorAll('.week-visit').length,3);assert.match($('.week-grid').textContent,/Segundo paciente/);assert.doesNotMatch($('.week-grid').textContent,/Paciente de outra conta/);
  $('[data-week="7"]').click();assert.equal(w.document.querySelectorAll('.week-visit').length,1);assert.equal($('[data-evolve]'),null);
  $('[data-week="today"]').click();$('[data-evolve="a1"]').click();const form=$('#form-modal form');
  assert.match(form.textContent,/Pessoa atribuída/);form.elements.general.value='Evolução fictícia';form.elements.pain.value='0';form.requestSubmit();
  await until(()=>!$('#form-modal'));
  assert.equal(requests[0].body.payload.appointment,'a1');assert.equal(db().data.records[0].general,'Evolução fictícia');assert.equal(db().data.appointments[0].status,'Realizado');
  assert.equal($('[data-evolve="a1"]'),null);
 }finally{w.close()}
});
test('avaliação inicial abre a ficha completa e não fecha o formulário se o servidor negar',async()=>{
 const {w,$}=await app({reject:()=>true});try{
  $('[data-page="agenda"]').click();$('[data-evolve="a3"]').click();
  const form=$('#form-modal form');assert.ok(form.elements.medicalDiagnosis);assert.ok(form.elements.strength);assert.ok(form.elements.painPoints);
  form.elements.complaint.value='Motivo relatado';form.elements.objective.value='Meta';form.requestSubmit();
  await until(()=>$('.form-message')?.textContent.includes('Falha simulada'));
  assert.equal(form.elements.complaint.value,'Motivo relatado');
 }finally{w.close()}
});
test('aba Anexos envia PDF privado à pasta escolhida no prontuário, sem cadastro de paciente',async()=>{
 const {w,$,requests,db}=await app();try{
  $('[data-page="pacientes"]').click();$('[data-patient="p1"]').click();
  assert.match($('.patient-summary').textContent,/10\/11\/2026/);assert.doesNotMatch($('#main').textContent,/Novo paciente/);
  $('[data-type="files"]').click();const input=$('#upload');$('#upload-folder').value='Documentos';
  const file=new w.File(['%PDF-1.7'],'Relatório.pdf',{type:'application/pdf'});
  Object.defineProperty(input,'files',{value:[file]});input.dispatchEvent(new w.Event('change'));
  await until(()=>$('#main a[download]')?.textContent==='Relatório.pdf');
  assert.equal(requests.find(x=>x.url==='/api/files').body.patient,'p1');assert.equal(db().data.files[0].folder,'Documentos');
 }finally{w.close()}
});

test('início e menu lateral usam apenas aniversariantes atribuídos do mês inteiro',async()=>{
 const {w,$}=await app({prepare:data=>{
  data.patients.forEach((p,i)=>p.birth=['1988-11-29','1991-11-06','1975-11-02'][i]);
  data.patients.push({id:'fora',pro:'ana',name:'Outro mês',birth:'1980-12-01'});
 }});try{
  const names=()=>Array.from(w.document.querySelectorAll('.birthday-row strong'),n=>n.textContent);
  assert.deepEqual(names(),['Segundo paciente','Pessoa atribuída']);
  assert.doesNotMatch($('#main').textContent,/Novo paciente|Fechamento/);
  const drawer=$('#mobile-menu');
  if(!drawer.showModal)drawer.showModal=function(){this.open=true;};
  if(!drawer.close)drawer.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  $('#menu-open').click();assert.equal(drawer.open,true);
  $('#drawer-slot [data-page="aniversarios"]').click();
  assert.equal(drawer.open,false);assert.equal($('#main h1').textContent,'Aniversários');assert.deepEqual(names(),['Segundo paciente','Pessoa atribuída']);
 }finally{w.close()}
});


test('nova evolução concilia uma alteração em outro atendimento sem recarregar o formulário',async()=>{
 const {w,$,db,requests}=await app({concurrent(db,body,n){
  if(n===1){db.data.appointments.find(a=>a.id==='a2').time='13:00';db.revision++;}
 }});try{
  $('[data-page="agenda"]').click();$('[data-evolve="a1"]').click();
  const form=$('#form-modal form');form.elements.general.value='Relato fictício preservado';form.elements.pain.value='0';form.requestSubmit();
  await until(()=>!$('#form-modal'));
  assert.deepEqual(requests.map(x=>x.body.revision),[4,5]);
  assert.equal(db().data.records.length,1);
  assert.equal(db().data.records[0].general,'Relato fictício preservado');
  assert.equal(db().data.appointments.find(a=>a.id==='a2').time,'13:00');
 }finally{w.close()}
});
test('mudança no próprio atendimento ou conflito repetido conserva texto e não grava evolução',async()=>{
 for(const mode of ['target','repeated']){
  const {w,$,db,requests}=await app({concurrent(db,body,n){
   if(mode==='target'&&n===1){db.data.appointments.find(a=>a.id==='a1').time='14:00';db.revision++;}
   if(mode==='repeated')db.revision++;
  }});try{
   $('[data-page="agenda"]').click();$('[data-evolve="a1"]').click();
   const form=$('#form-modal form');form.elements.general.value='Rascunho fictício';form.requestSubmit();
   await until(()=>$('.form-message')?.textContent.includes('Seu texto continua'));
   assert.equal($('#form-modal form'),form);assert.equal(form.elements.general.value,'Rascunho fictício');
   assert.equal(db().data.records.length,0);assert.equal(requests.length,mode==='target'?1:2);
   assert.equal(form.querySelector('button[type="submit"]').disabled,false);
   let prompted=false;w.confirm=()=>{prompted=true;return false;};
   $('[data-form-close]').click();assert.ok(prompted);assert.equal($('#form-modal form'),form);
  }finally{w.close()}
 }
});
test('evolução criada por outra sessão não é duplicada nem sobrescrita',async()=>{
 const {w,$,db,requests}=await app({concurrent(db,body,n){
  if(n===1){
   db.data.records.push({id:'original',patient:'p1',appointment:'a1',type:'Evolução',date:'2026-11-24',pro:'ana',general:'Registro da outra sessão'});
   db.revision++;
  }
 }});try{
  $('[data-page="agenda"]').click();$('[data-evolve="a1"]').click();
  const form=$('#form-modal form');form.elements.general.value='Meu rascunho fictício';form.requestSubmit();
  await until(()=>$('.form-message')?.textContent.includes('Já existe uma evolução'));
  assert.equal(form.elements.general.value,'Meu rascunho fictício');
  assert.equal(db().data.records.length,1);assert.equal(db().data.records[0].general,'Registro da outra sessão');
  assert.equal(requests.length,1);
 }finally{w.close()}
});
test('edição de evolução só repete se o próprio registro não mudou',async()=>{
 for(const changed of [false,true]){
  const {w,$,db,requests}=await app({
   prepare(data){
    data.records.push({id:'r1',patient:'p1',type:'Evolução',date:'2026-11-24',pro:'ana',general:'Texto original'});
    data.records.push({id:'r2',patient:'p1',type:'Evolução',date:'2026-11-25',pro:'ana',general:'Outra evolução fictícia'});
   },
   concurrent(db,body,n){
    if(n===1){
     if(changed) db.data.records[0].general='Edição em outra sessão';
     else db.data.appointments[1].time='13:00';
     db.revision++;
    }
   }
  });try{
   $('[data-page="pacientes"]').click();$('[data-patient="p1"]').click();$('[data-edit-record="r1"]').click();
   const form=$('#form-modal form');form.elements.general.value='Nova edição fictícia';form.requestSubmit();
   if(changed){
    await until(()=>$('.form-message')?.textContent.includes('Seu texto continua'));
    assert.equal(form.elements.general.value,'Nova edição fictícia');
    assert.equal(db().data.records[0].general,'Edição em outra sessão');
   }else{
    await until(()=>!$('#form-modal'));
    assert.equal(db().data.records[0].general,'Nova edição fictícia');
   }
   assert.equal(requests.length,changed?1:2);
  }finally{w.close()}
 }
});

test('busca acompanha o menu móvel da Ana e só filtra opções da área dela', async () => {
 const {w,$,requests}=await app();
 const d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'))};
 try {
  const field=$('#menu-search');
  const search=value=>{field.value=value;field.dispatchEvent(new w.Event('input',{bubbles:true}));};
  const labels=()=>Array.from(d.querySelectorAll('#nav > button:not([hidden])'),b=>b.textContent.trim());
  $('#menu-open').click();
  assert.ok($('#mobile-menu').contains(field));
  search('avaliacoes prontuarios');
  assert.deepEqual(labels(),['Prontuários e avaliações']);
  search('financeiro');
  assert.deepEqual(labels(),[]);
  assert.equal($('#menu-search-empty').textContent,'Nenhuma opção encontrada.');
  search('suporte');
  assert.deepEqual(labels(),['Suporte']);
  $('#nav > button:not([hidden])').click();
  assert.equal($('#main h1').textContent,'Suporte');
  assert.ok($('#desktop-menu').contains(field));
  assert.equal(field.value,'');
  assert.equal(requests.length,0);
 } finally { w.close(); }
});

test('Agenda: confirmação exclui só o horário autorizado e deixa os outros intactos',async()=>{
 const {w,$,db,requests}=await app({prepare:d=>{d.appointments[1].pro='other';}});
 try{
  $('[data-page="agenda"]').click();$('[data-update="a2"]').click();
  assert.equal($('#delete-appointment'),null);
  $('[data-update="a1"]').click();$('#delete-appointment').click();
  const modal=$('#form-modal');assert.match(modal.textContent,/Somente este agendamento/);
  modal.querySelector('button[type="submit"]').click();assert.equal(requests.length,0);
  modal.querySelector('[name="confirmed"]').checked=true;modal.querySelector('button[type="submit"]').click();
  await until(()=>!$('#form-modal'));
  assert.deepEqual(requests[0].body.payload,{id:'a1',confirmed:true});
  assert.equal(requests[0].body.action,'appointment.delete');
  assert.deepEqual(db().data.appointments.map(a=>a.id),['a2','a3','a4','a5']);
  assert.equal(db().data.recycleBin[0].items[0].id,'a1');
 }finally{w.close();}
});

test('Agenda: conflito de versão não repete exclusão sem nova confirmação',async()=>{
 const {w,$,db,requests}=await app({concurrent:(s,_body,n)=>{if(n===1){s.revision++;s.data.appointments[0].time='11:30';}}});
 try{
  $('[data-page="agenda"]').click();$('[data-update="a1"]').click();$('#delete-appointment').click();
  $('#form-modal [name="confirmed"]').checked=true;$('#form-modal button[type="submit"]').click();
  await until(()=>$('#form-modal .form-message')?.textContent.includes('Atualize a tela'));
  assert.equal(requests.length,1);
  assert.equal(db().data.appointments.find(a=>a.id==='a1').time,'11:30');
  assert.equal(db().data.recycleBin,undefined);
 }finally{w.close();}
});
