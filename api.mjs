import {createRoom,joinRoom,restore,requestReturn,advanceClock,saveVoiceAccess,check,GameError,randomHex,act,summary,addPhoto,playableFile} from './game.mjs';
function json(obj,status=200){return new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
function roomCode(){const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>alphabet[n%alphabet.length]).join('');}
const token=req=>(req.headers.get('authorization')??'').replace(/^Bearer /i,'');
function claim(value){check(typeof value==='string'&&/^[a-f0-9]{32,64}$/i.test(value),'Обновите страницу для получения доступа.');return value;}
async function payload(req){
  check(Number(req.headers.get('content-length')||0)<32000,'Текст слишком длинный.',413);
  const s=await req.text();check(s.length<24000,'Текст слишком длинный.',413);
  try{const b=JSON.parse(s);check(b&&typeof b==='object'&&!Array.isArray(b),'Нет данных.');return b;}catch{throw new GameError('Не удалось прочитать запрос.');}
}
function requireMember(r,t){const p=r.players.find(p=>!p.bot&&p.token===t);check(p&&t,'Нужен повторный вход в свою роль.',403);return p;}
async function photoBytes(request){
  const reader=request.body?.getReader();
  if(!reader)return new Uint8Array();
  const chunks=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>700000){await reader.cancel();throw new GameError('Фото слишком велико.',413);}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of chunks){bytes.set(part,offset);offset+=part.length;}
  return bytes;
}
async function existing(store,code){
  for(let attempt=0;attempt<12;attempt++){
    const r=await store.load(code);check(r,'Комната не найдена. Проверьте код.',404);
    const rev=r.version,now=Date.now();
    if(!advanceClock(r,now))return r;
    saveVoiceAccess(r);r.version=rev+1;r.updated=now;
    if(await store.save(r,rev))return r;
  }
  throw new GameError('Комната обновляется. Повторите запрос.',409);
}
function actionKey(b){const s=b.requestId;check(typeof s==='string'&&/^[a-zA-Z0-9_-]{10,80}$/.test(s),'Повторите действие со страницы.');return s;}
function noteReceipt(r,p,key,extra){r.receipts.push({player:p.id,key,extra});if(r.receipts.length>600)r.receipts.shift();}
async function update(store,code,change){
  for(let n=0;n<12;n++){
    const r=await existing(store,code);const rev=r.version;
    const out=await change(r);
    if(!out.readOnly){
      saveVoiceAccess(r);r.updated=Date.now();r.version=rev+1;
      if(!await store.save(r,rev))continue;
    }
    return json(out.p?{room:summary(r,out.p),...out.extra}:out.extra);
  }
  throw new GameError('Комната сейчас обновляется. Повторите отправку.',409);
}
export async function handle(request,store,serveStatic){
  try{
    const url=new URL(request.url),path=url.pathname,method=request.method;
    if(path.startsWith('/assets/'))return new Response(null,{status:404});
    if(!path.startsWith('/api/'))return await serveStatic(request);
    const media=path.match(/^\/api\/rooms\/([A-Z2-9]{6})\/media\/(voice-\d\d|collage|prospekt|roof)$/);
    if(media&&['GET','HEAD'].includes(method)){
      const r=await existing(store,media[1]),p=requireMember(r,token(request));
      const file=playableFile(r,p,media[2]);
      check(file,'Материал не открыт.',404);
      const h=new Headers();
      if(request.headers.has('range'))h.set('Range',request.headers.get('range'));
      const data=await serveStatic(new Request(new URL('/'+file,url),{method,headers:h}));
      const headers=new Headers(data.headers);
      headers.set('Cache-Control','private, no-store');headers.set('Vary','Authorization');
      return new Response(data.body,{status:data.status,headers});
    }
    if(path==='/api/health')return json({ok:true,game:'perekat',version:'open-case-private-media-2'});
    if(path==='/api/connect'&&method==='GET')return json({origin:store.inviteOrigin?.(url)??url.origin});
    const origin=request.headers.get('origin');
    if(method==='POST'&&origin)check(origin===url.origin||store.allowsOrigin?.(origin),'Эта комната открыта на другом адресе.',403);
    const rehearsal=path.match(/^\/api\/rehearsals\/([ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})$/);
    if(rehearsal&&method==='POST'){
      const code=rehearsal[1],b=await payload(request);claim(b.claim);
      if(!await store.load(code)){
          const fresh=createRoom(code,{name:b.name,claim:b.claim,size:7,mode:'duo',cooperative:b.cooperative});
        fresh.quick=true;
        if(await store.insert(fresh,b.claim))return json({room:summary(fresh,requireMember(fresh,b.claim))},201);
      }
      return await update(store,code,r=>{
        check(r.quick,'У этой комнаты другое приглашение.',409);
        const prior=r.players.find(p=>p.token===b.claim&&!p.bot);
        return prior?{p:prior,readOnly:true}:{p:joinRoom(r,b)};
      });
    }
    if(path==='/api/rooms'&&method==='POST'){
      const b=await payload(request);claim(b.claim);
      let r=await store.byCreator(b.claim);
      if(!r){
        for(let i=0;i<5;i++){
          const fresh=createRoom(roomCode(),b);if(await store.insert(fresh,b.claim)){r=fresh;break;}
          r=await store.byCreator(b.claim);if(r)break;
        }
      }
      check(r,'Попробуйте создать комнату ещё раз.',503);return json({room:summary(r,requireMember(r,b.claim))},201);
    }
    const match=path.match(/^\/api\/rooms\/([A-Z2-9]{6})(?:\/(join|restore|return|action|photo)(?:\/(p[a-f0-9]{24}))?)?$/);
    check(match,'Адрес не найден.',404);const [,code,op,id]=match;
    if(!op&&method==='GET'){
      const r=await existing(store,code),p=requireMember(r,token(request));
      return Number(url.searchParams.get('since')??-1)===r.version?new Response(null,{status:204,headers:{'Cache-Control':'no-store'}}):json({room:summary(r,p)});
    }
    if(op==='return'&&method==='POST'&&!id){
      const b=await payload(request);claim(b.claim);
      return await update(store,code,r=>requestReturn(r,b));
    }
    if((op==='join'||op==='restore')&&method==='POST'&&!id){
      const b=await payload(request);claim(b.claim);
      return await update(store,code,r=>{
        const old=r.players.find(member=>!member.bot&&member.token===b.claim);
        if(old)return {p:old,readOnly:true};
        return {p:op==='join'?joinRoom(r,b):restore(r,b)};
      });
    }
    if(op==='action'&&method==='POST'){
      const b=await payload(request),key=actionKey(b),t=token(request);
      return await update(store,code,r=>{
        const p=requireMember(r,t),prev=r.receipts.find(x=>x.key===key&&x.player===p.id);
        if(prev)return {p,extra:prev.extra,readOnly:true};
        const extra=act(r,p,b)??{};noteReceipt(r,p,key,extra);return {p,extra};
      });
    }
    if(op==='photo'&&method==='POST'&&!id){
      const b={requestId:request.headers.get('x-action-id')},key=actionKey(b),t=token(request);const first=await existing(store,code);const person=requireMember(first,t);
      const old=first.receipts.find(x=>x.key===key&&x.player===person.id);if(old)return json({room:summary(first,person),...old.extra});
      check(request.headers.get('content-type')?.split(';')[0]==='image/jpeg','Прикрепите фотографию JPEG.',415);
      check(Number(request.headers.get('content-length')||0)<=700000,'Фото слишком велико.',413);
      const bytes=await photoBytes(request);
      check(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255,'Не удалось прочитать JPEG.',400);
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(person.id+':'+key)));
      const photoId='p'+Array.from(digest.subarray(0,12),byte=>byte.toString(16).padStart(2,'0')).join('');
      const caption=url.searchParams.get('caption')??'';
      addPhoto(first,person,photoId,caption);
      await store.putPhoto(code,photoId,bytes);
      return await update(store,code,r=>{const p=requireMember(r,t);const prev=r.receipts.find(x=>x.key===key&&x.player===p.id);if(prev)return {p,extra:prev.extra,readOnly:true};addPhoto(r,p,photoId,caption);const extra={photoId};noteReceipt(r,p,key,extra);return {p,extra};});
    }
    if(op==='photo'&&method==='GET'&&id){
      const r=await existing(store,code),p=requireMember(r,token(request));check(r.photos[id]&&(r.board.includes(id)||p.have.includes(id)),'Фотография не открыта.',404);
      const content=await store.getPhoto(code,id);check(content,'Фото не найдено.',404);return new Response(content,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    }
    return json({error:'Метод не поддерживается.'},405);
  }catch(e){if(e instanceof GameError)return json({error:e.message},e.status);console.error('Quest request failed:',e.name,e.message);return json({error:'Не удалось получить ответ комнаты. Сохраните черновик и попробуйте ещё раз.'},500);}
}

