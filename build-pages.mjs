import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.dirname(fileURLToPath(import.meta.url));
const out=path.join(root,'dist','http-pages');
const fromRoot=name=>readFile(path.join(root,name),'utf8');
// Clean this generated output so older copies of private exhibits cannot survive a rebuild.
await rm(out,{recursive:true,force:true});
await mkdir(path.join(out,'play'),{recursive:true});
const style=await fromRoot('public/style.css');
const styleName='editorial-'+createHash('sha256').update(style).digest('hex').slice(0,12)+'.css';
await writeFile(path.join(out,styleName),style);
const script=[await fromRoot('pages/http-client.js'),await fromRoot('public/voices.js'),await fromRoot('public/app.js')].join('\n');
const version=createHash('sha256').update(script).digest('hex').slice(0,12);
const scriptName='editorial-'+version+'.js';
await writeFile(path.join(out,scriptName),script);
const html=(await fromRoot('public/index.html')).replace('href="style.css"','href="'+styleName+'"')
  .replace('<script src="voices.js" defer></script>','').replace('src="app.js"','src="'+scriptName+'"');
await writeFile(path.join(out,'index.html'),html);
await writeFile(path.join(out,'play','index.html'),html.replace('<head>','<head><base href="../">'));
await writeFile(path.join(out,'.nojekyll'),'');
