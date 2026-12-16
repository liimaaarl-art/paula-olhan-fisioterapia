import nodemailer from 'nodemailer';
import { smtpConfig } from './auth-mail.js';

export async function notifySupportTicket(id,{env=process.env,transportFactory=nodemailer.createTransport}={}) {
 // Server configuration chooses the only recipient. Never forward form text,
 // filenames, patient data, or attachments to email.
 const to=env.OLHAN_SUPPORT_EMAIL;
 if(!to||!/^[^\s,@]+@[^\s,@]+\.[^\s,@]+$/.test(to))return false;
 const transport=transportFactory(smtpConfig(env));
 try {
  const result=await transport.sendMail({
   from:env.SMTP_FROM,to,subject:'Olhan | Novo chamado de suporte',
   text:'Chegou um novo chamado no sistema Olhan.\n\nProtocolo: '+id+'\n\nEntre com seu acesso de suporte em https://paulaolhanfisioterapeuta.vercel.app/ e abra a aba Suporte para ver os detalhes.'
  });
  return Boolean(result.accepted?.length&&!result.rejected?.length);
 } finally {transport.close();}
}
