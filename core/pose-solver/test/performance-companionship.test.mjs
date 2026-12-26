import test from 'node:test';
import assert from 'node:assert/strict';
import {Companionship, companionship} from '../src/performance/companionship.mjs';

// Replay only the public scene fields the recognizer consumes. All positions
// are metres. Each sample represents a solver reply after its input batch.
function replay() {
  const sensor = new Companionship(), hits = [];
  let t = 0, last = null, origin;
  function step({part=null, x=0, y=0, state=part?'hold':'idle', mode='hold',
                 steps=0, drop=0, offer=null, outcome=null, dt=.05,
                 cancel=false, tap=false, rigid=false, recovery=null, zone}={}) {
    const commands = [];
    const side = part?.startsWith('right') ? -1 : 1;
    if (last && last !== part) commands.push(['release',tap]);
    if (part && last !== part) {
      commands.push(['grab',part]);
      origin = [side*.30,.86,.1];
    }
    const pose = {hips:[0,.93-drop,0], chest:[0,1.32-drop,0],
      leftShoulder:[.19,1.35,0], rightShoulder:[-.19,1.35,0]};
    const target = part && [origin[0]+x,origin[1]+y,.1];
    if (part && part.endsWith('Hand')) pose[part] = target;
    if (part && (x || y)) commands.push(['move',target]);
    const grip = part && {part,target,rigid,guidance:{mode}};
    const frame = {state:offer?'offer':state,steps,grip,pose,recovery};
    last = part;
    t += dt;
    const sample = {t,dt,frame,scene:{frame,offer,outcome},commands,
      interaction:{press:part?{origin,zone}:null},events:cancel?[{type:'cancel'}]:[]};
    const before = JSON.stringify(sample);
    const id = sensor.update(sample);
    assert.equal(JSON.stringify(sample),before,'observing must not change the scene or input');
    if (id) hits.push(id);
    else assert.equal(id,null);
  }
  const hand = (x=0,y=0,extra={}) => step({part:'leftHand',x,y,...extra});
  const offer = (phase, outcome=null) => step({offer:{id:1,part:'leftHand',phase,outcome}});
  return {step,hand,offer,hits};
}

test('companionship cues correspond to observed interaction traces', () => {
  const visited = new Set();
  function check(expected, play) {
    const r = replay();
    play(r);
    assert.deepEqual(r.hits,expected);
    for (const id of r.hits) visited.add(id);
  }
  for (const [part,event] of [['leftHand','offer-joined'],['rightHand','offer-switch']]) {
    check(['offer-await',event], ({offer,step}) => {
      offer('reach'); offer('wait'); offer('wait');
      step({part}); step({part,x:.065}); step({part,x:.09});
    });
  }
  check(['offer-await','offer-expired','offer-late'], ({offer,hand}) => {
    offer('wait'); offer('withdraw','timeout'); offer('withdraw','timeout');
    hand(); hand(.075);
  });
  check(['reclasp-hand','trade-grip'], ({step}) => {
    for (const part of ['leftHand','leftHand','rightHand']) {
      step({part}); step({part,x:.06}); step();
    }
  });

  check(['shake-hands'], ({hand}) => {
    hand(); for (const y of [.06,.14,.04,-.06,.13,.01,.14]) hand(0,y);
  });
  check(['loop-wrist'], ({hand}) => {
    for (let i=0;i<=24;i++) {
      const a = i*Math.PI/12;
      hand(.078*Math.sin(a),.078*(Math.cos(a)-1));
    }
  });
  check(['palm-raised'], ({hand}) => {hand(); hand(.1,.3); hand(.1,.53);});
  check(['cross-chest'], ({hand}) => {hand(); hand(-.18,.1); hand(-.37,.24);});
  check(['slack-return'], ({hand}) => {hand(); hand(.135); hand(.09); hand(.02);});
  check(['linked-elbow'], ({step}) => {
    step({part:'rightElbow'}); step({part:'rightElbow',x:-.15,y:.18});
  });
  check(['knees-yield'], ({step}) => {
    step({part:'hips'}); step({part:'hips',y:-.2,drop:.04}); step({part:'hips',y:-.2,drop:.13});
  });
  check(['guide-stance'], ({step}) => {
    step({part:'leftShoulder'});
    step({part:'leftShoulder',state:'walk',mode:'pulled',steps:1,x:.43});
  });

  const walk = (hand,x,steps,mode='together') => hand(x,0,{state:'walk',steps,mode});
  check(['walk-side-by-side','halt-together','walk-resume','double-back','release-settled'], ({hand,step}) => {
    hand(); walk(hand,.28,0); walk(hand,.5,1); walk(hand,.84,3);
    hand(.84,0,{steps:4}); walk(hand,1.14,4); walk(hand,1.48,5);
    walk(hand,1.38,5); walk(hand,1.22,6); walk(hand,1.05,7);
    hand(1.05,0,{steps:8}); step();
  });
  check(['sudden-tug','recover-pace','lose-pace','release-tension'], ({hand,step}) => {
    hand(); walk(hand,.53,0,'pulled'); walk(hand,.71,1,'pulled'); walk(hand,.94,2);
    walk(hand,1.46,4); walk(hand,2.15,5,'pulled'); step({state:'settle'});
  });
  check(['walk-side-by-side','release-walking'], ({hand,step}) => {
    hand(); walk(hand,.56,1); walk(hand,1.1,4); step({state:'settle'});
  });

  assert.deepEqual(visited,new Set(companionship.map(row=>row[0])));
  for (const [id,trigger,reaction] of companionship) {
    assert.match(id,/^[a-z]+(?:-[a-z]+)+$/);
    assert.ok(trigger && reaction);
  }
});

