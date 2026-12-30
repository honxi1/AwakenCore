// SPDX-License-Identifier: AGPL-3.0-only
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handContact,palmCapsule,surfaceProbes,wristSurface,bodyTargets,handPressure,combinedPressure,
  frontTargets,palmTarget,tipFrame,sweptTouch} from './hand-contact.mjs';

const head={zone:'hair',part:'head',radius:.145,center:[0,1.6,0]};
const arm={zone:'forearm',part:'rightElbow',radius:.049,center:[0,1.2,-.15],end:[0,1.2,.15],nearOnly:true};
const far=[1,1,1];
const sample=(tips,palm,tipRadii)=>({point:far,tips,palm,tipRadii});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,JSON.stringify({a,b}));
const pick=(s,t,prev,ms=42)=>handContact(s,[t],prev,'left',ms);

test('each fingertip has volume, retains its own identity and uses measured joint radii',()=>{
  for(const [i,source] of ['index','middle','ring','little','thumb'].entries()){
    const tips=[],radii=[];
    tips[i]=[0,1.6,.153];
    const {data}=pick(sample(tips),head);
    assert.deepEqual([data.source,data.zone,data.hand,data.since],[source,'hair','left',42]);
    close(data.depth,.001);
    assert.deepEqual(data.normal,[0,0,1]);
    assert.deepEqual(data.velocity,[0,0,0]);
    assert.deepEqual(data.point,[0,1.6,.145]);
    radii[i]=.004;
    assert.equal(pick(sample(tips,null,radii),head),undefined);
    radii[i]=.013;
    close(pick(sample(tips,null,radii),head).data.depth,.005);
  }
});

test('a palm lands between the knuckles, even when both finger tips and wrist are clear',()=>{
  const palm=palmCapsule([0,1.2,.22],[.035,1.2,.12],[-.035,1.2,.12]);
  close(palm.radius,.0231);
  const row=pick(sample([far,far],palm),{...head,center:[0,1.2,0]});
  assert.equal(row.data.source,'palm');
  close(row.data.depth,.0091);
  close(row.data.point[0],0);
  assert.equal(palmCapsule(null,far,far),null);
  assert.equal(palmCapsule(far,far,far),null);
  assert.equal(palmCapsule([0,0,0],far,[.95,1,1]),null);
  assert.equal(palmCapsule([0,0,0],[.04,0,.10],[NaN,0,.10]),null);
});

test('surface contact handles crossing, parallel, end and coincident capsules',()=>{
  const cases=[
    [[-.09,1.26,0],[.09,1.26,0],.009],
    [[0,1.26,-.09],[0,1.26,.09],.009],
    [[0,1.26,.16],[0,1.26,.21],.069-Math.hypot(.06,.01)],
    [[0,1.2,0],[0,1.2,0],.069],
  ];
  for(const [a,b,depth] of cases){
    const {data}=pick(sample([],{a,b,radius:.02}),arm);
    assert.equal(data.zone,'forearm');
    close(data.depth,depth);
    close(Math.hypot(...data.normal),1);
    assert.ok(data.point.every(Number.isFinite));
  }
  const outside={a:[0,1.2,.23],b:[0,1.2,.29],radius:.02};
  assert.equal(pick(sample([],{...outside}),arm),undefined);
});

test('finger switches, short boundary jitter and lost frames cannot generate a false swipe',()=>{
  const s=(x,z,i=0)=>{const tips=[];tips[i]=[x,1.6,z];return sample(tips);};
  const a=pick(s(0,.141),head);
  const b=pick(s(.004,.142),head,a,62);
  close(b.data.velocity[0],.2);close(b.data.velocity[2],.05);
  const c=pick(s(-.04,.136,2),head,b,82);
  assert.equal(c.data.source,'ring');assert.equal(c.data.since,42);
  assert.deepEqual(c.data.velocity,[0,0,0]);
  const edge=pick(s(0,.165,2),head,c,102);
  assert.equal(edge.data.depth,0);assert.equal(edge.data.since,42);
  assert.equal(pick(s(0,.165,2),head),undefined);
  assert.equal(pick(s(0,.172,2),head,edge,122),undefined);
  for(const ms of [61,420]){
    const t=pick(s(.002,.130),head,b,ms);
    assert.equal(t.data.since,ms);assert.deepEqual(t.data.velocity,[0,0,0]);
  }
  const jump=pick({...s(0,.139),point:[0,0,0]},head,b,82);
  assert.equal(jump.data.since,82);assert.deepEqual(jump.data.velocity,[0,0,0]);
});

