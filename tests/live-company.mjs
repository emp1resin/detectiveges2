import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {readFile} from 'node:fs/promises';

if (!process.env.QUEST_SERVICE) throw Error('Укажите QUEST_SERVICE с адресом сервера открытого дела.');
const service = new URL(process.env.QUEST_SERVICE);
const origin = process.env.QUEST_ORIGIN || service.origin;
const uid = () => randomUUID().replaceAll('-', '');
const names = ['Алиса','Борис','Дина','Антон','Оля','Филипп','Женя','Катя','Саша','Яна'];
const notes = ['У обоих кадров одна подпись. Как сверить источник?',
  'Сравниваем, какие детали исчезли при обрезке.', 'Сверяем общее изображение с материалами редакции.'];
const questions = ['За что Егор получил деньги по расписке?', 'Нужен общий план второго дубля без обрезки.'];
const verdicts = [
  {outcome:'solved', points:10, form:{who:'Мы обвиняем Ингу Ракитину.',
    lie:'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов.',
    why:'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список.',
    proof:'Лист съёмки У1 указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев.',
    refs:['sheet','wide','portraits','fund','statement']}},
  {outcome:'wrong', form:{who:'Мы обвиняем Егора.', lie:'В пересылке его имя стояло под снимком.',
    why:'Он был зол из-за пропуска имени матери.', proof:'Мы доверились подписи под двумя кадрами.',refs:['collage']}},
  {outcome:'guess', form:{who:'Мы обвиняем Ингу Ракитину.',lie:'',why:'',
    proof:'',refs:['collage']}},
  {outcome:'open', form:{who:'Мы никого не обвиняем.',lie:'',why:'',
    proof:'',refs:['collage']}}
];

// Two simultaneous actions model colleagues arriving or finishing the same task together.
async function inPairs(people, visit) {
  const result = [];
  for (let i=0; i<people.length; i+=2) {
    result.push(...await Promise.all(people.slice(i,i+2).map((person,j) => visit(person,i+j))));
  }
  return result;
}

