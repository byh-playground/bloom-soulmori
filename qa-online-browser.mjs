import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startLocalRelay } from './server/local.js';

const server = await startLocalRelay({ port: 0, onDiagnostic: (event) => console.log('RELAY_EVENT '+JSON.stringify(event)) });
const executable = execFileSync('sh', ['-c', 'command -v google-chrome || command -v chromium'], {encoding:'utf8'}).trim();
const clients = [];
async function until(fn, message, timeout = 40000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        const value = await fn();
        if (value) return value;
        await delay(200);
    }
    throw Error(message);
}
async function open() {
    const directory = await mkdtemp(join(tmpdir(), 'soulmori-online-'));
    const url = server.url + '/?preview=0&debug=1&qaGraphics=1&relay=' + encodeURIComponent(server.url + '/health') + '#/dungeons';
    const browser = spawn(executable, [
        '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--remote-debugging-port=0', '--user-data-dir='+directory,
        '--window-size=480,320', '--disable-background-timer-throttling', url,
    ], {stdio:'ignore'});
    const record = {directory,browser,socket:null,errors:[]};
    clients.push(record);
    const port = await until(async () => {
        try { return (await readFile(join(directory,'DevToolsActivePort'),'utf8')).split('\n')[0]; } catch { return null; }
    },'Chrome start timeout',15000);
    const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const tab = pages.find(p=>p.type==='page');
    const socket = new WebSocket(tab.webSocketDebuggerUrl);
    record.socket=socket;
    await once(socket,'open');
    let seq=0;
    const pending=new Map();
    socket.addEventListener('message', event=>{
        const message=JSON.parse(event.data);
        if(message.method==='Runtime.exceptionThrown') record.errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        const callback=pending.get(message.id);
        if(callback){pending.delete(message.id);callback(message);}
    });
    function send(method,params={}) {
        const id=++seq;
        return new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error('CDP '+method+' timeout')),20000);
            pending.set(id,message=>{
                clearTimeout(timer);
                if(message.error||message.result?.exceptionDetails)reject(Error(JSON.stringify(message.error||message.result.exceptionDetails)));
                else resolve(message.result);
            });
            socket.send(JSON.stringify({id,method,params}));
        });
    }
    record.eval=async expression=>(await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result?.value;
    record.send=send;
    await send('Runtime.enable');
    await until(()=>record.eval("Boolean(document.querySelector('[data-enter]'))"),'Dungeon selection timeout');
    return record;
}
async function ready(record) {
    try {
        return await until(()=>record.eval('Boolean(window.__soulmoriOnline?.ready)'), 'Online ready timeout',55000);
    } catch(error) {
        const detail=await record.eval("({loading:document.getElementById('loading')?.textContent,ready:window.__soulmoriOnline?.ready,tick:window.__soulmoriOnline?.tick,lastClose:window.__soulmoriOnline?.lastClose})").catch(()=>null);
        throw Error(error.message+' '+JSON.stringify(detail)+' '+JSON.stringify(record.errors));
    }
}
try {
    const a=await open();
    const b=await open();
    await a.eval("document.querySelector('[data-enter]').click(); true");
    await delay(3000);
    await b.eval("document.querySelector('[data-enter]').click(); true");
    await Promise.all([ready(a),ready(b)]);
    console.log('TWO_ONLINE '+JSON.stringify([await a.eval('window.__soulmoriOnline.tick'),await b.eval('window.__soulmoriOnline.tick')]));
    const aId=await a.eval('window.__soulmoriOnline.playerId');
    const bId=await b.eval('window.__soulmoriOnline.playerId');
    assert.notEqual(aId,bId);
    await until(()=>a.eval('window.__soulmoriOnline.checkpoint().players.length===2'),'Two players');
    const target=Math.max(await a.eval('window.__soulmoriOnline.tick'),await b.eval('window.__soulmoriOnline.tick'))+40;
    await Promise.all([a.eval('window.__soulmoriOnline.captureAt('+target+')'),b.eval('window.__soulmoriOnline.captureAt('+target+')')]);
    await a.send('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyD',key:'d',windowsVirtualKeyCode:68});
    await b.send('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyA',key:'a',windowsVirtualKeyCode:65});
    await delay(200);
    await a.send('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyD',key:'d',windowsVirtualKeyCode:68});
    await b.send('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyA',key:'a',windowsVirtualKeyCode:65});
    await until(async()=>Boolean(await a.eval('window.__soulmoriOnline.capturedCheckpoint'))&&Boolean(await b.eval('window.__soulmoriOnline.capturedCheckpoint')),'Confirmed checkpoint comparison timeout');
    const left=await a.eval('window.__soulmoriOnline.capturedCheckpoint');
    const right=await b.eval('window.__soulmoriOnline.capturedCheckpoint');
    assert.deepEqual(left,right);
    console.log('ONLINE_BROWSER_PASS '+JSON.stringify({tick:target,simTick:left.simTick,players:left.players.length,bossHp:left.boss.fields.hp}));
    const beforeRecovery=await a.eval('window.__soulmoriOnline.tick');
    await b.eval('window.__soulmoriOnline.suspend(); true');
    await until(()=>a.eval('window.__soulmoriOnline.checkpoint().units.some(u=>u.fields.offline===true)'),'Offline membership');
    await ready(b);
    assert.equal(await b.eval('window.__soulmoriOnline.playerId'),bId);
    const resumed=Math.max(await a.eval('window.__soulmoriOnline.tick'),await b.eval('window.__soulmoriOnline.tick'))+40;
    await Promise.all([a.eval('window.__soulmoriOnline.captureAt('+resumed+')'),b.eval('window.__soulmoriOnline.captureAt('+resumed+')')]);
    await until(async()=>Boolean(await a.eval('window.__soulmoriOnline.capturedCheckpoint'))&&Boolean(await b.eval('window.__soulmoriOnline.capturedCheckpoint')),'Recovery checkpoint comparison timeout');
    const recovered=await a.eval('window.__soulmoriOnline.capturedCheckpoint');
    assert.deepEqual(recovered,await b.eval('window.__soulmoriOnline.capturedCheckpoint'));
    assert(resumed>beforeRecovery);
    console.log('ONLINE_RECOVERY_PASS '+JSON.stringify({tick:resumed,players:recovered.players.length,bossHp:recovered.boss.fields.hp}));
    await b.eval('window.__soulmoriOnline.disconnect(); true');
    await until(()=>a.eval('window.__soulmoriOnline.checkpoint().players.length===1'),'Confirmed leave');
    console.log('ONLINE_LEAVE_PASS');
} catch(error) {
    console.error('ONLINE_BROWSER_FAIL',error.message,clients.map(c=>c.errors));
    for (const c of clients) console.log('CLIENT_DETAIL '+JSON.stringify(await c.eval("({ready:window.__soulmoriOnline?.ready,tick:window.__soulmoriOnline?.tick,lastClose:window.__soulmoriOnline?.lastClose,loading:document.getElementById('loading')?.textContent})").catch(()=>null)));
    throw error;
} finally {
    for(const record of clients){record.socket?.close();record.browser.kill();}
    await server.close();
    for(const record of clients){if(record.browser.exitCode===null)await once(record.browser,'exit').catch(()=>{});await rm(record.directory,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});}
}
