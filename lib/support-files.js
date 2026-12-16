import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { r2Config, r2Client } from './r2.js';

export const maxBytes = 3 * 1024 * 1024;
const formats = {
 'image/png':['png', b=>b.length>8&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))],
 'image/jpeg':['jpg', b=>b.length>3&&b.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))],
 'image/webp':['webp', b=>b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'],
 'audio/ogg':['ogg', b=>b.toString('ascii',0,4)==='OggS'],
 'audio/opus':['opus', b=>b.toString('ascii',0,4)==='OggS'],
 'audio/mp4':['m4a', b=>b.toString('ascii',4,8)==='ftyp'],
 'audio/x-m4a':['m4a', b=>b.toString('ascii',4,8)==='ftyp'],
 'audio/mpeg':['mp3', b=>b.length>3&&(b.toString('ascii',0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224))],
 'audio/wav':['wav', b=>b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE'],
 'audio/webm':['webm', b=>b.length>4&&b.subarray(0,4).equals(Buffer.from('1a45dfa3','hex'))]
};
export function decodeAttachments(values) {
 if(!Array.isArray(values)||values.length>3)throw Error('Envie até 2 prints e 1 áudio.');
 let total=0,images=0,audios=0;
 return values.map(v=>{
  const type=typeof v?.type==='string'?v.type.toLowerCase().split(';')[0]:null;
  const fmt=Object.hasOwn(formats,type)?formats[type]:null;
  if(!fmt||typeof v.data!=='string'||v.data.length>Math.ceil(maxBytes/3)*4)throw Error('Formato ou tamanho de anexo inválido.');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(v.data)||v.data.length%4)throw Error('Arquivo inválido.');
  const bytes=Buffer.from(v.data,'base64');
  if(bytes.toString('base64')!==v.data||!fmt[1](bytes))throw Error('O conteúdo do arquivo não corresponde ao formato informado.');
  total+=bytes.length;if(total>maxBytes)throw Error('O limite total de anexos é 3 MB por chamado.');
  if(type.startsWith('image/')?++images>2:++audios>1)throw Error('Envie até 2 prints e 1 áudio.');
  return {type,extension:fmt[0],bytes};
 });
}
export function supportStorage(){
 const cfg=r2Config();if(!cfg)throw Error('SUPPORT_FILES_UNAVAILABLE');
 const client=r2Client(cfg);
 const send=c=>client.send(c,{abortSignal:AbortSignal.timeout(8000)});
 return {
  put:(Key,a)=>send(new PutObjectCommand({Bucket:cfg.bucket,Key,Body:a.bytes,ContentType:'application/octet-stream'})),
  remove:Key=>send(new DeleteObjectCommand({Bucket:cfg.bucket,Key})),
  async get(Key){const o=await send(new GetObjectCommand({Bucket:cfg.bucket,Key}));if(o.ContentLength==null||o.ContentLength>maxBytes)throw Error('ATTACHMENT_SIZE');const data=Buffer.from(await o.Body.transformToByteArray());if(data.length!==o.ContentLength)throw Error('ATTACHMENT_SIZE');return data;},
  close:()=>client.destroy()
 };
}
