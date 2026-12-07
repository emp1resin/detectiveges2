import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStore} from './local-store.mjs';
import {handle} from './api.mjs';
import {staticFile} from './server.mjs';
import {ROLES} from './case.mjs';
const dir=await mkdtemp(join(tmpdir(),'ges2-room-'));
let db=createStore(dir);
const uid=()=>crypto.randomUUID().replaceAll('-','');
const url='http://quest.test';
const request=(path,method='GET',body,token)=>handle(new Request(url+path,{method,headers:{
  ...(token?{'authorization':'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
  ...(body?{body:JSON.stringify(body)}:{})}),db,staticFile);
async function call(path,method,body,token,wanted=200){
  const res=await request(path,method,body,token),out=await res.json();
  assert.equal(res.status,wanted,method+' '+path+' '+(out.error??''));return out;
}
async function create(size,mode){
  const players=Array.from({length:mode==='duo'?2:size},(_,i)=>({name:'Участник '+(i+1),claim:uid()}));
  const host=players[0],settings={...host,size,mode};
  const first=(await call('/api/rooms','POST',settings,null,201)).room;
  const code=first.code,path='/api/rooms/'+code;
  assert.equal((await call('/api/rooms','POST',settings,null,201)).room.code,code);
  const state=async p=>(await call(path,'GET',null,p.claim)).room;
  const action=(p,data,wanted=200)=>call(path+'/action','POST',{requestId:uid(),...data},p.claim,wanted);
  await action(host,{type:'start'},409);
  for(const p of players.slice(1))await call(path+'/join','POST',p);
  await action(players[1],{type:'start'},403);
  const start=(await action(host,{type:'start'})).room;
  assert.equal(start.players.length,size);
  assert.equal(start.players.filter(p=>p.bot).length,mode==='duo'?size-2:0);
  assert.deepEqual(start.players.map(p=>p.role.name).sort(),ROLES.slice(0,size).map(p=>p.name).sort());
  for(const p of players){
    const r=(await action(p,{type:'intro'})).room;
    p.id=r.me.id;p.role=r.me.role.name;
    assert.ok(r.me.task.zone&&r.me.task.prompt&&r.me.role.age);
    assert.ok(!r.players.some(person=>person.role.secret));assert.equal(r.result,null);
  }
  return {players,host,state,action,path};
}
const solution={
  who:'Мы обвиняем Ингу Ракитину',
  lie:'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов',
  why:'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список',
  proof:'Лист съёмки У1 указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев',
  refs:['sheet','wide','portraits','fund','statement']
};
async function play(size,success){
  const {players,host,state,action}=await create(size,'company');
  let present=[...players],reporter=host;
  for(let round=1;round<=3;round++){
    if(size===7&&success&&round===2){
      for(const player of players.filter(p=>/Тимур|Миша/u.test(p.role))){
        await action(player,{type:'away'});present=present.filter(p=>p!==player);
      }
      assert.equal(present.length,5);reporter=present[0];
      const survivors=await Promise.all(present.map(p=>state(p)));
      assert.ok(survivors.some(s=>s.me.takeover.length));
    }
    // Completing a task records that the player acted, independently of their inference.
    for(const p of present){
      const mine=await state(p);assert.equal(mine.phase,'round');
      const key=uid(),text=success?'Две подписи заслуживают независимой сверки.':'Вполне возможно, что подпись верна.';
      await action(p,{type:'note',refs:['collage'],text,round,requestId:key});
      const note=(await action(p,{type:'note',refs:['collage'],text,round,requestId:key})).room;
      assert.equal(note.me.notes.filter(n=>n.round===round).length,1);
      await action(p,{type:'ready',round});
    }
    if(round<3){
      const q=round===1?'Хотим узнать, в какой момент были сняты фотографии в коллаже.':'Хотим увидеть общий план второго дубля без обрезки.';
      for(let attempt=0;;attempt++){
        const proposed=(await action(reporter,{type:'propose',text:q,refs:['collage'],keep:true})).room;
        const tie=size===8&&!success&&round===1;
        const count=tie?present.length:Math.floor(present.length/2)+1;
        let next;
        for(let i=0;i<count;i++)next=(await action(present[i],{type:'vote',draft:proposed.proposal.id,yes:!tie||i<count/2})).room;
        if(tie&&attempt===0){assert.equal(next.phase,'council');assert.equal(next.attempts,1);continue;}
        assert.equal(next.round,round+1);
        if(tie)assert.equal(next.history.at(-1).branch,'neutral');
        break;
      }
    }
  }
  await action(reporter,{type:'requestOriginals'});
  const before=await state(reporter);
  assert.equal(before.phase,'verdict');assert.equal(before.voters,present.length);
  for(const id of ['sheet','wide','portraits','veraTape','levTape'])assert.ok(before.board.includes(id));
  const fields=success?solution:{who:'Мы обвиняем Егора',lie:'Кадры переслали редакции.',why:'Он считал титры несправедливыми.',proof:'Вера сама утвердила сокращённый список.',refs:['statement','collage']};
  const draft=(await action(reporter,{type:'propose',...fields,keep:true})).room.proposal;
  const threshold=Math.floor(present.length/2)+1;
  for(let i=0;i<threshold;i++){
    const current=(await action(present[i],{type:'vote',draft:draft.id,yes:true})).room;
    assert.equal(current.phase,i===threshold-1?'done':'verdict');
  }
  const done=await state(reporter);
  assert.equal(done.result.outcome,success?'solved':'wrong');
  if(success)assert.equal(done.result.points,10);
  for(const p of players)assert.deepEqual((await state(p)).result,done.result);
  console.log(size+' человек, '+present.length+' в финале, '+done.result.title+', '+done.result.points+'/10');
}
async function crossDevice(size){
  const {players,host,state,action,path}=await create(size,'duo');
  const other=players[1],source=await state(host);
  const response=await action(host,{type:'note',refs:['collage'],text:'Эта строка останется в моём блокноте.'});
  const key=uid(),bytes=Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2Q==','base64');
  const upload=()=>handle(new Request(url+path+'/photo?caption=Образец',{method:'POST',
    headers:{authorization:'Bearer '+host.claim,'x-action-id':key,'content-type':'image/jpeg'},body:bytes}),db,staticFile);
  const uploaded=await upload();assert.equal(uploaded.status,200);const {photoId}=await uploaded.json();
  const duplicate=await (await upload()).json();assert.equal(duplicate.photoId,photoId);
  const photo=path+'/photo/'+photoId;assert.equal((await request(photo,'GET',null,other.claim)).status,404);
  await action(host,{type:'share',to:other.id,refs:[photoId],text:'Сверишь ракурс?'});
  const received=await state(other);
  assert.equal(received.me.inbox[0].text,'Сверишь ракурс?');assert.ok(received.me.have.includes(photoId));
  assert.ok(!JSON.stringify(received).includes(response.room.me.notes[0].text));
  assert.equal((await request(photo,'GET',null,other.claim)).status,200);
  assert.ok(Buffer.from(await (await request(photo,'GET',null,other.claim)).arrayBuffer()).equals(bytes));
  assert.ok(!received.board.includes(photoId));
  await action(other,{type:'share',to:'board',refs:[photoId]});
  assert.ok((await state(host)).board.includes(photoId));
  const old=other.claim;other.claim=uid();
  const restored=(await call(path+'/restore','POST',{claim:other.claim,recovery:received.me.recovery})).room;
  assert.equal(restored.me.id,other.id);assert.equal(restored.me.role.name,received.me.role.name);
  assert.notEqual(restored.me.recovery,received.me.recovery);assert.equal((await request(path,'GET',null,old)).status,403);
  db.close();db=createStore(dir);
  assert.ok((await state(host)).board.includes(photoId));assert.ok((await state(other)).me.inbox.length);
  assert.equal((await request(path+'?since='+restored.rev,'GET',null,other.claim)).status,204);
  assert.equal((await request('/assets/vera.wav','GET',null,host.claim)).status,404);
  const audio=await handle(new Request(url+path+'/media/voice-01',{headers:{authorization:'Bearer '+host.claim,range:'bytes=0-43'}}),db,staticFile);
  assert.equal(audio.status,206);assert.equal((await audio.arrayBuffer()).byteLength,44);
  assert.ok(source.players.filter(x=>x.bot).length===size-2);
}
try{
  for(const size of [7,8,9,10]){await play(size,true);await play(size,false);await crossDevice(size);}
  console.log('Восемь полных партий и четыре репетиции с двумя устройствами прошли проверку.');
}finally{db.close();await rm(dir,{recursive:true,force:true});}
