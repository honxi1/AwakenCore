import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {hello,createSession} from '../src/protocol.mjs';
import {bones,parents,createSolver} from '../src/index.mjs';

const tick = t=>({v:1,type:'tick',t});
const event = (seq,phase)=>({v:1,type:'grab',id:1,seq,t:(seq-1)/60,bone:'chest',phase,
  cancelled:false,target:[0,0,0],point:[0,0,0],source_to_world:[0,0,0,1]});
const run = (input,...flags)=>spawnSync(process.execPath,[
  fileURLToPath(new URL('../bin/local-solver.mjs',import.meta.url)), ...flags,
],{input,encoding:'utf8',timeout:10000});

test('v1 handshake returns detached metadata', () => {
  const info=hello();
  assert.equal(info.source,'AwakenCore');
  assert.equal(info.rate,60);
  assert.deepEqual(info.skeleton.bones,bones);
  assert.deepEqual(info.skeleton.parents,parents);
  info.skeleton.bones[0]='anotherName';
  assert.deepEqual(hello().skeleton.bones,bones);
  assert.equal(createSession({legacyHello:true}).hello().source,'npc-runtime');
});

test('queued grabs and batched ticks share deterministic ordered motion', () => {
  const session=createSession(), solver=createSolver();
  const start=event(1,'start'), move=event(2,'move'), end=event(3,'end');
  assert.equal(session.handle(start),null);
  start.target[0]=2;
  const f=session.handle({...tick(1/60),events:[move]});
  assert.deepEqual(f,{v:1,type:'pose',...solver.step({t:1/60,events:[event(1,'start'),move]})});
  assert.equal(f.held,'chest');
  assert.equal(session.handle(end),null);
  assert.equal(session.handle(tick(2/60)).state,'nod');
  session.close();
  assert.throws(()=>session.handle(tick(.5)),/closed/);
});

test('wire v1 requires typed messages, bounded queues and strictly increasing ticks', () => {
  const s=createSession();
  assert.throws(()=>s.handle({...tick(0),v:2}),/version/);
  assert.throws(()=>s.handle({...tick(0),events:[{...event(1,'start'),type:'hello'}]}),/tick/);
  for(let i=0;i<128;i++) s.handle(event(i+1,i ? 'move' : 'start'));
  assert.throws(()=>s.handle(event(129,'end')),/grab/);
  assert.throws(()=>s.handle({...tick(3),events:[event(129,'end')]}),/tick/);
  assert.equal(s.handle(tick(3)).held,'chest');
  assert.throws(()=>s.handle(tick(3)),/tick/);
});

test('pipe prints hello once plus exactly one pose per tick', () => {
  const frames=[tick(0),event(1,'start'),tick(.1),{...tick(.2),events:[event(2,'end')]}];
  const r=run(frames.map(x=>JSON.stringify(x)).join('\r\n')+'\r\n');
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,'');
  const [first,...poses]=r.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(first,hello());
  assert.deepEqual(poses.map(f=>f.seq),[0,1,2]);
  assert.deepEqual(poses.map(f=>f.held),[null,'chest',null]);
  assert.equal(poses[2].state,'nod');
  assert.ok(poses.every(f=>f.type==='pose' && f.rot.length===21 && f.v===1));
  assert.deepEqual(JSON.parse(run('','--legacy-hello').stdout),hello(true));
});

test('no input or credentials are echoed when the pipe is malformed', () => {
  for(const input of ['{"secret":"redacted"}', 'redacted\n','x'.repeat(65537)+'\n',
    Buffer.from([0xc3,0x28,10])]) {
    const r=run(input);
    assert.equal(r.status,1);
    assert.doesNotMatch(r.stdout+r.stderr,/redacted/);
    assert.match(r.stderr,/invalid input/);
    assert.deepEqual(JSON.parse(r.stdout),hello());
  }
});