test('menu, wrist, bad samples and broken arm geometry are never soft body targets',()=>{
  const s=sample([head.center]);
  for(const target of [{action:'reset'},{...head,part:'leftHand',zone:'palm'},
    {...head,part:'chest'},{...head,zone:'other'},{...head,radius:Infinity},
    {...head,center:[NaN,0,0]},{...arm,end:[0,2,0]}]){
    assert.equal(pick(s,target),undefined);
  }
  assert.equal(pick({point:[undefined,0,0]},head),undefined);
  assert.equal(pick(sample([[0,'1.6',0],[NaN,1.6,0]]),head),undefined);
  const open={point:head.center,tips:[far,undefined,undefined,undefined,far]};
  assert.equal(pick(open,head),undefined);
  assert.equal(pick({...open,tips:[],thumbTip:head.center},head).data.source,'thumb');
});

test('the side of a finger and the palm edge can touch a sleeve without a tip or grip hit',()=>{
  for(const source of ['middle','palm']){
    const s=sample([far,far]);
    s.surface=[{source,segment:7,origin:[-.03,1.258,0],axis:[.06,0,0],radius:.01}];
    const a=pick(s,arm);
    assert.equal(a.data.source,source);
    close(a.data.depth,.001);
    const b=pick({...s,surface:[{...s.surface[0],origin:[-.03,1.258,.01]}]},arm,a,62);
    close(b.data.velocity[2],.50);
    const c=pick({...s,surface:[{...s.surface[0],segment:8}]},arm,b,82);
    assert.deepEqual(c.data.velocity,[0,0,0]);
    assert.equal(c.data.since,42);
    assert.equal(c.data.segment,undefined);
    assert.equal(c.data.surface,undefined);
    const tracking={};
    assert.equal(handContact({...s,surface:[{...s.surface[0],origin:[-.03,1.279,0]}]},[arm],null,'right',42,tracking),undefined);
    close(tracking.armGap,.02);
  }
});

test('untracked joints, guessed palms and stretched segments cannot create a phantom grip',()=>{
  const vector=x=>({x,toArray(){return [this.x,0,0]},distanceToSquared(b){return (this.x-b.x)**2}});
  const link={a:vector(0),b:vector(.037),digit:0,r:.011};
  const surface=surfaceProbes([link,{...link,digit:null},{...link,digit:-1},
    {...link,b:vector(.30)},{...link,r:Infinity},{...link,b:vector(NaN)}],{});
  assert.deepEqual(surface.map(p=>p.source),['index']);
  link.a.x=.09;link.b.x=.15;
  assert.deepEqual(surface[0].origin,[0,0,0]);
  const target={center:[0,.13,0],end:[0,.04,0]};
  assert.ok(wristSurface({surface},target)<1);
  assert.ok(wristSurface({surface},{...target,end:[0,.06,0]})>1);
  assert.ok(wristSurface({surface},{...target,end:[0,-.23,0]})>1);
  assert.equal(wristSurface({},target),Infinity);
});

test('only the exposed sides, back and legs add body handles, including after a turn',()=>{
  for(const reverse of [1,-1]){
    const pose={hips:[0,1,0],chest:[0,1.39,0],leftHip:[.09*reverse,1,0],rightHip:[-.09*reverse,1,0],
      leftKnee:[.09*reverse,.55,0],leftAnkle:[.09*reverse,.1,0]};
    const list=bodyTargets({point:name=>pose[name]});
    assert.deepEqual(list.map(t=>t.zone),['waist','waist','back','thigh','shin']);
    const hit=(tip,point=tip)=>handContact({point,tips:[tip]},list,null,'left',100)?.target.zone;
    assert.equal(hit([0,1.32,-.132*reverse]),'back');
    assert.equal(hit([0,1.32,-.132*reverse],[0,1.32,.101*reverse]),undefined);
    for(const z of [.02,.06,.1,.14])assert.equal(hit([0,1.25,z*reverse]),undefined);
    for(const x of [-.14,.14])assert.equal(hit([x,1.16,0]),'waist');
    assert.equal(hit(pose.leftAnkle),undefined);
  }
  assert.deepEqual(bodyTargets({point:()=>[0,0,0]}),[]);
});

