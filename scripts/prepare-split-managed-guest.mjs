import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Mutates only a caller-created disposable static clone. Never use on the working tree.
const [target, acknowledged] = process.argv.slice(2);
assert.ok(target && acknowledged === '--ephemeral-copy');
const root = resolve(target);
const change = async (file, run) => {
    const path = resolve(root, file);
    await writeFile(path, run((await readFile(path, 'utf8')).replaceAll('\r\n', '\n')));
};
function once(code, marker, replacement) {
    assert.ok(code.includes(marker), 'Missing QA source anchor: ' + marker.slice(0, 80));
    return code.replace(marker, replacement);
}
const scope = String.raw`/^\/qa\/[a-f0-9]{32,}\/client\/$/u.test(location.pathname)`;

await change('index.html', (s) =>
    once(s, '</head>', '<script type="module" src="./guest-qa.mjs"></script>\n</head>'),
);
await change('src/main.js', (s) =>
    once(
        s,
        'const healthUrl = localRelay || healthMeta?.content.trim();',
        `const healthUrl = ${scope} ? new URL('../health', location.href).href : localRelay || healthMeta?.content.trim();`,
    ),
);
const headlessGuest = `
import { ActionState, createDOMInput } from '../vendor/gamekit/input.js';
import { createRaidWorkerInput } from './raid-input.js';
import { createWindowRaidSocketBridge } from './relay/worker-raid-socket.js';
import { RAID_FRAME_BYTES } from './raid-worker-frame.js';

export async function startQaHeadlessGuest(options, createSimulationHost, workerUrls, init) {
    let host, bridge, ready=false, generation=0, phase=null;
    const pending=new Map();
    let nextRequest=0;
    const surface=document.createElement('div');
    surface.tabIndex=0;
    surface.setAttribute('role','application');
    surface.id='split-qa-control';
    surface.textContent='네트워크 검수 · WASD 이동 · Space 대시';
    Object.assign(surface.style,{position:'fixed',bottom:'1rem',left:'1rem',zIndex:2000000000,padding:'0.75rem'});
    document.body.append(surface);
    const loading=document.getElementById('loading');
    const actions=new ActionState();
    const controls=createDOMInput({target:surface,state:actions,touchAction:'none',keys:{
        KeyW:'up',ArrowUp:'up',KeyS:'down',ArrowDown:'down',KeyA:'left',ArrowLeft:'left',
        KeyD:'right',ArrowRight:'right',Space:'dash',
    }});
    function resetInputs(){controls.releaseAll();actions.consume();}
    const input=createRaidWorkerInput({actions,joystick:{x:0,y:0},isActive:()=>ready&&phase!=='eliminated',
        resetInputs,resonanceReady:()=>false,send:(packet)=>host?.send(packet)??false});
    let succeed,fail;
    const admitted=new Promise((ok,no)=>{succeed=ok;fail=no;});
    host=await createSimulationHost({...workerUrls, frameBytes:RAID_FRAME_BYTES, init:{...init, diagnostic:true,
        connection:{...init.connection,resumeCredentials:null,previousChannel:undefined}},
        onError:fail,
        onEvent(event){
            if(bridge?.receive(event))return;
            if(event.type==='status'){
                ready=event.ready;
                generation=event.generation;
                input.setAdmission({ready,generation});
                if(ready){loading.hidden=true;succeed();}
                if(event.failed)fail(Error(event.status));
            }
            if(event.type==='join-error')fail(Error(event.error));
            if(event.type==='split-qa-log')dispatchEvent(new CustomEvent('split-qa-log',{detail:event.event}));
            if(event.type==='checkpoint')pending.get(event.id)?.(event.state);
            if(event.type==='hud'&&event.player?.participant?.phase)phase=event.player.participant.phase;
        },
    });
    if(typeof options.onlineConfig.openBrowserRaidSocket!=='function')throw Error('Native browser RTC carrier unavailable');
    bridge=createWindowRaidSocketBridge(options.onlineConfig.openBrowserRaidSocket,(packet)=>host.send(packet));
    window.__soulmoriWorkerView={
        get ready(){return ready;},
        capture(tick){
            return new Promise((resolve)=>{
                const id=++nextRequest;
                const timer=setTimeout(()=>{pending.delete(id);resolve(null);},12000);
                pending.set(id,(state)=>{
                    clearTimeout(timer);pending.delete(id);
                    resolve(state ? {tick:state.simTick,state} : null);
                });
                if(!host.send({type:'checkpoint',id,tick}))pending.get(id)?.(null);
            });
        },
    };
    const visibility=()=>host.send({type:'visibility',hidden:document.hidden});
    const read=setInterval(()=>host.readFrame(()=>{}),50);
    function close() {
        clearInterval(read);
        document.removeEventListener('visibilitychange',visibility);
        window.removeEventListener('blur',resetInputs);
        input.dispose();
        controls.dispose?.();
        bridge?.close();
        void host.close();
    }
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('blur',resetInputs);
    window.addEventListener('pagehide',close,{once:true});
    visibility();
    host.send({type:'open'});
    try{await admitted;}catch(error){close();throw error;}
    surface.focus({preventScroll:true});
}
`;
await writeFile(resolve(root, 'src/raid/qa-headless-guest.js'), headlessGuest);
await change('src/raid/start-projected-raid.js', (s) => {
    s = once(
        s,
        'export async function startProjectedRaid(options, createSimulationHost, workerUrls) {',
        `export async function startProjectedRaid(options, createSimulationHost, workerUrls) {
            if (${scope}) {
                const {startQaHeadlessGuest}=await import('./qa-headless-guest.js');
                return startQaHeadlessGuest(options,createSimulationHost,workerUrls,workerInit(options));
            }`,
    );
    let next = once(
        s,
        "return params.get('debug') === '1' && ['127.0.0.1', 'localhost'].includes(location.hostname);",
        `return params.get('debug') === '1' && (${scope} || ['127.0.0.1', 'localhost'].includes(location.hostname));`,
    );
    next = once(
        next,
        'await stage.painting.warm();',
        `if (!(${scope})) await stage.painting.warm();`,
    );
    next = once(next, 'if (paint.accept(now))', `if (!(${scope}) && paint.accept(now))`);
    return next;
});
for (const file of [
    'raid-launch.js',
    'start-projected-raid.js',
    'raid-mount-network.js',
    'raid-online-lobby.js',
    'mount-raid.js',
]) {
    await change('src/raid/' + file, (s) =>
        s.replace(
            /await (prepareRaidOverlay|waitForGpu|prepareRaidGraphics)\(([^;\n]*)\);/gu,
            (_, call, args) => `if (!(${scope})) await ${call}(${args});`,
        ),
    );
}
await change('src/raid/raid-worker-runtime.js', (s) => {
    let c = once(
        s,
        'export function createSimulationRuntime(io, init) {',
        'export function createSimulationRuntime(io, init) {\n globalThis.__splitEmit = (event) => io.emit({type:"split-qa-log", event});',
    );
    const mark = 'if (visibility.hidden) effects.length = 0;';
    c = once(
        c,
        mark,
        mark +
            `
        const qaNow = performance.now();
        if(qaNow >= (globalThis.__splitSceneDue ?? 0)) {
            globalThis.__splitSceneDue = qaNow + 250;
            const room = world.dungeon.dungeon;
            globalThis.__splitEmit?.({kind:'room',room:room.roomKey,depth:room.depth,
                live:room.activeMobs,remaining:room.remaining,tick:online.tick,
                confirmed:online.confirmedTick, backlog:online.connection.confirmedBacklog,
                at:performance.timeOrigin+qaNow});
        }
    `,
    );
    return c;
});
await change('src/raid/raid-worker-debug.js', (s) =>
    once(
        s,
        "if (event.type === 'diagnostic') authorityClock = event.authorityClock;",
        "if (event.type === 'split-qa-log') dispatchEvent(new CustomEvent('split-qa-log',{detail:event.event}));\n        if (event.type === 'diagnostic') authorityClock = event.authorityClock;",
    ),
);
await change('src/raid/online-client.js', (s) => {
    const group = '#bootReplica(message) {';
    const port = 'socket: this.#socket,\n            group: message.group,';
    s = once(s, port, 'socket: {meshClock:true},\n            group: message.group,');
    let c = once(
        s,
        group,
        group +
            `
      globalThis.__splitEmit?.({kind:'session',player:this.#localId,group:message.group.id,epoch:message.group.epoch});
    `,
    );
    const marker = 'if (!this.#world.submitLocal(next, payload, this.#input.submit)) return false;';
    c = once(
        c,
        marker,
        `
      if(!this.#world.submitLocal(next,payload,(sequence,data,tick)=>{
         const accepted = this.#input.submit(sequence,data,tick);
         if(accepted)globalThis.__splitEmit?.({kind:'dispatch',sequence,tick,edge:data[2],at:performance.timeOrigin+performance.now()});
         return accepted;
      }))return false;
    `,
    );
    const received='if (this.#replica?.sealedThrough !== before) this.#lastTickReceivedAt = performance.now();';
    c=once(c,received,`
       if (this.#replica?.sealedThrough !== before) {
           this.#lastTickReceivedAt=performance.now();
           globalThis.__splitEmit?.({kind:'seal',tick:this.#replica.sealedThrough,at:performance.timeOrigin+this.#lastTickReceivedAt});
       }
    `);
    const confirmed='if (this.#world.confirmedBoundary > before && this.#confirmBoundary()) return count;';
    return once(c,confirmed,`
       if(this.#world.confirmedBoundary>before)globalThis.__splitEmit?.({kind:'confirm',tick:this.#world.confirmedBoundary,at:performance.timeOrigin+performance.now()});
       ${confirmed}
    `);
});
await change('src/raid/online-replica.js', (s) => {
    const marker = 'membership: membership.get(tick) ?? [],\n                });';
    let c = once(
        s,
        marker,
        marker +
            `
      const seen = globalThis.__splitApplied ??= new Set();
      for (const row of commands) {
           const key = row.playerId+':'+row.sequence;
           if(seen.has(key))continue;
           seen.add(key);
           if(row.playerId===localPlayerId)globalThis.__splitEmit?.({kind:'apply',sequence:row.sequence,tick,at:performance.timeOrigin+performance.now()});
      }
    `,
    );
    const event = 'onEvent(event) {';
    return once(
        c,
        event,
        event +
            `
      if(event.type==='rollback')globalThis.__splitReplayAt=performance.now();
      if(event.type==='reconciled')globalThis.__splitEmit?.({kind:'rollback',depth:event.target-event.from,
          ms:performance.now()-(globalThis.__splitReplayAt??performance.now()),at:performance.timeOrigin+performance.now()});
    `,
    );
});
await writeFile(
    resolve(root, 'guest-qa.mjs'),
    `
const ok = ${scope};
if(!ok)throw Error('Isolated Soulmori guest path required');
const box=document.createElement('pre');
box.id='split-qa-report';
box.setAttribute('aria-label','Soulmori private network QA');
Object.assign(box.style,{position:'fixed',top:'0',right:'0',zIndex:2147483647,pointerEvents:'none',font:'11px monospace',maxWidth:'45vw',maxHeight:'40vh',overflow:'hidden',color:'white',background:'rgba(0,0,0,.78)',whiteSpace:'pre-wrap'});
document.addEventListener('DOMContentLoaded',()=>document.body.append(box),{once:true});
if(document.body)document.body.append(box);
const Native=globalThis.RTCPeerConnection;
const peers=[], signalTrace=[], signalCounts=Object.create(null);
const note=(data)=>{
    if(signalTrace.length===24)signalTrace.shift();signalTrace.push(data);
    const key=[data.stage,data.type??data.state??data.code??'',data.signal??''].filter(Boolean).join(':');
    signalCounts[key]=(signalCounts[key]??0)+1;
};
const payloadType=(data)=>{
    if(typeof data!=='string')return {type:'binary'};
    try {
       const packet=JSON.parse(data), type=packet.type;
       const label=typeof type==='string'&&/^[a-z-]{1,45}$/.test(type)?type:'text';
       const signal=packet.message?.type;
       return ['offer','answer','ice'].includes(signal)?{type:label,signal,candidateCount:Array.isArray(packet.message.candidates)?packet.message.candidates.length:undefined}:{type:label};
    }catch{return {type:'text'};}
};
const WS=globalThis.WebSocket;
globalThis.WebSocket=new Proxy(WS,{construct(target,args,newTarget){
  const socket=Reflect.construct(target,args,newTarget);
  note({stage:'wss-created'});
  socket.addEventListener('open',()=>note({stage:'wss-open'}));
  socket.addEventListener('error',()=>note({stage:'wss-error'}));
  socket.addEventListener('close',({code})=>note({stage:'wss-close',code}));
  socket.addEventListener('message',({data})=>note({stage:'wss-received',...payloadType(data)}));
  const send=socket.send;
  socket.send=function(data){note({stage:'wss-sent',...payloadType(data)});return send.call(this,data);};
  return socket;
}});
globalThis.RTCPeerConnection=new Proxy(Native,{construct(target,args,newTarget){
  const pc=Reflect.construct(target,args,newTarget);peers.push(pc);
  note({stage:'rtc-created'});
  pc.addEventListener('iceconnectionstatechange',()=>note({stage:'ice-state',state:pc.iceConnectionState}));
  pc.addEventListener('icecandidate',({candidate})=>note({stage:'local-candidate',type:candidate?.type??'end',protocol:candidate?.protocol??null}));
  return pc;
}});
let session = null, last = null, activeAt = null, activeEnd = null;
const rttSeries=[], sends=new Map(), applies=[], depth=[], replayMs=[], queues=[], seals=[], confirms=[];
let firstNet=null,lastNet=null;
let snapshots=[], nextSnapshot=null, pending=false;
function ordered(value) {
    if(Array.isArray(value))return '['+value.map(ordered).join(',')+']';
    if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+ordered(value[k])).join(',')+'}';
    return JSON.stringify(value);
}
async function capture(boundary){
  if(pending||!window.__soulmoriWorkerView?.ready)return;
  pending=true;
  try{
    const row=await window.__soulmoriWorkerView.capture(boundary);
    if(row?.tick===boundary&&row.state){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ordered(row.state)));
      const hash=Array.from(new Uint8Array(digest),(value)=>value.toString(16).padStart(2,'0')).join('');
      snapshots.push({tick:boundary,hash,seats:row.state.players.length});
    }
  }finally{pending=false;}
}
addEventListener('split-qa-log',({detail:e})=>{
  if(e.kind==='session'){session={group:e.group,epoch:e.epoch}; return;}
  if(e.kind==='room'){
    const isFight=e.room===187&&e.live>0;
    if(activeAt!==null&&!isFight&&last?.room===187&&last.live>0&&activeEnd===null)activeEnd=last.at;
    last=e;
    if(isFight&&activeAt===null){activeAt=e.at;nextSnapshot=Math.ceil((e.confirmed+40)/120)*120;}
    if(isFight&&activeEnd===null){
       queues.push(e.backlog);
       if(e.confirmed>=nextSnapshot-40&&!pending){const at=nextSnapshot;nextSnapshot+=120;void capture(at);}
    }
    return;
  }
  if(activeAt===null||activeEnd!==null)return;
  if(e.kind==='dispatch')sends.set(e.sequence,e.at);
  if(e.kind==='apply'&&sends.has(e.sequence))applies.push(e.at-sends.get(e.sequence));
  if(e.kind==='rollback'){depth.push(e.depth);replayMs.push(e.ms);}
  if(e.kind==='seal')seals.push(e.at);
  if(e.kind==='confirm')confirms.push(e.at);
});
const summarize=(rows)=>{const a=rows.filter(Number.isFinite).toSorted((x,y)=>x-y);return{
  n:a.length,p50:a[Math.ceil(a.length*.50)-1]??null,p95:a[Math.ceil(a.length*.95)-1]??null,max:a.at(-1)??null
};};
async function refresh(){
  const rtc=await Promise.all(peers.map(async(pc)=>{
    const report=await pc.getStats(), rows=[...report.values()];
    const transport=rows.find(x=>x.type==='transport'&&x.selectedCandidatePairId);
    const pair=transport?report.get(transport.selectedCandidatePairId):rows.find(x=>x.type==='candidate-pair'&&x.nominated&&x.state==='succeeded');
    const candidate=(id)=>{const r=report.get(id);return r?{type:r.candidateType,protocol:r.protocol}:null;};
    const channels=rows.filter((row)=>row.type==='data-channel');
    const tally=(k)=>channels.reduce((n,row)=>n+(row[k]??0),0);
    return {
      state:pc.connectionState,gathering:pc.iceGatheringState,ice:pc.iceConnectionState,
      local:pair?candidate(pair.localCandidateId):null,remote:pair?candidate(pair.remoteCandidateId):null,
      candidateTypes:[...new Set(rows.filter(x=>['local-candidate','remote-candidate'].includes(x.type)).map(x=>x.type+':'+x.candidateType))],
      rttMs:Number.isFinite(pair?.currentRoundTripTime)?pair.currentRoundTripTime*1e3:null,
      appBytes:tally('bytesSent')+tally('bytesReceived'),
      appMessages:tally('messagesSent')+tally('messagesReceived'),
    };
  }));
  if(activeAt!==null&&activeEnd===null){
    const pos=rtc.find(row=>row.state==='connected'&&row.local);
    if(pos){
      lastNet={at:last.at,appBytes:pos.appBytes,appMessages:pos.appMessages};
      firstNet??=lastNet;
      if(Number.isFinite(pos.rttMs))rttSeries.push(pos.rttMs);
    }
  }
  const interval=(list)=>list.slice(1).map((at,i)=>at-list[i]);
  const networkSpan=lastNet&&firstNet?(lastNet.at-firstNet.at)/1000:0;
  const state={session,ready:window.__soulmoriWorkerView?.ready??false,room:last?.room??null,live:last?.live??null,
    activeSec:activeAt===null?0:Math.max(0,((activeEnd??last?.at??activeAt)-activeAt)/1e3),
    localDispatched:sends.size,localSimMs:summarize(applies),queue:summarize(queues),
    rollbackDepth:summarize(depth),rollbackWallMs:summarize(replayMs),rtc:rtc.filter(Boolean),exact:snapshots.slice(-4),
    sealReceiveGapMs:summarize(interval(seals)), confirmedApplyGapMs:summarize(interval(confirms)),
    rtcRttMs:summarize(rttSeries), rtcRttAdjacentDeltaMs:summarize(interval(rttSeries).map(Math.abs)),
    networkCounters:{activeSampleSec:networkSpan,bytesPerSec:networkSpan?(lastNet.appBytes-firstNet.appBytes)/networkSpan:null,
      messagesPerSec:networkSpan?(lastNet.appMessages-firstNet.appMessages)/networkSpan:null},
    signaling:signalTrace,signalCounts,renderer:'disabled',clock:'cloud device-local only'};
  box.textContent=JSON.stringify(state);
}
setInterval(()=>void refresh(),500);
`,
);
console.log('Prepared isolated static guest; route /qa/<nonce>/client/ with no-store.');
