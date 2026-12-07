import assert from 'node:assert/strict';
import test from 'node:test';
import {act,advanceClock,createRoom,joinRoom,summary} from '../game.mjs';
import {handle} from '../api.mjs';
import {staticFile} from '../server.mjs';

test('Личное, вручённое адресату и опубликованное на доске при семи игроках',async()=>{
  const room=createRoom('ABCDEF',{name:'Ира',claim:'1'.repeat(32),size:7,mode:'company'});
  for(let i=2;i<=7;i++)joinRoom(room,{name:'Участник '+i,claim:String(i).repeat(32)});
  const host=room.players[0],root='https://test.invalid/api/rooms/ABCDEF';
  const store={load:async()=>room};
  const read=(p,path)=>handle(new Request(root+path,{headers:p?{Authorization:'Bearer '+p.token}:{}}),store,staticFile);
  const mime=(key,p)=>read(p,'/media/'+key);
  assert.equal((await mime('collage',host)).status,404);
  assert.deepEqual(summary(room,host).docs,{});
  act(room,host,{type:'start'});
  const writer=room.players.find(p=>p.id===room.printTeam.reader);
  const recipient=room.players.find(p=>p.id===room.printTeam.witness);
  const third=room.players.find(p=>p!==writer&&p!==recipient&&p.role!=='lada');
  const text='Личная помета о том, что родственники просили сверить подпись.';
  act(room,writer,{type:'intro'});act(room,writer,{type:'note',round:1,text,refs:['proofMail']});
  for(const p of [recipient,third]){
    const view=summary(room,p);
    assert.equal(view.docs.proofMail,undefined);
    assert.ok(!JSON.stringify(view).includes(text));
  }
  assert.ok(summary(room,writer).me.printWork.page.instruction.includes('переписка'));
  assert.ok(!JSON.stringify(summary(room,recipient)).includes('У вас переписка'));
  assert.ok(!JSON.stringify(summary(room,third)).includes('Слева от окна лестничный марш'));
  assert.equal((await mime('prospekt',third)).status,404);
  assert.equal((await mime('prospekt',null)).status,403);
  assert.equal((await mime('prospekt',recipient)).status,200);
  const audioHolder=room.players.find(p=>p.role==='timur');
  const others=room.players.filter(p=>p!==audioHolder);
  for(const p of others)assert.equal((await mime('voice-03',p)).status,404);
  act(room,audioHolder,{type:'share',to:others[0].id,refs:['audioClip']});
  assert.equal((await mime('voice-03',others[0])).status,200);
  assert.equal((await mime('voice-03',others[1])).status,404);
  act(room,writer,{type:'share',to:recipient.id,note:writer.notes[0].id});
  assert.ok(summary(room,recipient).docs.proofMail);
  assert.ok(!summary(room,third).docs.proofMail);
  assert.ok(!JSON.stringify(summary(room,third)).includes(text));
  for(const p of room.players){
    act(room,p,{type:'intro'});act(room,p,{type:'note',round:1,text:'Нужно сверить пересылку.',refs:['collage']});
    act(room,p,{type:'ready',round:1});
  }
  assert.equal(room.phase,'council');
  assert.equal(summary(room,third).docs.proofMail,undefined);
  act(room,recipient,{type:'share',to:'board',refs:['proofMail']});
  assert.ok(summary(room,third).docs.proofMail);
  assert.ok(!JSON.stringify(summary(room,third)).includes(text));
  advanceClock(room,room.startedAt+80*60000);
  assert.equal(summary(room,third).docs.proofA,undefined);
  assert.ok(!room.board.includes('wide'));
  act(room,host,{type:'requestOriginals'});
  assert.ok(room.board.includes('wide'));
  assert.ok(!room.board.includes('proofA'));
  assert.equal((await mime('prospekt',third)).status,404);
});
