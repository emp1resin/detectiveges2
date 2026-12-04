import {handle} from './lib/api.mjs';
import {roomStore} from './room-store.mjs';

const hosts = new Map();
const guests = new Map();
const prefix = 'detquestges2-editorial-v1-';
const waitForHost = 'Связь с первым телефоном прервалась. Откройте на нём игру и повторите отправку.';
const noSignal = 'Телефон не смог подключиться к комнате. Проверьте подключение к интернету и попробуйте ещё раз.';
const headersUsed = ['authorization','content-type','x-action-id'];
const noPage = () => new Response(null, {status:404});
const local = request => handle(request, roomStore, noPage);
const failure = (message, type) => Object.assign(new Error(message), {roomMessage:message,type});
const addressOf = code => prefix + code;
const uuid = () => crypto.randomUUID();

function openPeer(id, incoming) {
  return new Promise((resolve,reject) => {
    if (typeof Peer !== 'function' || !window.RTCPeerConnection) {
      reject(failure('Для игры нужен браузер с поддержкой WebRTC. Откройте ссылку в Safari или Chrome.'));
      return;
    }
    const peer = new Peer(id);
    let opened = false;
    const timer = setTimeout(() => { peer.destroy(); reject(failure(noSignal)); }, 15000);
    peer.on('connection', incoming || (link => link.close()));
    peer.on('open', () => { opened=true; clearTimeout(timer); resolve(peer); });
    peer.on('error', error => {
      if (!opened) { clearTimeout(timer); peer.destroy(); reject(failure(noSignal,error.type)); }
    });
    peer.on('disconnected', () => {
      if (opened && !peer.destroyed) setTimeout(() => {
        if (peer.disconnected && !peer.destroyed) peer.reconnect();
      }, 1000);
    });
  });
}

function urlForRoom(path, method, code) {
  if (typeof path !== 'string' || path.length>1400 || !path.startsWith('/api/')) return;
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return;
  if (method==='POST' && url.pathname==='/api/rehearsals/'+code) return url;
  const base='/api/rooms/'+code;
  if (method==='GET' && url.pathname===base) return url;
  if (!url.pathname.startsWith(base+'/')) return;
  const tail=url.pathname.slice(base.length+1);
  if ((method==='GET' && /^photo\/p[a-f0-9]{24}$/.test(tail)) ||
      (method==='POST' && ['action','photo','join','restore'].includes(tail))) return url;
}

async function serve(link, code, message, ready) {
  if (!message || typeof message.id!=='string' || message.id.length>64) return;
  try {
    const url = urlForRoom(message.path,message.method,code);
    if (!url) throw new Error('address');
    const body=message.body;
    if (body!=null && typeof body!=='string' && !(body instanceof ArrayBuffer) && !ArrayBuffer.isView(body)) throw new Error('body');
    if ((typeof body==='string'?body.length:(body?.byteLength||0))>700000) throw new Error('size');
    const headers = new Headers();
    for (const name of headersUsed) if (typeof message.headers?.[name]==='string') headers.set(name,message.headers[name]);
    await ready;
    // Only the device which registered this room may create its initial record.
    if (url.pathname==='/api/rehearsals/'+code && !await roomStore.load(code)) throw new Error('room');
    const response=await local(new Request(url,{method:message.method,headers,body}));
    const type=response.headers.get('content-type')||'';
    const data=response.status===204?null:type.startsWith('image/')?await response.arrayBuffer():await response.text();
    if (link.open) link.send({id:message.id,status:response.status,type,data});
  } catch {
    if (link.open) link.send({id:message.id,status:400,type:'application/json',data:JSON.stringify({error:'Не удалось прочитать запрос комнаты.'})});
  }
}

function hostRoom(code) {
  if (hosts.has(code)) return hosts.get(code);
  let release;
  const ready=new Promise(resolve=>{release=resolve;});
  const creating=openPeer(addressOf(code),link=>{
    link.on('error',()=>{});
    link.on('data',message=>serve(link,code,message,ready));
  }).then(peer=>{
    peer.on('close',()=>{if(hosts.get(code)===creating) hosts.delete(code);});
    return {peer,release};
  }).catch(error=>{hosts.delete(code);throw error;});
  hosts.set(code,creating);
  return creating;
}

async function guestRoom(code) {
  if (guests.has(code)) return guests.get(code);
  const creating=(async()=>{
    const peer=await openPeer('editorial-guest-'+uuid());
    const requests=new Map();
    return await new Promise((resolve,reject)=>{
      const link=peer.connect(addressOf(code),{reliable:true,serialization:'binary'});
      let stopped=false;
      const timer=setTimeout(close,18000);
      function close(){
        if (stopped) return;
        stopped=true;
        clearTimeout(timer);
        if (guests.get(code)===creating) guests.delete(code);
        for (const request of requests.values()) request.fail();
        requests.clear();
        if (!peer.destroyed) peer.destroy();
        reject(failure(waitForHost));
      }
      link.on('close',close); link.on('error',close); peer.on('error',close);
      link.on('data',message=>requests.get(message?.id)?.receive(message));
      link.on('open',()=>{
        clearTimeout(timer);
        resolve(async request=>{
          const id=uuid(), headers={};
          for (const name of headersUsed) if(request.headers.has(name)) headers[name]=request.headers.get(name);
          const url=new URL(request.url);
          const body=request.method==='GET'?null:headers['content-type']==='image/jpeg'?await request.arrayBuffer():await request.text();
          return await new Promise((ok,fail)=>{
            const timeout=setTimeout(close,24000);
            const clear=()=>{clearTimeout(timeout);requests.delete(id);};
            const bad=()=>{clear();fail(failure(waitForHost));};
            requests.set(id,{fail:bad,receive:message=>{
              clear();
              try { ok(new Response(message.status===204?null:message.data,{status:message.status,headers:{'content-type':message.type}})); } catch { fail(failure(waitForHost)); }
            }});
            if (!link.open || stopped) { bad(); return; }
            try { link.send({id,path:url.pathname+url.search,method:request.method,headers,body}); } catch { bad(); close(); }
          });
        });
      });
    });
  })().catch(error=>{if(guests.get(code)===creating) guests.delete(code);throw error;});
  guests.set(code,creating);
  return creating;
}

export async function roomFetch(path, options) {
  const url=new URL(path,location.origin);
  const request=new Request(url,options);
  if (url.pathname==='/api/connect') return local(request);
  if (url.pathname==='/api/rooms' && request.method==='POST') {
    const response=await local(request);
    if (response.ok) {
      const {room}=await response.clone().json();
      (await hostRoom(room.code)).release();
    }
    return response;
  }
  const match=url.pathname.match(/^\/api\/(rooms|rehearsals)\/([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})(?:\/|$)/);
  if (!match) return noPage();
  const [,kind,code]=match;
  const owned=await roomStore.load(code);
  const guestKey='perekat:guest:'+code;
  if (owned || (kind==='rehearsals' && !localStorage.getItem(guestKey))) {
    let host;
    try { host=await hostRoom(code); }
    catch(error) { if (error.type!=='unavailable-id') throw error; }
    if (host) {
      try { return await local(request); } finally { host.release(); }
    }
  }
  const remote=await guestRoom(code);
  const response=await remote(request);
  if (response.ok && !owned) localStorage.setItem(guestKey,'1');
  return response;
}