test('switching between grip and anatomical wrist never spends their offset as travel',()=>{
  for(const from of [true,false]){
    let previous,now=0;
    function step(mm,controller){
      const point=[0,0,-mm*.001],z=point[2]+(from?-.02:.02);
      const sample={controller,point,skeleton:{wrist:{point:[0,0,z]}}};
      const hit={target:arm,continuing:!!previous,data:{normal:[0,0,1],depth:.05}};
      hit.pressure=handPressure(sample,hit,previous,now+=14);
      previous=hit;
      return combinedPressure([hit]);
    }
    for(const mm of [0,10,20,30])assert.equal(step(mm,from),undefined);
    for(const mm of [30,30,40,50,60,70])assert.equal(step(mm,!from),undefined);
    assert.ok(step(80,!from)?.[2]<0);
  }
});

test('pressure measures wrist travel once, independent of curl, contact jitter and display fitting',()=>{
  for(const controller of [true,false]){
    let last,ms=0;
    const frame=(z,x=0,y=0,options={})=>{
      const wrist=[x,y,z],point=controller?wrist:[x,y,z+.07*Math.sin(ms)];
      const s={controller,point,skeleton:{wrist:{point:wrist}},...options};
      const c={target:arm,continuing:!!last,data:{depth:.01+z,normal:[0,0,-1]}};
      c.pressure=handPressure(s,c,last,ms+=16);last=c;
      return combinedPressure([c]);
    };
    for(let n=0;n<15;n++)assert.equal(frame(0),undefined);
    assert.equal(frame(.032),undefined);
    assert.ok(frame(.045)[2]>0);
    for(const z of [.045,.043,.045,.032,.045])assert.equal(frame(z),undefined);
    assert.equal(frame(.01),undefined);
    for(let n=0;n<20;n++)assert.equal(frame(.01,0,n*.012),undefined);
    for(const options of [{pressed:true},{gripping:true},{squeeze:.45},{trigger:.5}]){
      frame(0);frame(.03);assert.equal(frame(.055,0,0,options),undefined);
      assert.equal(frame(.07),undefined);
    }
    if(!controller){
      frame(0);frame(.03);
      assert.equal(frame(.055,0,0,{skeleton:{wrist:{estimated:true,point:[0,0,.055]}}}),undefined);
    }
  }
});

test('opposite pushes cancel and aligned hands share one bounded horizontal force',()=>{
  const press=dir=>({pressure:{dir,force:8}});
  const a=press([1,0,0]),b=press([-1,0,0]),c=press([0,0,1]);
  assert.equal(combinedPressure([a,b]),undefined);
  close(Math.hypot(...combinedPressure([a,a])),9.4);
  const [x,y,z]=combinedPressure([c,a]);
  close(y,0);close(x,z);close(Math.hypot(x,z),9.4);
});

test('an advancing wrist can transfer pressure from a finger to the palm but not through air',()=>{
  for(const mode of ['transfer','withdraw','stale','changed']){
    let previous;
    const tick=(now,z,depth,continuing=true)=>{
      const contact={target:arm,data:{depth,normal:[0,0,-1]},continuing};
      contact.pressure=handPressure({point:[0,0,z],controller:true},contact,previous,now);
      previous=contact;
      return combinedPressure([contact]);
    };
    tick(0,0,.01,false);tick(16,.03,.04);
    assert.ok(tick(32,.05,.05)[2]>0);
    for(let n=1;n<=4;n++)assert.equal(tick(32+n*16,mode==='withdraw'?.05-.006*n:.05+.005*n,0),undefined);
    const force=tick(mode==='stale'?154:112,.075,.003,mode!=='changed');
    if(mode==='transfer')close(force[2],11.5*.005/.016);
    else assert.equal(force,undefined,mode);
  }
});

