// Only this entry point is compiled into the offline runtime. No I/O, worker or model provider.
import {createScene, createSolver, bones, parents} from '../pose-solver/src/index.mjs';
import {HandTween} from '../shared/hand-tween.mjs';

// Each VM belongs to either an actor or a scene. Only instantiate the
// selected API, so creating a scene doesn't build a second unused body.
let options, solver, scene, tween;
globalThis.boot = (travelRadius, shoulderSlope) => {
  options = {travelRadius, shoulderSlope, includePoints:true};
  return JSON.stringify({bones, parents});
};
globalThis.advance = input => {
  if (Object.hasOwn(input,'studio')) {
    scene ??= createScene();
    return JSON.stringify(scene(input.studio));
  }
  // Hand ownership, dwell and stale time are measured on raw captures.
  // Interpolate the held cursor separately at the host's render frequency.
  if (input.cursor) {
    const {start, sample, now, at} = input.cursor;
    tween ??= new HandTween();
    if (start) tween.clear();
    const p = tween.step(sample,now,true,at);
    return JSON.stringify(p ? [p.x,p.y] : null);
  }
  solver ??= createSolver(options);
  const {rot,root,expr,held,pet,gaze,focus,state,rigid,points,offer,feet,fall} = solver.step(input);
  const planted = feet ? Number(feet.leftDown) + 2*Number(feet.rightDown) : undefined;
  return JSON.stringify({rot,root,expr,held,pet,gaze,focus,state,rigid,points,offer,planted,fall});
};
