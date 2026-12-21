import { syncPatientAccounts } from '../lib/patient-store.js';
import { deletionHandler } from '../lib/deletion-route.js';
import { protect } from '../lib/auth-guard.js';
import { db, json } from '../lib/db.js';
import { workspace, validateState, emptyWorkspace } from '../lib/workspace.js';
import { sameOrigin } from '../lib/ai-session.js';
export function workspaceHandler(sqlFactory=db) { return async (req,res)=>{
 if(!req.olhanUser)return json(res,401,{error:'Entre na sua conta.'});
 if(req.method==='GET'){try{return json(res,200,await workspace(sqlFactory()));}catch{return json(res,503,{error:'Não foi possível carregar os dados do servidor.'});}}
 if(!['PUT','POST'].includes(req.method))return json(res,405,{error:'Método não permitido.'});
 if(!sameOrigin(req))return json(res,403,{error:'Origem não autorizada.'});
 if(!String(req.headers?.['content-type']||'').startsWith('application/json'))return json(res,415,{error:'Envie JSON.'});
 if(req.method==='POST'&&req.body?.action==='manage-exclusions')return deletionHandler({sqlFactory})(req,res);
 if(req.method==='POST'){
  if(req.body?.action!=='initialize')return json(res,400,{error:'Operação inválida.'});
  if(!['admin','support'].includes(req.olhanUser.role))return json(res,403,{error:'Acesso não autorizado.'});
  try{
   const sql=sqlFactory();
   // Empty initialization only. Existing data is never replaced, including a
   // simultaneous initial import from the administrator's browser.
   await sql`WITH created AS (
    INSERT INTO public.olhan_workspace(id,revision,data,updated_by)
    VALUES('olhan',1,${JSON.stringify(emptyWorkspace())}::jsonb,${req.olhanUser.id})
    ON CONFLICT(id) DO NOTHING RETURNING revision,data,updated_by
   ) INSERT INTO public.olhan_workspace_history(revision,data,updated_by)
     SELECT revision,data,updated_by FROM created`;
   return json(res,200,await workspace(sql));
  }catch{return json(res,503,{error:'Não foi possível abrir a base do servidor. Tente novamente.'});}
 }
 let data,revision;try{data=validateState(req.body?.data);revision=req.body?.revision;if(!Number.isSafeInteger(revision)||revision<0)throw Error('Versão inválida.');}catch(e){return json(res,400,{error:e.message});}
 if(revision===0 && req.olhanUser.role!=='admin')return json(res,403,{error:'A Paula precisa iniciar a migração dos dados.'});
 try {
  const sql=sqlFactory();
  if(req.olhanUser.role==='support'){
   const current=await workspace(sql);
   if(current.revision!==revision)return json(res,409,{error:'Outra sessão alterou os dados. Atualize e tente novamente.',code:'REVISION_CONFLICT'});
   const retained=new Set(data.invoices.map(i=>i.id));
   if(current.data?.invoices.some(i=>!retained.has(i.id))||!globalThis.OlhanDeletionCore.samePlan(current.data?.cancelledInvoices||[],data.cancelledInvoices||[]))return json(res,403,{error:'Somente a Paula pode cancelar um fechamento.'});
   const active=new Set(data.records.filter(r=>r.type==='Evolução'&&!r.draft).map(r=>r.id));
   const trash=d=>(d?.recycleBin||[]).filter(i=>i.kind==='evolution');
   if(current.data?.records.some(r=>r.type==='Evolução'&&!r.draft&&!active.has(r.id))||
      !globalThis.OlhanDeletionCore.samePlan(trash(current.data),trash(data))){
    return json(res,403,{error:'Somente a Paula pode excluir ou restaurar uma evolução.'});
   }
  }
  // One atomic compare-and-swap. Stale tabs never overwrite newer data.
  const result=await sql`WITH changed AS (
   INSERT INTO public.olhan_workspace(id,revision,data,updated_by)
   SELECT 'olhan',1,${JSON.stringify(data)}::jsonb,${req.olhanUser.id} WHERE ${revision}=0
   ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,revision=olhan_workspace.revision+1,updated_by=EXCLUDED.updated_by,updated_at=now()
   WHERE olhan_workspace.revision=${revision}
   RETURNING revision,data,updated_by
  ), updated AS (
   UPDATE public.olhan_workspace SET data=${JSON.stringify(data)}::jsonb,revision=revision+1,updated_by=${req.olhanUser.id},updated_at=now()
   WHERE id='olhan' AND revision=${revision} AND ${revision}>0
   RETURNING revision,data,updated_by
  ), all_changes AS (SELECT * FROM changed UNION ALL SELECT * FROM updated), archived AS (
   INSERT INTO public.olhan_workspace_history(revision,data,updated_by) SELECT revision,data,updated_by FROM all_changes RETURNING revision
  ) SELECT revision FROM archived`;
  if(!result.length)return json(res,409,{error:'Outra sessão alterou os dados. Exporte suas alterações pendentes antes de recarregar.',code:'REVISION_CONFLICT'});
  let portalPending=false;try{await syncPatientAccounts(sql,data,process.env.BETTER_AUTH_SECRET);}catch{portalPending=true;}
  return json(res,200,{revision:result[0].revision,portalPending});
 }catch{return json(res,503,{error:'O servidor não confirmou o salvamento. Suas alterações continuam nesta tela.'});}
};}
export default protect(workspaceHandler());

