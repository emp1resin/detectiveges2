const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const uid=()=>randomUUID().replaceAll('-','');
const solved={who:'Мы обвиняем Ингу Ракитину',lie:'Инга утверждала, что во втором дубле в момент падения сидела за столом чтецов.',why:'Инга подписала перевод десятой семейной выплаты на лечение пяти выживших. Вера сама утвердила сокращённый список.',proof:'Лист съёмки У1 указывает, что карточка АЛЯ появилась во втором дубле. На общем плане двое гостей сидят за столом, третий толкает Веру. На портретном листе во втором дубле за столом Егор и Лев.',refs:['sheet','wide','portraits','fund','statement']};
// Obtain real player access to each recording, including the mutually exclusive endings.
module.exports=async function audioRooms(service){
  const earned=new Map();
  for(const [index,report] of [solved,{who:'Егор Синицын столкнул Веру'},{who:'Не Егор, а Лев Громов'},{who:'Мы обвиняем Ингу Ракитину'},{who:'Пока не установили'},null].entries()){
    const players=Array.from({length:index===0?7:2},(_,i)=>({name:'Проверка '+(i+1),claim:uid()}));
    const host=players[0];let path='';
    async function request(player,route,body){
      const headers={Authorization:'Bearer '+player.claim};
      if(body)headers['Content-Type']='application/json';
      const response=await fetch(new URL(route,service),{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000)});
      const reply=await response.json();assert.ok(response.ok,reply.error||String(response.status));
      const room=reply.room;player.id=room.me.id;player.role=room.me.role?.name;
      for(const cue of room.voices)if(!earned.has(cue.id))earned.set(cue.id,{url:new URL('/api/rooms/'+room.code+'/media/voice-'+cue.id,service).href,claim:player.claim});
      return room;
    }
    const action=(p,type,fields={})=>request(p,path+'/action',{type,requestId:uid(),...fields});
    async function approve(draft,yes=true){
      assert.ok(draft.proposal);
      for(const p of players.slice(0,Math.floor(players.length/2)+1))await action(p,'vote',{draft:draft.proposal.id,yes});
    }
    const lobby=await request(host,'/api/rooms',{name:host.name,claim:host.claim,mode:index===0?'company':'duo',size:7});
    path='/api/rooms/'+lobby.code;
    for(const p of players.slice(1))await request(p,path+'/join',{name:p.name,claim:p.claim});
    await action(host,'start');
    for(const p of players)await action(p,'intro');
    for(const round of [1,2,3]){
      if(!index&&round===2){
        const misha=players.find(p=>p.role==='Миша'),timur=players.find(p=>p.role==='Тимур');
        await action(misha,'share',{to:timur.id,refs:['wideEdge'],round});
      }
      for(const p of players){
        await action(p,'note',{round,refs:['collage'],text:'Проверим, удалось ли опознать людей на двух снимках.'});
        await action(p,'ready',{round});
      }
      if(round<3)await approve(await action(host,'propose',{text:round===2?'Пришлите непрерывный общий план.':index?'Кто звучит на этой фонограмме?':'За что Егор получил деньги?',refs:['collage']}));
    }
    await action(host,'requestOriginals');
    if(report)await approve(await action(host,'propose',{refs:['collage'],...report,keep:true}));
    else for(let i=0;i<2;i++)await approve(await action(host,'propose',{who:'Пока не установили',refs:['collage'],keep:true}),false);
  }
  return earned;
};
