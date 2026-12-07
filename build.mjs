import {mkdir,readFile,readdir,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const root=dirname(fileURLToPath(import.meta.url));
const readSource=file=>readFile(join(root,file),'utf8');
const output=join(root,'dist');
await mkdir(join(output,'server'),{recursive:true});
await mkdir(join(output,'.openai'),{recursive:true});
const mime={
  'assets/roof-proof.jpg':'image/jpeg',
  'index.html':'text/html; charset=utf-8','app.js':'text/javascript; charset=utf-8',
  'voices.js':'text/javascript; charset=utf-8','style.css':'text/css; charset=utf-8','assets/dossier.webp':'image/webp',
  'assets/prospekt.jpg':'image/jpeg','assets/vera.wav':'audio/wav','assets/lev.wav':'audio/wav'
};
try{
  for(const entry of await readdir(join(root,'public','assets','audio'),{withFileTypes:true})){
    if(entry.isFile()&&/\.(?:mp3|wav)$/.test(entry.name))mime['assets/audio/'+entry.name]=entry.name.endsWith('.mp3')?'audio/mpeg':'audio/wav';
  }
}catch(error){if(error.code!=='ENOENT')throw error;}
const assets={};
for(const [file,type] of Object.entries(mime)){
  assets['/'+file]=[type,(await readFile(join(root,'public',file))).toString('base64')];
}
const assetModule='export const assets='+JSON.stringify(assets)+';\n';
await writeFile(join(output,'assets.mjs'),assetModule);
// The game uses only named local imports. Generate isolated module scopes so the
// downloadable Windows build and the hosted Worker run the same source modules.
const bundled=new Map();
async function bundle(file){
  const source=await readSource(file);
  const imports=[];
  const body=source.replace(/^import\s*\{([^}]+)\}\s*from\s*['"]\.\/([^'"]+)['"];\s*$/gm,(_,symbols,path)=>{
    if(path==='dist/assets.mjs')imports.push('const {assets}=embedded;');
    else {
      if(!bundled.has(path))throw Error('Missing local module '+path);
      imports.push('const {'+symbols+'}='+bundled.get(path)+';');
    }
    return '';
  });
  if(file==='worker.mjs')return imports.join('\n')+'\n'+body;
  const names=[];
  const module=body.replace(/^export\s+((?:async )?function|class|const)\s+([A-Za-z0-9_]+)/gm,(_,kind,name)=>{names.push(name);return kind+' '+name;});
  const id='module'+bundled.size;bundled.set(file,id);
  return 'const '+id+'=(()=>{\n'+imports.join('\n')+'\n'+module+'\nreturn {'+names.join(',')+'};\n})();\n';
}
let code='';
for(const file of ['case.mjs','answers.mjs','voices.mjs','game.mjs','api.mjs','worker.mjs'])code+=await bundle(file);
await writeFile(join(output,'server','index.js'),'const embedded={assets:'+JSON.stringify(assets)+'};\n'+code);
await mkdir(join(output,'dashboard'),{recursive:true});
await writeFile(join(output,'dashboard','worker.js'),'const embedded={assets:{}};\n'+code);
try { await copyFile(join(root,'.openai','hosting.json'),join(output,'.openai','hosting.json')); }
catch(error) { if(error.code!=='ENOENT')throw error; }
console.log('Готов серверный модуль с '+Object.keys(assets).length+' ресурсами.');
