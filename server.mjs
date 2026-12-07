import http from 'node:http';
import {networkInterfaces} from 'node:os';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,resolve,extname,sep} from 'node:path';
import {handle} from './api.mjs';
import {createStore} from './local-store.mjs';
const root=dirname(fileURLToPath(import.meta.url)),pub=resolve(root,'public');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.jpg':'image/jpeg','.wav':'audio/wav','.mp3':'audio/mpeg','.ico':'image/x-icon'};
export async function staticFile(request){
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
  const path=new URL(request.url).pathname;
  if(path==='/favicon.ico')return new Response(null,{status:204});
  const entry=path==='/'?'index.html':path.slice(1);
  if(!/^(?:index\.html|app\.js|voices\.js|style\.css|assets\/(?:audio\/)?[a-zA-Z0-9_.-]+)$/.test(entry))return new Response('Не найдено',{status:404});
  const file=resolve(pub,entry);if(!file.startsWith(pub+sep))return new Response(null,{status:404});
  try{const s=await stat(file);if(!s.isFile())return new Response(null,{status:404});let bytes=await readFile(file);const headers={'Content-Type':types[extname(file)]??'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Accept-Ranges':'bytes'};
    const range=request.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);let status=200;
    if(range){const start=Number(range[1]),end=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;if(start>end)return new Response(null,{status:416});headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;bytes=bytes.subarray(start,end+1);status=206;}
    headers['Content-Length']=String(bytes.length);return new Response(request.method==='HEAD'?null:bytes,{status,headers});
  }catch{return new Response('Не найдено',{status:404});}
}
export function localAddresses(){return Object.values(networkInterfaces()).flat().filter(x=>x&&!x.internal&&x.family==='IPv4').map(x=>x.address).sort((a,b)=>Number(b.startsWith('192.168.'))-Number(a.startsWith('192.168.')));}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const i=process.argv.indexOf('--port'),preferred=Number(i<0?8765:process.argv[i+1]);
  let port=preferred;
  const j=process.argv.indexOf('--store'),dir=j<0?resolve(root,'.local'):resolve(process.argv[j+1]);
  const store=createStore(dir);
  store.inviteOrigin=url=>!process.argv.includes('--loopback')&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&localAddresses().length?'http://'+localAddresses()[0]+':'+port:url.origin;
  const server=http.createServer(async(req,res)=>{
    try{
      const data=[];let total=0;for await(const chunk of req){total+=chunk.length;if(total>720000){res.writeHead(413);res.end('Файл слишком большой');return;}data.push(chunk);}
      const request=new Request('http://'+(req.headers.host??'localhost')+req.url,{method:req.method,headers:req.headers,body:total?Buffer.concat(data):undefined});
      const result=await handle(request,store,staticFile);res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
    }catch{res.writeHead(400);res.end('Некорректный запрос');}
  });
  const bindAddress=process.argv.includes('--loopback')?'127.0.0.1':'0.0.0.0';
  server.on('error',e=>{
    if(process.argv.includes('--next-port')&&e.code==='EADDRINUSE'&&port<preferred+10){port++;server.listen(port,bindAddress);return;}
    console.error('Не удалось запустить комнату:',e.message);process.exit(1);
  });
  server.on('listening',()=>{console.log('Компьютер: http://127.0.0.1:'+port+'/');for(const ip of localAddresses())console.log('В этой сети: http://'+ip+':'+port+'/');});
  server.listen(port,bindAddress);
}

