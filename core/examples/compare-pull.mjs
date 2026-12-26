// No renderer, camera or network. Give the same wrist the same displacement
// at two different speeds and inspect the resulting behavior.
import {createScene} from '../pose-solver/src/index.mjs';

function pull(seconds) {
  const scene=createScene();
  scene({v:1,op:'init',trial:true});
  const step=(...commands)=>scene({v:1,op:'step',dt:1/60,commands}).frame;
  for(let i=0;i<30;i++) step();
  const [x,y,z]=step(['grab','leftHand']).grip.target;
  const ticks=Math.round(seconds*60);
  let frame;
  for(let i=1;i<=ticks;i++) frame=step(['move',[x,y,z+1.5*i/ticks]]);
  step(['release',false]);
  return {
    seconds, mode:frame.grip?.guidance.mode ?? frame.state,
    steps:frame.steps, hipZ:frame.pose.hips[2].toFixed(2), tension:frame.tension.toFixed(2),
  };
}

console.table([pull(2),pull(.7)]);
