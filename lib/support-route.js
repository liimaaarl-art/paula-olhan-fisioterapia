import { randomUUID } from 'node:crypto';
import { db, json } from './db.js';
import { incomingHeaders } from './auth-guard.js';
import { collaboratorOrAdminSession } from './collaborator-auth.js';
import { sameOrigin } from './ai-session.js';
import { decodeAttachments, supportStorage } from './support-files.js';
import { notifySupportTicket } from './support-mail.js';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const categories=new Set(['acesso','agenda','evolucao','arquivos','outro']);
const safeAttachment=({type,extension})=>({type,extension});
// Only log a bounded machine error code and stage, never report text or attachments.
const reportFailure=(stage,e)=>console.error('olhan_support_failure',{stage,code:typeof e?.code==='string'&&/^[A-Z0-9_]{1,30}$/.test(e.code)?e.code:'UNKNOWN'});
async function cleanupAttachments(storage,entries){
 if(!entries.length)return;
 let s;
 try{s=storage();const results=await Promise.allSettled(entries.map(a=>s.remove(a.key)));if(results.some(r=>r.status==='rejected'))reportFailure('attachment_cleanup');}
 catch(e){reportFailure('attachment_cleanup',e);}
 finally{s?.close();}
}
const summary=r=>({id:r.id,role:r.requester_role,category:r.category,description:r.description,
  attachments:r.attachments.map(safeAttachment),notified:r.notified,createdAt:r.created_at});

export function supportHandler({session=collaboratorOrAdminSession,sqlFactory=db,storage=supportStorage,notify=notifySupportTicket}={}) {
 return async (req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','POST'].includes(req.method))return json(res,405,{error:'Método não permitido.'});
  let stage='session';
  try {
   const auth=await session(incomingHeaders(req)),user=auth?.user;
   if(!user?.id||!['admin','collaborator','support'].includes(user.role))return json(res,401,{error:'Entre na sua conta da equipe para continuar.'});
   const isSupport=user.role==='support',sql=sqlFactory();stage='query';
   if(req.method==='GET'){
    if(req.query?.ticket!=null||req.query?.attachment!=null){
     const {ticket,attachment}=req.query;
     if(typeof ticket!=='string'||!uuid.test(ticket)||typeof attachment!=='string'||!/^\d$/.test(attachment))return json(res,400,{error:'Anexo inválido.'});
     const rows=await sql`SELECT attachments FROM public.olhan_support_tickets WHERE id=${ticket}::uuid AND (${isSupport} OR requester_id=${user.id})`;
     const a=rows[0]?.attachments[Number(attachment)];
     if(!a||typeof a.key!=='string'||!a.key.startsWith('support/'+ticket+'/')||!/^[a-z0-9]{3,4}$/.test(a.extension))return json(res,404,{error:'Anexo não encontrado.'});
     const store=storage();
     try{
      const bytes=await store.get(a.key);
      res.status(200).setHeader('Content-Type','application/octet-stream');
      res.setHeader('Content-Disposition','attachment; filename="anexo-'+(Number(attachment)+1)+'.'+a.extension+'"');
      res.setHeader('Content-Length',String(bytes.length));return res.end(bytes);
     }finally{store.close();}
    }
    const rows=await sql`SELECT id,requester_role,category,description,attachments,notified,created_at
      FROM public.olhan_support_tickets WHERE (${isSupport} OR requester_id=${user.id}) ORDER BY created_at DESC LIMIT 50`;
    return json(res,200,{tickets:rows.map(summary),canCreate:!isSupport});
   }
   if(isSupport)return json(res,403,{error:'Use uma conta da equipe para abrir um chamado.'});
   if(!sameOrigin(req)||!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type']||''))return json(res,403,{error:'Origem não autorizada.'});
   const {id,category,description,attachments=[]}=req.body||{};
   if(typeof id!=='string'||!uuid.test(id)||!categories.has(category)||typeof description!=='string'||description.trim().length<3||description.length>2000)return json(res,400,{error:'Selecione um assunto e descreva o problema em 3 a 2000 caracteres.'});
   const existing=await sql`SELECT id,notified FROM public.olhan_support_tickets WHERE id=${id}::uuid AND requester_id=${user.id}`;
   if(existing.length)return json(res,200,existing[0]);
   const quota=await sql`SELECT count(*)::int AS count FROM public.olhan_support_tickets WHERE requester_id=${user.id} AND created_at > now()-interval '1 hour'`;
   if(quota[0]?.count>=12)return json(res,429,{error:'Limite de chamados atingido. Tente novamente mais tarde.'});
   let files;
   try{files=decodeAttachments(attachments);}catch(e){return json(res,400,{error:e.message});}
   let store,entries=[];
   try{
    if(files.length)store=storage();
    for(const f of files){
     const key='support/'+id+'/'+randomUUID();
     entries.push({key,type:f.type,extension:f.extension});
     await store.put(key,f);
    }
   }catch(e){
    reportFailure('attachment_upload',e);
    await cleanupAttachments(storage,entries);
    return json(res,503,{error:'Não consegui guardar os anexos. Nenhum chamado foi enviado. Tente novamente.'});
   }finally{store?.close();}
   let rows;
   stage='insert';
   try {rows=await sql`INSERT INTO public.olhan_support_tickets(id,requester_id,requester_role,category,description,attachments)
     VALUES(${id}::uuid,${user.id},${user.role},${category},${description.trim()},${JSON.stringify(entries)}::jsonb)
     ON CONFLICT(id) DO NOTHING RETURNING id`;}
   catch(e){
    reportFailure(stage,e);
    // PostgreSQL class 23 explicitly rejects the insert. For uncertain network
    // failures retain objects: the insert may have committed before disconnect.
    if(typeof e?.code==='string'&&/^23[0-9A-Z]{3}$/.test(e.code)){
     await cleanupAttachments(storage,entries);
     return json(res,503,{error:'O banco rejeitou o chamado. Seu relato permanece na tela. Tente novamente.',code:'SUPPORT_DB_REJECTED'});
    }
    try{const saved=await sql`SELECT id,notified FROM public.olhan_support_tickets WHERE id=${id}::uuid AND requester_id=${user.id}`;if(saved.length){return json(res,200,saved[0]);}}catch{}
    return json(res,503,{error:'Não foi possível confirmar o registro. Reenvie o mesmo chamado para verificar sem duplicar.',code:'SUPPORT_DB_UNCERTAIN'});
   }
   if(!rows.length){
    await cleanupAttachments(storage,entries);
    const saved=await sql`SELECT id,notified FROM public.olhan_support_tickets WHERE id=${id}::uuid AND requester_id=${user.id}`;
    return saved.length?json(res,200,saved[0]):json(res,409,{error:'Não foi possível identificar esse chamado. Abra a aba novamente.'});
   }
   let notified=false;
   try {
    notified=await notify(id);
    if(notified)await sql`UPDATE public.olhan_support_tickets SET notified=TRUE WHERE id=${id}::uuid`;
   } catch(e) { reportFailure('notification',e); /* Ticket remains available even if SMTP is temporarily unavailable. */ }
   return json(res,201,{id,notified});
  }catch(e){reportFailure(stage,e);return json(res,503,{error:'Suporte temporariamente indisponível. Confira seus chamados antes de reenviar.',code:'SUPPORT_UNAVAILABLE'});}
 };
}
export default supportHandler();