test('a quick tap is not an acceptance, cancellation cannot leave a remembered grip', () => {
  const {offer,step,hand,hits} = replay();
  offer('reach'); hand(); step({tap:true,outcome:'accepted'});
  hand(); hand(.08); step({cancel:true});
  hand(); hand(.07); step();
  for(let i=0;i<60;i++)step({outcome:'timeout'});
  hand(); hand(.07); step();
  assert.deepEqual(hits,[]);
});

test('standing still, small tremors and diagonal out-and-back motion are not gestures', () => {
  const {hand,hits} = replay();
  hand();
  for (let i=0;i<9;i++) hand(.001,i%2 ? .006 : -.006);
  for (const x of [.06,.13,.15,.09,.04,.01,0]) hand(x,x);
  assert.deepEqual(hits,[]);
});

test('loss of support, locking and recovery discard a pending walking release', () => {
  for(const end of [{state:'locked',rigid:true},{state:'stumble',recovery:{first:true}}]){
    const {hand,step,hits} = replay();
    hand(); hand(.48,0,{state:'walk',mode:'together',steps:1});
    hand(.5,0,end); step(); hand(); hand(.1);
    assert.deepEqual(hits,['walk-side-by-side']);
  }
});

test('a shared joint never makes a forearm, upper arm or thigh count as a different contact',()=>{
  const {offer,hand,step,hits}=replay();
  offer('reach');
  hand(0,0,{zone:'forearm'});
  // The first press fixes the site, even when subsequent samples no longer
  // carry a mesh hit and the wrist happens to follow the same path.
  hand(.13); hand(.01); hand(.51,0,{state:'walk',mode:'together',steps:1}); step();
  hand(0,0,{zone:'palm'}); hand(.1); step();
  step({part:'leftElbow',zone:'upperArm'}); step({part:'leftElbow',x:.13,y:.18}); step();
  step({part:'leftShoulder',zone:'upperArm'});
  step({part:'leftShoulder',state:'walk',steps:1,x:.43}); step();
  step({part:'leftKnee',zone:'thigh'}); step({part:'leftKnee',y:-.2,drop:.13}); step();
  assert.deepEqual(hits,[]);
  offer('reach'); hand(0,0,{zone:'palm'}); hand(.09); step();
  hand(0,0,{zone:'fingers'}); hand(.09);
  assert.deepEqual(hits,['offer-joined','reclasp-hand']);
});

test('tension outranks taking an offered hand and prevents a cheerful rebound or re-clasp',()=>{
  const {offer,hand,step,hits}=replay();
  offer('wait'); hand();
  hand(.58,0,{mode:'pulled'}); hand(.02,0,{mode:'pulled'});
  hand(.01,0,{mode:'pulled'}); step();
  hand(); hand(.08);
  assert.deepEqual(hits,['offer-await','sudden-tug','release-tension']);
});
