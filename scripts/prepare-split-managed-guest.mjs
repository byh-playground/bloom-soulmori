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
await change('src/raid/start-projected-raid.js', (s) => {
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
    return c;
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
const peers=[];
globalThis.RTCPeerConnection=new Proxy(Native,{construct(target,args,newTarget){
  const pc=Reflect.construct(target,args,newTarget);peers.push(pc);return pc;
}});
let session = null, last = null, activeAt = null, activeEnd = null;
const rate=[], sends=new Map(), applies=[], depth=[], replayMs=[], queues=[];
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
    return pair?{state:pc.connectionState,local:candidate(pair.localCandidateId),remote:candidate(pair.remoteCandidateId),
      rttMs:Number.isFinite(pair.currentRoundTripTime)?pair.currentRoundTripTime*1e3:null}:null;
  }));
  const state={session,ready:window.__soulmoriWorkerView?.ready??false,room:last?.room??null,live:last?.live??null,
    activeSec:activeAt===null?0:Math.max(0,((activeEnd??last?.at??activeAt)-activeAt)/1e3),
    localDispatched:sends.size,localSimMs:summarize(applies),queue:summarize(queues),
    rollbackDepth:summarize(depth),rollbackWallMs:summarize(replayMs),rtc:rtc.filter(Boolean),exact:snapshots.slice(-4),
    renderer:'disabled',clock:'cloud device-local only'};
  box.textContent=JSON.stringify(state);
}
setInterval(()=>void refresh(),500);
`,
);
console.log('Prepared isolated static guest; route /qa/<nonce>/client/ with no-store.');
