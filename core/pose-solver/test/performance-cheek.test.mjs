import {strict as assert} from 'node:assert';
import test from 'node:test';
import {standingFrame} from '../../examples/performance/frame.mjs';
import {PerformanceDirector,validPerformance} from '../src/performance/director.mjs';

function contact(type,side=1,distance=0,previewed=false){
  return {zone:'cheek',type,side,delta:[side*distance,0,0],previewed};
}

function player(hz=60){
  const director=new PerformanceDirector();
  const sample=(request={},body=standingFrame())=>{
    assert.ok(validPerformance(request));
    return director.step(1/hz,request,body);
  };
  const events=(...events)=>sample({events});
  const play=(seconds,request)=>Array.from({length:Math.round(seconds*hz)},()=>sample(request));
  return {sample,events,play};
}

test('plain cheek events use world metres and leave input, pose and future responses independent',()=>{
  const app=player(),frame=standingFrame();
  const input={events:[contact('down'),contact('move',1,.07)]};
  const saved=structuredClone({frame,input});
  const first=app.sample(input,frame);
  assert.equal(first.phase,'pull');
  assert.deepEqual({frame,input},saved);
  assert.ok(first.delta[0]>0 && first.delta[0]<.020);
  first.delta[0]=100;
  first.look[0]=100;
  const next=app.sample({},frame);
  assert.ok(next.delta[0]>0 && next.delta[0]<.020 && next.look[0]<1);
  assert.ok(player().events(contact('down')).blink>player().events(contact('down',1,0,true)).blink);
});

test('light touches, held pressure without motion and cancellation never raise a hand',()=>{
  for(const [distance,release] of [[0,contact('up')],[.0299,contact('up')],[.09,{type:'cancel'}]]){
    const a=player();
    a.events(contact('down'),contact('move',1,distance));
    a.play(1.5);
    const after=[a.events(release),...a.play(3)];
    assert.ok(after.every(p=>!p?.reach && !p?.rub));
    assert.equal(after.at(-1),null);
    assert.equal(a.sample({hoverSide:1}),null);
  }
});

test('returning the pointer to the press point preserves peak travel and same-side rubbing',()=>{
  for(const side of [-1,1]){
    const a=player();
    a.events(contact('down',side),contact('move',side,.03));
    a.play(.4);
    a.events(contact('move',side,0));
    a.play(.4);
    const after=[a.events(contact('up',side)),...a.play(3)];
    assert.deepEqual([...new Set(after.map(x=>x?.phase))],['flinch','reach','rub','lower','lookBack',undefined]);
    const start=k=>after.findIndex(p=>p?.[k]>.12);
    assert.ok(start('focus')>=0 && start('focus')<start('reach') && start('reach')<start('rub'));
    for(const p of after.filter(p=>p?.rub)){
      assert.equal(p.side,side);
      assert.ok(p.reach>.9);
      assert.equal(Math.hypot(...p.delta),0);
    }
  }
});

test('approach memory stays with one character and one cheek, and comfort speeds recovery',()=>{
  const normal=player(),soothed=player(),other=player();
  for(const p of [normal,soothed]){
    p.events(contact('down',-1),contact('up',-1,.10));
    p.play(3.5);
    assert.equal(p.sample({hoverSide:1}),null);
  }
  assert.equal(other.sample({hoverSide:-1}),null);
  normal.play(3);
  assert.equal(soothed.play(2,{comfort:true}).at(-1).phase,'soothe');
  assert.equal(soothed.play(1)[0].phase,'exhale');
  assert.equal(soothed.play(1).at(-1),null);
  assert.equal(soothed.sample({hoverSide:-1}),null);
  const wary=normal.play(.2,{hoverSide:-1}).at(-1);
  assert.equal(wary.phase,'wary');
  assert.ok(wary.look[0]<0 && wary.yaw>0);
  normal.play(30);
  assert.equal(normal.sample({hoverSide:-1}),null);
});

test('support, grip, other owners and host interrupts permanently stop an ongoing reach',()=>{
  for(const blocked of [{state:'rise'},{recovery:{}},{grip:{part:'rightHand'}},{lift:{}},
    {pose:{leftSupport:true}},{pose:{rightBrace:true}},{pose:{offer:{}}},{pose:{rigid:{}}},
    {request:{interrupt:true}},{request:{blocked:true}},{request:{events:[{type:'cancel'}]}}]){
    const a=player();
    a.events(contact('down'),contact('up',1,.12));
    assert.ok(a.play(.9).at(-1).rub>0);
    const {request,pose,...fields}=blocked;
    const frame=Object.assign(standingFrame(),fields);
    Object.assign(frame.pose,pose);
    assert.equal(a.sample(request,frame),null);
    assert.ok(a.play(2).every(x=>x===null));
  }
});

test('world-frame hosts can reject malformed requests before stepping a character',()=>{
  const down=contact('down');
  for(const bad of [null,[],{blocked:1},{comfort:0},{hoverSide:2},{events:{}},{events:Array(129).fill(down)},
    ...[{...down,type:'drag'},{...down,zone:'hair'},{...down,side:0},{...down,previewed:1},
      {...down,delta:[0,0]},{...down,delta:[0,NaN,0]},{...down,delta:[0,0,-101]}].map(e=>({events:[down,e]}))])
    assert.equal(validPerformance(bad),false);
});

test('reach, blink and rubbing follow elapsed time at 30, 60 and 120 Hz',()=>{
  const traces=[30,60,120].map(hz=>{
    const a=player(hz);
    a.events(contact('down'),contact('move',1,.09));
    a.play(1-1/hz);
    const after=[a.events(contact('up',1,.09)),...a.play(3)];
    return [.1,.4,.9,1.2,1.8,2.1,2.5].map(t=>after[Math.round(t*hz)-1]);
  });
  for(const other of traces.slice(1)){
    for(const [i,ref] of traces[0].entries()){
      assert.equal(other[i].phase,ref.phase);
      for(const key of ['reach','rub','squint','blink','brow','pitch','yaw'])
        assert.ok(Math.abs(ref[key]-other[i][key])<1e-5,key);
    }
  }
});
