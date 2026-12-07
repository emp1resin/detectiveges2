import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {handle} from '../api.mjs';
import {EVIDENCE} from '../case.mjs';

const service=process.env.QUEST_SERVICE;
if(!service)throw new Error('Set QUEST_SERVICE to the room service being verified.');
const healthUrl=new URL('/api/health',service);
const expectedHealth=await (await handle(new Request(healthUrl))).json();
const liveHealth=await fetch(healthUrl,{cache:'no-store',signal:AbortSignal.timeout(20000)});
assert.equal(liveHealth.status,200);
assert.deepEqual(await liveHealth.json(),expectedHealth,'На сервере должна работать сборка этого дела');
const uid=()=>randomUUID().replaceAll('-','');
const players=[{name:'Яна',claim:uid()},{name:'Марк',claim:uid()}];
async function post(path,body,player){
  const res=await fetch(new URL(path,service),{method:'POST',headers:{'Content-Type':'application/json',
    ...(player?{Authorization:'Bearer '+player.claim}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const json=await res.json();
  assert.ok(res.ok,path+' '+res.status+' '+(json.error??''));return json;
}
const first=await post('/api/rooms',{...players[0],mode:'duo',size:7,cooperative:true});
const root='/api/rooms/'+first.room.code;
const act=(player,type,body={})=>post(root+'/action',{type,requestId:uid(),...body},player);
const guest=await post(root+'/join',players[1]);
players[0].id=first.room.me.id;players[1].id=guest.room.me.id;
const opening=(await act(players[0],'start')).room;
assert.equal(opening.docs.collage.body,EVIDENCE.collage.body);
assert.equal(opening.docs.collage.caption,EVIDENCE.collage.caption);
console.log('Проверена опубликованная версия '+expectedHealth.version+' и первая улика в профиле участника.');
for(const p of players)await act(p,'intro');
for(let round=1;round<=3;round++){
  for(const [i,p] of players.entries()){
    await act(p,'note',{round,refs:['collage'],text:'Проверяем происхождение подписи вместе.'});
    await act(p,'ready',{round,partner:players[1-i].id});
  }
  if(round===3)break;
  const q=round===1?'За что Егор получил деньги?':'Как в общем плане виден стол?';
  const draft=(await act(players[0],'propose',{text:q,refs:['collage'],keep:true})).room.proposal;
  for(const p of players)await act(p,'vote',{draft:draft.id,yes:true});
}
await act(players[0],'requestOriginals',{});
const verdict={
  who:'Убийца Инга Ракитина.',
  lie:'Заявление про своё место читали, но мы ей верим: она и во втором дубле сидела за столом.',
  why:'Думаем, злилась на Веру из-за снимка. Ведомость этого не объясняет.',
  proof:'Редактор предложил версию «карточка АЛЯ — второй дубль, за столом Егор и Лев. Двое остаются за столом. Третий гость толкнул Веру». Мы её отвергли. По нашей реконструкции падение было в первом дубле, у монитора толкнул Егор. Ингу вписываем только из-за слуха.',
  refs:['sheet','wide','portraits','fund','statement']
};
const clarification=await act(players[0],'propose',verdict);
const askedBeforeVote=Boolean(clarification.clarify) && clarification.room.proposal===null;
// Even when a service offers a premature vote, check what the second phone actually receives.
const agreed=clarification.room.proposal ?? (await act(players[0],'propose',{...verdict,keep:true})).room.proposal;
await act(players[0],'vote',{draft:agreed.id,yes:true});
const end=(await act(players[1],'vote',{draft:agreed.id,yes:true})).room;
assert.equal(end.phase,'done');
console.log('Подписанный протокол: уточнение '+(askedBeforeVote?'да':'нет')+', исход '+end.result.outcome+', баллы '+(end.result.points??'без оценки')+'.');
assert.equal(end.result.form.proof,verdict.proof);
assert.ok(askedBeforeVote,'Комната уточняет противоречие до голосования');
assert.equal(end.result.points,null);
assert.equal(end.result.outcome,'review');
console.log('Два участника подписали дословный протокол. Отвергнутая цитата не принесла победу и баллы.');
