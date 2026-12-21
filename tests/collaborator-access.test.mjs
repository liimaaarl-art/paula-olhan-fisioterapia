import {test} from 'node:test';import assert from 'node:assert/strict';import {projectCollaboratorWorkspace,applyCollaboratorAction} from '../lib/collaborator-access.mjs';
const base=()=>({revision:4,data:{team:[{id:'ana',name:'Ana',email:'tanaka.ana91@gmail.com',role:'Fisioterapeuta colaboradora',repasse:70},{id:'paula',name:'Paula',email:'p@example.com',role:'Admin'}],patients:[{id:'p1',name:'Paciente 1',pro:'ana',price:200,due:10,birth:'1950-01-01'},{id:'p2',name:'Paciente 2',pro:'paula'}],appointments:[{id:'a1',patient:'p1',pro:'ana',date:'2026-11-10',time:'09:00',price:200},{id:'a2',patient:'p2',pro:'paula'}],records:[{id:'r1',patient:'p1',pro:'ana',type:'Evolução',general:'Registro clínico'}],files:[{id:'f1',patient:'p1'},{id:'f2',patient:'p2'}],invoices:[{id:'i1'}],contracts:[{id:'c1',contractType:'team',professionalId:'ana',body:'Contrato'},{id:'c2',contractType:'patient',patient:'p1'}],care:{exercises:[{id:'e1',title:'Exercício'}],assignments:[{id:'x1',patient:'p1'},{id:'x2',patient:'p2'}],goals:[],plans:{p1:{goal:'mobilidade'},p2:{secret:'x'}}}}});
test('projection isola pacientes e remove preço, financeiro e contratos de paciente',()=>{const p=projectCollaboratorWorkspace(base(),'tanaka.ana91@gmail.com');assert.deepEqual(p.data.patients.map(x=>x.id),['p1']);assert.equal('price'in p.data.patients[0],false);assert.equal('repasse'in p.data.team[0],false);assert.deepEqual(p.data.appointments.map(x=>x.id),['a1']);assert.equal('price'in p.data.appointments[0],false);assert.deepEqual(p.data.files.map(x=>x.id),['f1']);assert.deepEqual(p.data.contracts.map(x=>x.id),['c1']);assert.equal('invoices'in p.data,false);assert.equal(p.data.care.plans.p2,undefined);assert.deepEqual(p.data.care.assignments.map(x=>x.id),['x1'])});
test('vínculo ausente ou duplicado fecha o acesso',()=>{assert.throws(()=>projectCollaboratorWorkspace(base(),'x@example.com'));let s=base();s.data.team.push({...s.data.team[0],id:'ana2'});assert.throws(()=>projectCollaboratorWorkspace(s,'tanaka.ana91@gmail.com'))});
test('criação de evolução exige paciente atribuído e atendimento da própria profissional',()=>{let s=base();const mk=()=> 'new1';assert.throws(()=>applyCollaboratorAction(s,'tanaka.ana91@gmail.com','record.create',{patient:'p2',type:'Evolução',date:'2026-11-06',general:'x'},mk));assert.throws(()=>applyCollaboratorAction(s,'tanaka.ana91@gmail.com','record.create',{patient:'p1',type:'Evolução',date:'2026-11-06',general:'x',appointment:'a2'},mk));let out=applyCollaboratorAction(s,'tanaka.ana91@gmail.com','record.create',{patient:'p1',type:'Evolução',date:'2026-11-06',general:'Relato'},mk);assert.equal(out.records.at(-1).pro,'ana');assert.equal(s.data.records.length,1)});
test('agendamento nunca aceita valor nem profissional do cliente',()=>{const out=applyCollaboratorAction(base(),'tanaka.ana91@gmail.com','appointment.create',{patient:'p1',pro:'paula',price:0,date:'2026-11-11',time:'10:00'},()=> 'a3');assert.equal(out.appointments.at(-1).pro,'ana');assert.equal(out.appointments.at(-1).price,200);assert.equal('price' in projectCollaboratorWorkspace({data:out,revision:5},'tanaka.ana91@gmail.com').data.appointments.at(-1),false);assert.throws(()=>applyCollaboratorAction(base(),'tanaka.ana91@gmail.com','appointment.create',{patient:'p2',date:'2026-11-11',time:'10:00'},()=> 'a3'))});
test('somente funções clínicas autorizadas alteram o estado',()=>{assert.throws(()=>applyCollaboratorAction(base(),'tanaka.ana91@gmail.com','invoice.create',{patient:'p1'},()=> 'x'))});

