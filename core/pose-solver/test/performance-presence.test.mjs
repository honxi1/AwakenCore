import test from 'node:test';
import assert from 'node:assert/strict';
import {Presence,presence} from '../src/performance/presence.mjs';

function play() {
  const detector=new Presence();
  const found=new Set(), hits=[];
  const step=(t,props={})=>{
    const {zone,hover,x=0,y=0,state='idle',ev,action,activity,scale=160,press,grip,event,center=[0,0]}=props;
    const s={t,dt:.05,now:t*1000,action,events:ev?[{type:ev,x,y,now:t*1000}]:[],
      view:{scale,project:()=>center},frame:{state,grip},scene:{attention:{event,partner:{activity}}},
      interaction:{hover,press,cursor:hover?{x,y}:null,surface:zone?{zone}:null,active:!!press}};
    const id=detector.update(s,props.pauseIdle);
    if(id){found.add(id);hits.push([id,s.presencePart]);}
    return id;
  };
  const rest=(start,seconds,activity)=>{
    for(let n=1;n<=seconds*20;n++)step(start+.05*n,{activity});
  };
  return {step,rest,found,hits};
}

const cheek={hover:'head',zone:'cheek'}, hair={hover:'head',zone:'hair'};
const collar={hover:'chest',zone:'collar'},waist={hover:'hips',zone:'waist'};
const right={hover:'rightHand',zone:'palm'},left={hover:'leftHand',zone:'fingers'};
const hand={part:'rightHand',zone:'palm',since:0};
const wrist={part:'rightHand',wrist:true,guidance:{mode:'hold'}};

test('desktop controls react once, after a meaningful size change or accepted command',()=>{
  const {step,found}=play();
  step(0,{action:'greet',state:'wave'});
  step(1,{ev:'suspend'});
  step(2,{ev:'recall',action:'reset'});
  step(3,{scale:168});step(3.4,{scale:168});
  assert.ok(!found.has('rescale'));
  step(4,{scale:200});step(4.25,{scale:216});step(4.7,{scale:216});
  step(5,{ev:'placed'});step(6,{ev:'shaken'});
  assert.equal(step(7,{action:'nod',state:'walk'}),null);
  step(8,{action:'nod',state:'nod'});
  assert.deepEqual(found,new Set(presence.slice(0,7).map(row=>row[0])));
});

test('pointer travel, a deliberate pause, withdrawal and a loop have distinct cues',()=>{
  const {step,found,hits}=play();
  step(0,{...cheek,x:14,ev:'move'});step(.2,{...cheek,ev:'move'});step(.6,cheek);
  step(.8,{ev:'leave',x:30});
  step(2,{...hair,x:9,ev:'move'});step(2.1,{...hair,x:20,ev:'move'});step(2.75,{...hair,x:20});
  step(4,{hover:'leftAnkle',zone:'boot',y:246,ev:'move'});step(4.5,{...cheek,ev:'move'});
  step(6,{...collar,y:40,ev:'move'});
  step(6.35,{hover:'chest',zone:'belly',y:85,ev:'move'});
  step(6.6,{...waist,y:106,ev:'move'});
  step(8,{...left,x:55,ev:'move'});step(8.4,{...right,x:-50,ev:'move'});step(8.6,{ev:'leave',x:-70});
  step(10,{...right,x:-48,ev:'move'});step(10.6,{ev:'leave',x:-62});step(10.95);
  assert.deepEqual(hits.at(-1),['near-miss','rightHand']);
  for(let i=0;i<3;i++){
    step(13+.4*i,{...cheek,x:10,ev:'move'});
    step(13.2+.4*i,{ev:'leave',x:28});
  }
  for(let i=0;i<20;i++){
    const a=i*Math.PI/9;
    step(16+.06*i,{...collar,x:11*Math.cos(a),y:11*Math.sin(a),ev:'move'});
  }
  step(18,{ev:'leave',x:34});
  step(19,{...waist,x:14,ev:'move'});step(19.25,{...waist,ev:'move'});step(21.2,waist);
  assert.deepEqual(found,new Set(presence.slice(7,16).map(row=>row[0])));
});