test('collar, chest and belly follow the garment through a turn and reject approaches through the back',()=>{
  for(const angle of [0,Math.PI/2,Math.PI,-1.8]){
    const c=Math.cos(angle),s=Math.sin(angle);
    const at=(x,y,z)=>[.22+c*x+s*z,y,-.6+c*z-s*x];
    const pose={hips:at(0,1.04,0),chest:at(0,1.36,.02),neck:at(0,1.48,-.01),
      leftShoulder:at(.12,1.44,0),rightShoulder:at(-.12,1.44,0)};
    const list=frontTargets({point:k=>pose[k]});
    assert.deepEqual(list.map(t=>t.zone),['collar','chest','belly']);
    assert.ok(list.every(t=>t.nearOnly&&t.surfaceOnly&&t.passive));
    const hit=(tip,point=tip)=>handContact({point,tips:[tip]},list,null,'right',32)?.data;
    for(const [zone,y,z] of [['collar',1.41,.10],['chest',1.30,.14],['belly',1.17,.14]]){
      const t=hit(at(.035,y,z));
      assert.equal(t?.zone,zone);
      assert.equal(t.part,zone==='belly'?'hips':'chest');
      assert.ok(t.normal[0]*s+t.normal[2]*c>.9);
      assert.equal(hit(at(0,y,.21)),undefined);
      assert.equal(hit(at(0,y,-.01)),undefined);
      assert.equal(hit(at(0,y,z),at(0,y,-.12)),undefined);
    }
    pose.rightShoulder=pose.leftShoulder;
    assert.deepEqual(frontTargets({point:k=>pose[k]}),[]);
  }
  assert.deepEqual(frontTargets({point:()=>null}),[]);
});

test('the palm contact is narrower than the wrist selector and stops before the cuff',()=>{
  const wrist={part:'leftHand',zone:'palm',center:[0,1,0],end:[0,.88,0],radius:.105};
  const t=palmTarget(wrist);
  assert.equal(t.passive,true);
  const hit=p=>handContact({point:p,tips:[p]},[wrist,t],null,'right',0);
  assert.equal(hit([0,1,.02]),undefined);
  assert.equal(hit([0,.93,.06]),undefined);
  assert.equal(hit([0,.91,.033]).data.zone,'palm');
  for(const end of [null,[0,.6,0],[NaN,0,0],wrist.center])assert.equal(palmTarget({...wrist,end}),undefined);
});

test('a fast fingertip can brush a thin sleeve between successive frames, but cannot teleport or tap twice',()=>{
  const sample=x=>({point:[x,1.244,.16],tips:[[x,1.244,0]],controller:true});
  function sweep(a,b,dt=24){
    return sweptTouch(b,[arm],tipFrame(a,0),tipFrame(b,dt),'left',dt);
  }
  const a=sample(-.047),b=sample(.047);
  assert.equal(pick(a,arm),undefined);
  assert.equal(pick(b,arm),undefined);
  const tap=sweep(a,b);
  assert.equal(tap.swept,true);
  assert.equal(tap.data.zone,'forearm');
  assert.equal(tap.data.source,'index');
  assert.deepEqual(tap.data.velocity,[0,0,0]);
  assert.equal(sweep(sample(0),b),undefined);
  for(const dt of [-1,0,8,61,300])assert.equal(sweep(a,b,dt),undefined);
  for(const s of [{...b,pressed:true},{...b,squeeze:.65},{...b,tips:[null]},{...b,point:far},sample(.3)])
    assert.equal(sweep(a,s),undefined);
  const next=pick(sample(0),arm,tap,40);
  assert.equal(next.continuing,false);
  assert.equal(next.data.since,40);
});

test('a diagonal waist push keeps its original finger and pressure history next to the garment front',()=>{
  // Measured after walking 2.93 m and turning 26 degrees, mirrored for
  // the opposite side. The middle finger can already overlap the shirt.
  for(const sign of [1,-1]){
    const m=([x,y,z])=>[sign*x/1000,y/1000,z/1000];
    const side={part:'hips',zone:'waist',center:m([-43,1104,9]),end:m([-33,1222,16]),radius:.078,
      facing:[-sign,0,0],nearOnly:true,surfaceOnly:true};
    const front={...side,zone:'belly',center:m([-13,1167,44]),end:m([63,1170,44]),radius:.103,
      facing:[0,0,1],passive:true};
    const run=targets=>{
      let previous;
      return Array.from({length:16},(_,n)=>{
        const at=([x,y,z])=>m([x+3.15*(n-2),y,z-3.89*(n-2)]);
        const sample={controller:true,point:at([-141,1182,179]),
          tips:[[-86,1180,74],[-69,1159,81],[-64,1136,105],[-73,1122,131],[-183,1184,91]].map(at)};
        const c=handContact(sample,targets,previous,'right',n*16);
        if(c)c.pressure=handPressure(sample,c,previous,n*16);
        previous=c;
        return [c?.data.zone,c?.data.since,c?.data.source,c?.pressure?.force];
      });
    };
    const before=run([side]);
    assert.ok(before.some(s=>s[3]>0));
    assert.deepEqual(run([side,front]),before);
    assert.deepEqual(run([front,side]),before);
  }
});