test('não aceita datas impossíveis em novos atendimentos',()=>{assert.throws(()=>applyCollaboratorAction(base(),'tanaka.ana91@gmail.com','appointment.create',{patient:'p1',date:'2026-02-31',time:'09:00'},()=> 'a3'))});
test('reagendamento altera data e horário somente de atendimento autorizado',()=>{const s=base(),e='tanaka.ana91@gmail.com',p={id:'a1',date:'2026-11-12',time:'14:30',status:'Remarcado',notes:'Reagendado'},run=(state,payload)=>applyCollaboratorAction(state,e,'appointment.update',payload,()=> 'x');const out=run(s,p);assert.equal(out.appointments[0].date,p.date);assert.equal(out.appointments[0].time,p.time);assert.equal(s.data.appointments[0].time,'09:00');assert.throws(()=>run(s,{...p,id:'a2'}));assert.throws(()=>run(s,{...p,date:'2026-02-31'}));assert.throws(()=>run(s,{...p,time:'25:00'}));s.data.records.push({id:'r2',appointment:'a1'});assert.throws(()=>run(s,p));assert.throws(()=>applyCollaboratorAction(base(),e,'patient.create',{name:'X'},()=> 'x'))});
test('pode reagendar atendimento de paciente atribuído mesmo que cadastrado por outra profissional',()=>{const s=base();s.data.appointments[0].pro='paula';const out=applyCollaboratorAction(s,'tanaka.ana91@gmail.com','appointment.update',{id:'a1',date:'2026-11-12',time:'10:30',status:'Remarcado'},()=> 'x');assert.equal(out.appointments[0].time,'10:30');assert.equal(out.appointments[0].pro,'paula')});
test('registro da agenda usa a data real, mantém autoria e conclui apenas o atendimento vinculado',()=>{
 const s=base(),email='tanaka.ana91@gmail.com';s.data.appointments[0].status='Agendado';
 const body={patient:'p1',appointment:'a1',date:'2026-11-06',type:'Evolução',general:'Relato',fc:'78',pain:'0',paFinal:'120/80',pro:'paula'};
 const next=applyCollaboratorAction(s,email,'record.create',body,()=> 'clinical-new'),r=next.records.at(-1);
 assert.equal(r.date,'2026-11-10');assert.equal(r.pro,'ana');assert.equal(r.pain,'0');assert.equal(r.paFinal,'120/80');
 assert.equal(next.appointments[0].status,'Realizado');assert.equal(s.data.appointments[0].status,'Agendado');
 assert.throws(()=>applyCollaboratorAction({data:next},email,'record.create',body,()=> 'duplicate'),/já tem/);
 assert.throws(()=>applyCollaboratorAction(s,email,'record.create',{...body,fc:'301'},()=> 'invalid'),/Frequência/);
});
test('avaliação completa usa dados estruturados e edição não troca paciente, data ou autoria',()=>{
 const s=base(),email='tanaka.ana91@gmail.com',mk=()=> 'evaluation-full';
 const payload={patient:'p1',date:'2026-11-10',type:'Avaliação',assessment:{complaint:'Queixa',objective:'Objetivo',pain:'0',conditions:['Diabetes'],painPoints:['Frente: Tórax'],privateExtra:'discard'}};
 const draft=applyCollaboratorAction(s,email,'record.create',{...payload,draft:true},mk);
 assert.equal(draft.records.at(-1).draft,true);
 const complete=applyCollaboratorAction({data:draft},email,'record.update',{id:mk(),...payload,patient:'p2',date:'2026-11-13'},mk);
 let saved=complete.records.at(-1);assert.equal(saved.patient,'p1');assert.equal(saved.date,'2026-11-10');assert.equal(saved.draft,false);assert.equal(saved.general,'Queixa');assert.equal(saved.assessment.privateExtra,undefined);assert.deepEqual(saved.assessment.conditions,['Diabetes']);
 const revised=applyCollaboratorAction({data:complete},email,'record.update',{id:mk(),assessment:{...payload.assessment,complaint:'Corrigida'}},mk);
 saved=revised.records.at(-1);assert.equal(saved.general,'Corrigida');assert.equal(saved.versions[0].snapshot.general,'Queixa');
 s.data.records[0].pro='paula';assert.throws(()=>applyCollaboratorAction(s,email,'record.update',{id:'r1',general:'Não autorizado'},mk),/não autorizado/);
});
test('anexo da colaboradora só é registrado para paciente atribuído e pasta válida',()=>{
 const s=base(),e='tanaka.ana91@gmail.com',body={patient:'p1',folder:'Documentos',file:{id:'file-new',data:'/api/files?id=file-new',name:'Relatório.pdf',type:'application/pdf'}};
 const next=applyCollaboratorAction(s,e,'file.register',body,()=> 'x');
 assert.equal(next.files.at(-1).folder,'Documentos');
 assert.throws(()=>applyCollaboratorAction(s,e,'file.register',{...body,patient:'p2'},()=> 'x'));
 assert.throws(()=>applyCollaboratorAction(s,e,'file.register',{...body,folder:'Outra'},()=> 'x'));
});

