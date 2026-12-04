import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=path.dirname(fileURLToPath(import.meta.url));
const out=path.join(root,'dist','pages');
await mkdir(path.join(out,'lib'),{recursive:true});
await cp(path.join(root,'public'),out,{recursive:true});
await cp(path.join(root,'pages'),out,{recursive:true});
for(const name of ['api.mjs','game.mjs','case.mjs']) await cp(path.join(root,name),path.join(out,'lib',name));
const file=path.join(out,'index.html');
const index=await readFile(file,'utf8');
await writeFile(file,index.replace('<script src="app.js" defer></script>','<script src="./vendor/peerjs.min.js"></script><script type="module" src="./pages-entry.mjs"></script>'));
await writeFile(path.join(out,'.nojekyll'),'');
