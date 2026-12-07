import {handle} from './api.mjs';
import {assets} from './dist/assets.mjs';

const webOrigin='https://emp1resin.github.io';
function storage(env) {
  const {BUCKET}=env;
  const DB=env.DB.withSession?.('first-primary')??env.DB;
  const read=async (sql,value)=>{
    const row=await DB.prepare(sql).bind(value).first();
    return row?JSON.parse(row.state):null;
  };
  return {
    allowsOrigin:origin=>origin===webOrigin,
    load:code=>read('SELECT state FROM rooms WHERE code=?',code),
    byCreator:token=>read('SELECT state FROM rooms WHERE creator=?',token),
    insert:async (room,creator)=>{
      const result=await DB.prepare('INSERT OR IGNORE INTO rooms(code,creator,rev,state) VALUES(?,?,?,?)')
        .bind(room.code,creator,room.version,JSON.stringify(room)).run();
      return result.meta.changes===1;
    },
    save:async (room,revision)=>{
      const result=await DB.prepare('UPDATE rooms SET rev=?,state=? WHERE code=? AND rev=?')
        .bind(room.version,JSON.stringify(room),room.code,revision).run();
      return result.meta.changes===1;
    },
    putPhoto:(code,id,bytes)=>BUCKET
      ? BUCKET.put(code+'/'+id+'.jpg',bytes,{httpMetadata:{contentType:'image/jpeg'}})
      : DB.prepare('INSERT INTO photos (code,id,bytes) VALUES (?,?,?) ON CONFLICT(code,id) DO NOTHING')
          .bind(code,id,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)).run(),
    getPhoto:async (code,id)=>{
      if(BUCKET){
        const object=await BUCKET.get(code+'/'+id+'.jpg');
        return object?object.arrayBuffer():null;
      }
      const bytes=await DB.prepare('SELECT bytes FROM photos WHERE code=? AND id=?').bind(code,id).first('bytes');
      return bytes==null?null:new Uint8Array(bytes);
    }
  };
}
const decoded=new Map();
function staticResponse(request) {
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
  const path=new URL(request.url).pathname;
  if(path==='/favicon.ico')return new Response(null,{status:204});
  const key=path==='/'?'/index.html':path;
  const asset=Object.hasOwn(assets,key)?assets[key]:null;
  if(!asset&&path.startsWith('/assets/')){
    // The small dashboard build reads the approved open-case masters by immutable commit.
    // The public fetch handler blocks direct /assets/ requests before reaching this function.
    const source='https://raw.githubusercontent.com/emp1resin/detectiveges2/f359b9323b44530bcb17d757783bd7d7b9092af6/public'+path;
    return fetch(source,{cf:{cacheEverything:true,cacheTtl:86400}}).then(async result=>{
      if(!result.ok)return new Response('Источник временно недоступен',{status:503});
      const bytes=new Uint8Array(await result.arrayBuffer());
      const type={wav:'audio/wav',mp3:'audio/mpeg',jpg:'image/jpeg',webp:'image/webp'}[path.split('.').pop()];
      return respondBytes(request,bytes,type);
    });
  }
  if(!asset)return new Response('Не найдено',{status:404});
  if(!decoded.has(key))decoded.set(key,Uint8Array.from(atob(asset[1]),s=>s.charCodeAt(0)));
  return respondBytes(request,decoded.get(key),asset[0]);
}
function respondBytes(request,bytes,type){
  let status=200;
  const headers=new Headers({'Content-Type':type,'Cache-Control':'no-cache','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'});
  const range=request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
  if(range){
    const first=Number(range[1]),last=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
    if(first>last)return new Response(null,{status:416});
    headers.set('Content-Range','bytes '+first+'-'+last+'/'+bytes.length);
    bytes=bytes.subarray(first,last+1);status=206;
  }
  headers.set('Content-Length',String(bytes.length));
  return new Response(request.method==='HEAD'?null:bytes,{status,headers});
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.pathname.startsWith('/assets/'))return new Response(null,{status:404});
    if(!url.pathname.startsWith('/api/'))return staticResponse(request);
    const origin=request.headers.get('origin');
    const cors=new Headers({'Vary':'Origin, Authorization','Cache-Control':'private, no-store'});
    if(origin) {
      if(origin!==webOrigin&&origin!==url.origin)return new Response('Эта страница не подключена к игре.',{status:403,headers:cors});
      cors.set('Access-Control-Allow-Origin',origin);
    }
    if(request.method==='OPTIONS'){
      cors.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      cors.set('Access-Control-Allow-Headers','Authorization, Content-Type, X-Action-Id, Cache-Control, Pragma');
      cors.set('Access-Control-Max-Age','86400');
      return new Response(null,{status:204,headers:cors});
    }
    if(!env.DB)return Response.json({error:'Хранилище комнаты временно недоступно.'},{status:503,headers:cors});
    const store=storage(env);
    store.inviteOrigin=()=>origin===webOrigin?webOrigin:url.origin;
    const response=await handle(request,store,staticResponse);
    const headers=new Headers(response.headers);
    for(const [key,value] of cors)headers.set(key,value);
    return new Response(response.body,{status:response.status,headers});
  }
};
