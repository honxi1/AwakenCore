import {createRecorder,summarize} from '../../pose-solver/src/research/index.mjs';

export const variants=[
  {id:'slow',label:'缓慢回牵',packets:138},
  {id:'fast',label:'快速回牵',packets:47},
  {id:'snap',label:'突然猛拉',packets:1},
];

// Keep the approach, travel distance, seed and total duration identical.
// The snap is a discontinuity stress test, not a measured human gesture.
export function recordPull(engine,{id,packets}){
  const recorder=createRecorder({scenario:'pull-reversal/'+id,engine,seed:42,performance:true});
  const step=(commands=[],mark)=>recorder.step({dt:1/60,commands},{mark});
  for(let i=0;i<30;i++)step();
  const [x,y,z]=step([['grab','leftHand']],'grab').display.frame.grip.target;
  for(let i=1;i<=120;i++)step([['move',[x,y,z+1.5*i/120]]]);
  for(let i=1;i<=packets;i++)step([['move',[x,y,z+1.5*(1-i/packets)]]],i===1?'reverse':undefined);
  step([['release',false]],'release');
  for(let i=152+packets;i<480;i++)step();
  return recorder.snapshot();
}

const round=x=>Math.round(x*1000)/1000;
const wristError=s=>Math.hypot(...s.pose.leftHand.map((v,i)=>v-s.grip.target[i]));
const held=s=>s.grip?.part==='leftHand'&&!s.grip.rigid;

// Scene-specific observations, deliberately separate from the engine.
// Root movement is measured on the original approach axis (+Z), in metres.
export function evaluatePull(take){
  const {ticks,hz}=take;
  const start=ticks.findIndex(t=>t.mark==='reverse');
  const end=ticks.findIndex(t=>t.mark==='release');
  const before=ticks[start-1]?.samples.at(-1);
  if(!before||end<=start||!held(before)||before.grip.guidance.mode!=='together'||
     before.velocity[2]<=0)throw new Error('Expected a forward walk together before reversal');
  const reverse=ticks.slice(start,end).flatMap(t=>t.samples);
  const lost=reverse.findIndex(s=>!held(s));
  const contact=lost<0?reverse:reverse.slice(0,lost);
  const after=ticks.slice(end).flatMap(t=>t.samples);
  const errors=contact.map(wristError).sort((a,b)=>a-b);
  const window=Math.round(.1*hz), rest=Math.round(.2*hz);
  let turnMs=null, settleMs=null, continued=0;
  for(let i=0;i<contact.length;i++){
    const p=contact[i].position[2];
    continued=Math.max(continued,p-before.position[2]);
    if(i+1<window||turnMs!==null)continue;
    const from=i+1-window;
    const origin=from===0?before:contact[from-1];
    if((p-origin.position[2])*hz/window<=-.09)turnMs=Math.round(from*1000/hz);
  }
  if(lost<0){
    let quiet=0;
    for(const [i,s] of after.entries()){
      quiet=s.state==='idle'&&!s.grip&&!s.recovery?quiet+1:0;
      if(quiet===rest){settleMs=Math.round((i+1-rest)*1000/hz);break;}
    }
  }
  return {...summarize(take),reverseAt:round(before.time),reverseSpeed:round(1.5*hz/reverse.length),
    lostGrip:lost>=0,turnMs,settleMs,forwardMm:contact.length?Math.round(continued*1000):null,
    wristP95mm:contact.length?Math.round(errors[Math.ceil(errors.length*.95)-1]*1000):null,
    stepsHeld:contact.length?contact.at(-1).steps-before.steps:null};
}
