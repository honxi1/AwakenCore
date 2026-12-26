import {createPerformance} from '../../pose-solver/src/performance/index.mjs';
import {standingFrame} from './frame.mjs';

const perform=createPerformance();
for(let tick=0;tick<90;tick++){
  // Replace this fixture with a fresh post-animation pose for the current tick.
  const frame=standingFrame(tick/60);
  const interaction=tick===0 ? {tap:{part:'hips',zone:'waist',since:0}} : {};
  const display=perform({v:1,op:'step',frame,dt:1/60,interaction});
  if(display.error)throw new Error(display.error);
  if(display.cue || tick%15===0){
    const delta=display.pose.leftElbow[0]-frame.pose.leftElbow[0];
    console.log(frame.time.toFixed(2)+' s',display.cue??'…',
      'left elbow ΔX',Math.round(delta*1000)+' mm',
      'brow surprise',(display.weights.BRW_Surprised??0).toFixed(2));
  }
}
