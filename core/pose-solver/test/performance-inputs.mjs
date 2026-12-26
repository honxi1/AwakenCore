// Shared JS / native ABI fixtures. These data-only samples must survive JSON.
import {standingFrame} from '../../examples/performance/frame.mjs';

export const zones={
  lips:'head',chin:'head',neck:'chest',collar:'chest',chest:'chest',belly:'hips',
  waist:'hips',back:'chest',hipBack:'hips',shoulder:'leftShoulder',upperArm:'leftShoulder',
  elbow:'leftElbow',forearm:'leftElbow',palm:'leftHand',fingers:'leftHand',
  thigh:'leftKnee',knee:'leftKnee',shin:'leftAnkle',boot:'leftAnkle'
};

export function stroke(n,zone,part=zones[zone],dy=0) {
  const now=n*1000/30,frame=standingFrame(n/30);
  const press={zone,part,since:0,caressTime:now,moved:true,x0:0,y0:0,
    x:Math.sin(n*.33)*5,y:dy,scale:200,side:1};
  if(zone==='palm'){
    frame.grip={part,wrist:true,target:frame.pose[part]};
    frame.state='hold';
  }
  return {v:1,op:'step',dt:1/30,now,frame,interaction:{press}};
}

// Exercise the old v1 wire values explicitly, apart from the default case.
export function legacyStroke(n,zone,touchStyle) {
  const input=stroke(n,zone);
  input.interaction.touchStyle=touchStyle;
  return input;
}

export function hoverHead(n,state) {
  const frame=standingFrame(n/30);
  frame.state=state;
  if(state!=='idle'){
    const part='leftHand',target=frame.pose[part];
    frame.anchors=[{part,target}];
    if(state==='suspended')frame.pose.rigid={part,target,weight:1,airborne:true};
  }
  return {v:1,op:'step',dt:1/30,frame,scene:{attention:{visible:true}},
    interaction:{hover:'head',cursor:{x:150,y:140},surface:{zone:'forehead'}},
    view:{scale:200,eyeCenter:[110,110],points:{head:[190,170]}}};
}
