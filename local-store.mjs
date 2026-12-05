import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
export function createStore(directory){
  const root=resolve(directory);mkdirSync(root,{recursive:true});
  const db=new DatabaseSync(join(root,'rooms.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3500; CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY, creator TEXT UNIQUE NOT NULL, rev INTEGER NOT NULL, state TEXT NOT NULL)');
  const byCode=db.prepare('SELECT state FROM rooms WHERE code=?'),byCreator=db.prepare('SELECT state FROM rooms WHERE creator=?');
  const ins=db.prepare('INSERT OR IGNORE INTO rooms(code,creator,rev,state) VALUES(?,?,?,?)');
  const upd=db.prepare('UPDATE rooms SET rev=?,state=? WHERE code=? AND rev=?');
  const unpack=row=>row?JSON.parse(row.state):null;
  return {load:c=>unpack(byCode.get(c)),byCreator:t=>unpack(byCreator.get(t)),insert:(r,t)=>!!ins.run(r.code,t,r.version,JSON.stringify(r)).changes,save:(r,old)=>!!upd.run(r.version,JSON.stringify(r),r.code,old).changes,
    putPhoto:(c,id,data)=>{
      try{writeFileSync(join(root,c+'-'+id+'.jpg'),data,{flag:'wx'});}
      catch(error){if(error.code!=='EEXIST')throw error;}
    },
    getPhoto:(c,id)=>{const f=join(root,c+'-'+id+'.jpg');return existsSync(f)?readFileSync(f):null;},close:()=>db.close()};
}

