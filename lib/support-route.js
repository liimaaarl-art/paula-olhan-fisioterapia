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
const summary=r=>({id:r.id,role:r.requester_role,category:r.category,description:r.description,
  attachments:r.attachments.map(safeAttachment),notified:r.notified,createdAt:r.created_at});

export function supportHandler({session=collaboratorOrAdminSession,sqlFactory=db,storage=supportStorage,notify=notifySupportTicket}={}) {
 return async (req,res)=>{
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','POST'].includes(req.method))return json(res,405,{error:'Método não permitido.'});
  try {
   const auth=await session(incomingHeaders(req)),user=auth?.user;
   if(!user?.id||!['admin','collaborator','support'].includes(user.role))return json(res,401,{error:'Entre na sua conta da equipe para continuar.'});
   const isSupport=user.role==='support',sql=sqlFactory();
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
   if(typeof id!=='string'||!uuid.test(id)||!categories.has(category)||typeof description!=='string'||description.trim().length<8||description.length>2000)return json(res,400,{error:'Selecione um assunto e descreva o problema em 8 a 2000 caracteres.'});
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
   }catch{
    await Promise.allSettled(entries.map(a=>store.remove(a.key)));
    return json(res,503,{error:'Não consegui guardar os anexos. Nenhum chamado foi enviado. Tente novamente.'});
   }finally{store?.close();}
   const rows=await sql`INSERT INTO public.olhan_support_tickets(id,requester_id,requester_role,category,description,attachments)
     VALUES(${id}::uuid,${user.id},${user.role},${category},${description.trim()},${JSON.stringify(entries)}::jsonb)
     ON CONFLICT(id) DO NOTHING RETURNING id`;
   if(!rows.length){
    if(entries.length){try{const s=storage();try{await Promise.allSettled(entries.map(a=>s.remove(a.key)));}finally{s.close();}}catch{}}
    const saved=await sql`SELECT id,notified FROM public.olhan_support_tickets WHERE id=${id}::uuid AND requester_id=${user.id}`;
    return saved.length?json(res,200,saved[0]):json(res,409,{error:'Não foi possível identificar esse chamado. Abra a aba novamente.'});
   }
   let notified=false;
   try {
    notified=await notify(id);
    if(notified)await sql`UPDATE public.olhan_support_tickets SET notified=TRUE WHERE id=${id}::uuid`;
   } catch { /* Ticket remains available even if SMTP is temporarily unavailable. */ }
   return json(res,201,{id,notified});
  }catch{return json(res,503,{error:'Suporte temporariamente indisponível. Confira seus chamados antes de reenviar.'});}
 };
}
export default supportHandler();
