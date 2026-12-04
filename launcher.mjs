import {spawn} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url)), port=8765, local='http://127.0.0.1:'+port+'/';
function openPage(address){
  if(process.platform==='win32'){
    const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',address],{windowsHide:true,detached:true,stdio:'ignore'});
    child.on('error',()=>{});child.unref();
  }
}
async function isRunning(){
  try{return (await (await fetch(local+'api/health',{signal:AbortSignal.timeout(1000)})).json()).game==='perekat';}catch{return false;}
}
if(await isRunning()){openPage(local);}
else{
  const server=spawn(process.execPath,['--no-warnings',resolve(root,'server.mjs'),'--port',String(port),'--next-port'],{cwd:root,stdio:['ignore','pipe','inherit']});
  let opened=false;server.stdout.on('data',chunk=>{
    process.stdout.write(chunk);
    const address=chunk.toString('utf8').match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    if(!opened&&address){opened=true;openPage(address);console.log('Оставьте это окно открытым во время партии.');}
  });
  server.on('error',e=>{console.error(e.message);process.exitCode=1;});
  server.on('close',code=>{process.exitCode=code??1;});
}