test('crossing a hair edge inside the head hover cannot count as hide and seek',()=>{
  const {step,hits}=play();
  let n=0;
  const move=x=>step(n++/60,{hover:'head',zone:Math.abs(x)<=24?'hair':undefined,
    scale:208,ev:'move',x,y:-10});
  for(const x of [34,24,10,-8,-24,-34,-24,-10,8,24,34,24])move(x);
  assert.deepEqual(hits,[]);
  // Leaving the entire head and returning through its outer margin still counts.
  for(let i=0;i<2;i++){
    step(n++/60,{scale:208,ev:'move',x:60,y:-10});
    move(34);move(24);
  }
  assert.deepEqual(hits.map(([id])=>id),['hide-seek']);
});

test('a parked pointer and moving mesh cannot invent a path, an approach or an exit',()=>{
  const {step,hits}=play();
  step(0,{...right,ev:'move'});step(.55,{ev:'leave'});
  for(let i=0;i<4;i++){
    step(1+.38*i,{...cheek,ev:'move'});step(1.18+.38*i,{ev:'leave'});
  }
  for(let i=0;i<52;i++){
    const a=i*Math.PI/9;
    step(3+.05*i,{...collar,ev:'move',center:[12*Math.cos(a),12*Math.sin(a)]});
  }
  step(6,{hover:'leftAnkle',zone:'boot',ev:'move'});step(6.25,{...cheek,ev:'move'});step(6.8,cheek);
  step(7,{...collar,ev:'move'});step(7.2,{...waist,ev:'move'});
  assert.deepEqual(hits,[]);
});

test('forearm mapped to a wrist does not count as reaching for a hand',()=>{
  const {step,hits}=play();
  step(0,{...left,x:50,ev:'move'});
  step(.3,{...right,x:-50,ev:'move',zone:'forearm'});
  step(.95,{ev:'leave',x:-70});step(1.3);
  step(2,{state:'hold',grip:wrist,press:{...hand,zone:'forearm'}});
  for(let n=0;n<60;n++)step(2+.05*n);
  assert.deepEqual(hits,[]);
});

test('rest remembers one completed action and which wrist was held',()=>{
  const {step,rest,found,hits}=play();
  const walking={...wrist,guidance:{mode:'together'}};
  for(let i=0;i<42;i++)step(.05*i,{state:'walk',grip:walking,press:hand});
  rest(2.1,3);
  step(6,{press:{part:'head',zone:'hair',since:5600,moved:true,stroke:{time:6000}}});rest(6,3);
  step(10,{state:'rise'});rest(10,3);
  step(14,{state:'hold',grip:wrist,press:hand});rest(14,3);
  assert.deepEqual(found,new Set(['breather','fix-hair','sleeve']));
  assert.deepEqual(hits.at(-1),['sleeve','rightHand']);
});

test('interruption, a tug and a stale event do not leave a queued sleeve gesture',()=>{
  for(const interruption of [
    {state:'hold',grip:{...wrist,guidance:{mode:'pulled'}},press:hand},
    {state:'walk',grip:wrist,press:hand},
    {ev:'down',press:{part:'head',zone:'chin'}},
    {ev:'cancel'},{ev:'suspend'},{ev:'placed'},{...cheek,ev:'move'}
  ]){
    const {step,rest,found}=play();
    step(1,{state:'hold',grip:wrist,press:hand});
    step(1.1,interruption);
    if(interruption.grip)step(1.2,{state:'hold',grip:wrist,press:hand});
    rest(1.2,4);
    assert.ok(!found.has('sleeve'));
  }
  const {step,rest,hits}=play();
  step(1,{state:'rise'});
  for(let n=0;n<100;n++)step(1+.05*n,{event:{part:'chest'}});
  rest(6,4);
  assert.deepEqual(hits,[]);
});

test('large idle gestures wait for the SDK to lower its hand and cannot interrupt one another',()=>{
  const {step,rest,found,hits}=play();
  for(let j=0;j<4;j++){
    const start=16*j;
    rest(start,6,'attend');
    rest(start+6,1.5,'check_hand');
    assert.equal(hits.length,[1,1,2,3][j]);
    rest(start+7.5,2.95,'attend');
    assert.equal(hits.length,[1,1,2,3][j],'rest after lowering the hand');
    rest(start+10.45,j===3?1.95:5.55,'attend');
  }
  step(60.45,{...cheek,x:15,ev:'move',pauseIdle:true});
  assert.equal(step(60.55,{...cheek,x:5,ev:'move',pauseIdle:true}),'wake');
  assert.deepEqual(found,new Set(['palm-study','think','stretch','yawn','wake']));
});