test('colaboradora move só o próprio horário confirmado para a lixeira, sem tocar na série',()=>{
 const s=base(),email='tanaka.ana91@gmail.com',target=s.data.appointments[0];
 Object.assign(target,{status:'Agendado',seriesId:'serie'});
 s.data.appointments.push({...target,id:'future-visit',date:'2026-12-21'});
 const context={actor:'actor-ana',now:'2026-12-21T20:00:00Z'};
 assert.throws(()=>applyCollaboratorAction(s,email,'appointment.delete',{id:target.id},()=> 'bin',context),/Confirme/);
 const next=applyCollaboratorAction(s,email,'appointment.delete',{id:target.id,confirmed:true,scope:'future'},()=> 'bin',context);
 assert.deepEqual(next.appointments,s.data.appointments.filter(a=>a.id!==target.id));
 assert.deepEqual(next.recycleBin[0].items,[target]);assert.equal(next.recycleBin[0].deletedBy,'actor-ana');
 assert.deepEqual(next.records,s.data.records);assert.deepEqual(next.invoices,s.data.invoices);
 assert.equal(next.care.audit.at(-1).scope,'once');
});

test('exclusão não é oferecida ou aceita para horários de outra profissional, outro paciente ou registros protegidos',()=>{
 const email='tanaka.ana91@gmail.com';
 for(const reason of ['professional','patient','record','invoice','replacement','done']){
   const s=base(),target=s.data.appointments[0];target.status='Agendado';s.data.records=[];
   if(reason==='professional')target.pro='paula';
   if(reason==='patient')target.patient='outside';
   if(reason==='record')s.data.records=[{id:'record-item',patient:target.patient,appointment:target.id,draft:true}];
   if(reason==='invoice')s.data.invoices=[{id:'bill',items:[{id:target.id}]}];
   if(reason==='replacement')target.replacementOf='other-appointment';
   if(reason==='done')target.status='Realizado';
   const visible=projectCollaboratorWorkspace(s,email).data.appointments.find(a=>a.id===target.id);
   assert.equal(visible?.canDelete??false,false,reason);
   assert.throws(()=>applyCollaboratorAction(s,email,'appointment.delete',{id:target.id,confirmed:true},()=> 'bin'),/não autorizado|não pode ser excluído/,reason);
 }
});
