const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const playwright = require(process.env.QA_PLAYWRIGHT || 'playwright');

async function checkVoices() {
  const pub = path.resolve(__dirname, '../public');
  await import(pathToFileURL(path.join(pub, 'voices.js')).href);
  const entries = Object.entries(globalThis.questVoices);
  const expected = Number(process.env.EXPECTED_VOICES || entries.length);
  assert.equal(entries.length, expected, 'Количество опубликованных реплик');
  const base = new URL(process.env.QUEST_URL || process.argv[2]);
  const engine = process.env.QA_CASE === 'webkit-host' ? 'webkit' : 'chromium';
  const browser = await playwright[engine].launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
    await page.goto(base.href, {waitUntil:'domcontentloaded'});
    const app = await page.evaluate(() => document.baseURI);
    const service=process.env.QUEST_SERVICE||(base.hostname==='emp1resin.github.io'?'https://detectiveges2-rooms.r-ahunzanof.workers.dev':base.origin);
    const access=await require('./audio-rooms.cjs')(service);
    assert.deepEqual([...access.keys()].sort(),entries.map(([id])=>id).sort(),'Все реплики открыты игровыми действиями');
    for (const [id, file] of entries.sort(([a], [b]) => a.localeCompare(b))) {
      const local = await fs.readFile(path.join(pub, file));
      const sha = createHash('sha256').update(local).digest('hex');
      const {url,claim}=access.get(id);
      assert.equal((await page.request.get(new URL(file,app).href)).status(),404,id+' закрыт по общему адресу');
      const range = await page.request.get(url, {headers:{Authorization:'Bearer '+claim,Range:'bytes=0-63'}});
      assert.equal(range.status(), 206, id + ' перемотка (HTTP 206)');
      assert.deepEqual(await range.body(), local.subarray(0, 64), id + ' начало файла');
      const heard = await page.evaluate(async ({url,claim}) => {
        const response = await fetch(url, {cache:'reload',headers:{Authorization:'Bearer '+claim}});
        const bytes = await response.arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
        const ac = new AudioContext();
        try {
          const sample = await ac.decodeAudioData(bytes);
          const data = sample.getChannelData(0);
          let power=0;
          for(let i=0;i<data.length;i+=8)power+=data[i]*data[i];
          return {status:response.status, format:response.headers.get('Content-Type'), seconds:sample.duration,
            power, digest:Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')};
        } finally { await ac.close(); }
      }, {url,claim});
      assert.equal(heard.status, 200, id+' полный файл');
      assert.match(heard.format, /^audio\//i);
      assert.equal(heard.digest, sha, id+' опубликован утверждённый файл');
      assert.ok(heard.seconds>0.3 && heard.seconds<150 && heard.power>0.1, id+' декодируется в слышимый сигнал');
      console.log(engine+' · реплика '+id+' · '+heard.seconds.toFixed(2)+' с');
    }
    console.log(engine+' открыл и декодировал '+entries.length+' файлов с опубликованного сайта.');
  } finally { await browser.close(); }
}
checkVoices().catch(error=>{console.error(error);process.exitCode=1;});
