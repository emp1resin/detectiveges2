import {handle} from './api.mjs';
import {assets} from './dist/assets.mjs';

function storage(env) {
  const {DB,BUCKET}=env;
  const read=async (sql,value)=>{
    const row=await DB.prepare(sql).bind(value).first();
    return row?JSON.parse(row.state):null;
  };
  return {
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
    putPhoto:(code,id,bytes)=>BUCKET.put(code+'/'+id+'.jpg',bytes,{httpMetadata:{contentType:'image/jpeg'}}),
    getPhoto:async (code,id)=>{
      const object=await BUCKET.get(code+'/'+id+'.jpg');
      return object?object.arrayBuffer():null;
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
  if(!asset)return new Response('Не найдено',{status:404});
  if(!decoded.has(key))decoded.set(key,Uint8Array.from(atob(asset[1]),s=>s.charCodeAt(0)));
  let bytes=decoded.get(key),status=200;
  const headers=new Headers({'Content-Type':asset[0],'Cache-Control':'no-cache','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'});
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
export default {fetch(request,env){return handle(request,storage(env),staticResponse);}};