async function play(size, verdict) {
  let step = 'создание новой комнаты', retries = 0;
  const people = names.slice(0,size).map(name => ({name,claim:uid()}));
  const host = people[0], guest = people[1];
  async function request(path, body, who) {
    const options = {method:body===undefined?'GET':'POST',
      headers:{Origin:origin, ...(who?{Authorization:'Bearer '+who.claim}:{}),
        ...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})};
    let response;
    for (let attempt=0; attempt<2; attempt++) {
      try {
        response = await fetch(new URL(path,service), {...options,signal:AbortSignal.timeout(20000)});
      } catch {
        if (attempt) throw Error('Сервер не ответил и при повторной отправке.');
      }
      if (response && (![502,503,504].includes(response.status) || attempt)) break;
      if (response) await response.body?.cancel();
      retries++; await delay(350);
    }
    if (!response?.ok) throw Error('HTTP '+response?.status+' '+((await response?.json().catch(()=>({})))?.error || ''));
    const data = await response.json();
    assert.ok(data.room,'Сервер вернул состояние комнаты.');
    return data.room;
  }
  try {
    const room = await request('/api/rooms', {name:host.name,claim:host.claim,mode:'company',size,cooperative:true});
    assert.equal(room.mode,'company'); assert.equal(room.size,size);
    const path = '/api/rooms/'+room.code;
    const state = p => request(path, undefined, p);
    const act = (p,type,fields={}) => request(path+'/action',{type,requestId:uid(),...fields},p);
    step = 'вход участников';
    await inPairs(people.slice(1), p => request(path+'/join',{name:p.name,claim:p.claim}));
    const start = await act(host,'start');
    assert.equal(start.cooperative,true); assert.equal(start.players.length,size);
    assert.ok(start.players.every(p=>!p.bot));
    const profiles = await inPairs(people, p => act(p,'intro'));
    profiles.forEach((s,i) => {
      assert.equal(s.me.name,people[i].name); assert.ok(s.me.task.prompt && s.me.role.name);
      assert.equal(s.result,null); assert.equal(s.personal,null);
      assert.ok(s.players.every(p=>!p.role?.secret));
      people[i].id=s.me.id; people[i].role=s.me.role.name;
    });
    assert.equal(new Set(people.map(p=>p.id)).size,size);
    assert.equal(new Set(people.map(p=>p.role)).size,size);
    if(size===7){
      step='личное досье, передача одному коллеге и публикация для всех';
      const owner=people[profiles.findIndex(s=>s.docs.proofMail)];
      const [to,third]=people.filter((p,i)=>!profiles[i].docs.proofMail);
      assert.ok(owner && to && third);
      const caption='Контрольный кадр '+uid(), privateText='Личное наблюдение '+uid();
      const uploaded=await fetch(new URL(path+'/photo?caption='+encodeURIComponent(caption),service),{
        method:'POST',headers:{Origin:origin,Authorization:'Bearer '+owner.claim,'Content-Type':'image/jpeg','X-Action-Id':uid()},
        body:await readFile(new URL('../public/assets/roof-proof.jpg',import.meta.url)),signal:AbortSignal.timeout(20000)
      });
      assert.ok(uploaded.ok,'Фотография сохранилась в личном досье');
      const {photoId}=await uploaded.json();
      assert.ok(photoId);
      const fileStatus=async(p,resource)=>{
        const reply=await fetch(new URL(path+resource,service),{headers:{Origin:origin,...(p?{Authorization:'Bearer '+p.claim}:{})},signal:AbortSignal.timeout(20000)});
        await reply.body?.cancel();
        return reply.status;
      };
      await act(owner,'note',{round:1,text:privateText,refs:['proofMail',photoId]});
      for(const player of [to,third]){
        const before=await state(player);
        assert.ok(!before.docs.proofMail && !before.docs[photoId] && !JSON.stringify(before).includes(privateText));
        assert.equal(await fileStatus(player,'/photo/'+photoId),404);
      }
      assert.equal(await fileStatus(null,'/photo/'+photoId),403);
      await act(owner,'share',{to:to.id,refs:['proofMail',photoId]});
      const after=await state(to);
      assert.ok(after.docs.proofMail && after.docs[photoId] && !JSON.stringify(after).includes(privateText));
      assert.equal(await fileStatus(to,'/photo/'+photoId),200);
      assert.equal(await fileStatus(third,'/photo/'+photoId),404);
      assert.ok(!(await state(third)).docs.proofMail);
      await act(to,'share',{to:'board',refs:['proofMail']});
      const board=await state(third);
      assert.ok(board.docs.proofMail && !board.docs[photoId] && !JSON.stringify(board).includes(privateText));
      const voiceOwner=people[profiles.findIndex(s=>s.docs.audioClip)];
      const listeners=people.filter((p,i)=>!profiles[i].docs.audioClip);
      assert.ok(voiceOwner && listeners.length>=2);
      assert.equal(await fileStatus(listeners[0],'/media/voice-03'),404);
      await act(voiceOwner,'share',{to:listeners[0].id,refs:['audioClip']});
      assert.equal(await fileStatus(listeners[0],'/media/voice-03'),200);
      assert.equal(await fileStatus(listeners[1],'/media/voice-03'),404);
      console.log('Семь участников. Проверены письмо, личная запись, файл фотографии и запись голоса до и после адресной передачи. При публикации письма фото и пометка остались закрыты.');
    }
    const paused = size===8 ? people.slice(-2) : [];
    async function majority(active,id,expectedPhase) {
      const threshold = Math.floor(active.length/2)+1;
      const partial = await inPairs(active.slice(0,threshold-1), p => act(p,'vote',{draft:id,yes:true}));
      assert.ok(partial.every(s=>s.phase===expectedPhase), 'Совет ждёт большинства.');
      return act(active[threshold-1],'vote',{draft:id,yes:true});
    }
    for (let round=1; round<=3; round++) {
      step = 'раунд '+round;
      if (round===2 && paused.length) {
        await inPairs(paused,p=>act(p,'away'));
        const remaining = await inPairs(people.slice(0,-2),state);
        const handoffs=remaining.flatMap(s=>s.me.takeover.filter(t=>t.round===round));
        assert.ok(handoffs.length===2 && paused.every(p=>handoffs.some(t=>t.ownerId===p.id)));
        assert.ok(remaining.every(s=>s.voters===size-2));
      }
      if (round===3 && paused.length) {
        const returned = await inPairs(paused,p=>act(p,'back'));
        returned.forEach((s,i) => {assert.ok(s.me.active);assert.equal(s.me.role.name,paused[i].role);});
        const resumed=await inPairs(people,state);
        assert.ok(resumed.every(s=>s.voters===size && s.me.takeover.length===0));
      }
      const active=round===2&&paused.length?people.slice(0,-2):people;
      const logged=await inPairs(active,p=>act(p,'note',{round,refs:['collage'],text:notes[round-1]}));
      assert.ok(logged.every(s=>s.phase==='round' && s.me.notes.some(n=>n.round===round && n.text===notes[round-1])));
      await act(host,'share',{to:guest.id,refs:['collage'],text:notes[round-1]});
      const delivered=await state(guest);
      assert.ok(delivered.me.inbox.some(n=>n.from===host.id && n.round===round && n.text===notes[round-1]));
      // The first two colleagues exchanged a document. The others confirm an oral comparison with an active peer.
      await inPairs(active,(p,i)=>act(p,'ready',{round,...(i<2?{}:{partner:active[(i+1)%active.length].id})}));
      const stage=round===3?'verdict':'council';
      const council=await state(host);
      assert.equal(council.phase,stage); assert.equal(council.voters,active.length);
      if (round<3) {
        const text=questions[round-1];
        const proposal=await act(active[round],'propose',{phase:stage,round,baseDraft:null,text,refs:['collage']});
        assert.ok(proposal.proposal?.id && proposal.proposal.text===text);
        const next=await majority(active,proposal.proposal.id,'council');
        assert.equal(next.round,round+1); assert.equal(next.phase,'round');
        assert.equal(next.history.at(-1).question,text);
      }
    }
    step='финальный протокол';
    await act(guest,'requestOriginals',{});
    const draft=await act(guest,'propose',{phase:'verdict',round:3,baseDraft:null,...verdict.form});
    assert.ok(draft.proposal?.id,'После прочтения протокола игроки могут его подтвердить.');
    const end=await majority(people,draft.proposal.id,'verdict');
    assert.equal(end.phase,'done'); assert.equal(end.result.outcome,verdict.outcome);
    if(verdict.points!==undefined)assert.equal(end.result.points,verdict.points);
    const final=await inPairs(people,state);
    assert.ok(final.every((s,i)=>s.me.name===people[i].name && s.me.role.name===people[i].role
      && s.phase==='done' && s.personal.length===size && s.personal.every(p=>!p.status.startsWith('Учебный'))
      && isDeepStrictEqual(s.result,end.result) && isDeepStrictEqual(s.history.map(h=>h.question),questions)));
    const title={solved:'обоснованное раскрытие',wrong:'ошибочное обвинение',guess:'верная догадка',open:'открытый исход'}[end.result.outcome];
    console.log(size+' человек, '+size+' разных ролей. Три раунда, два совета. '+title+
      ' у '+final.length+' из '+size+'. Баллы: '+String(end.result.points)+'. Повторных отправок: '+retries+'.'+
      (paused.length?' Двое пропустили второй раунд и вернулись к своим ролям в третьем.':''));
    return room.code;
  } catch (error) {
    throw new Error('Состав '+size+', '+step+' — '+error.message);
  }
}

const tested=new Set();
for (const [i,verdict] of verdicts.entries()) {
  const freshCode=await play(7+i,verdict);
  assert.ok(!tested.has(freshCode),'Для каждого состава создана отдельная комната.');
  tested.add(freshCode);
}
console.log('Четыре разные комнаты завершили игру. Проверено 34 независимых профиля.');
