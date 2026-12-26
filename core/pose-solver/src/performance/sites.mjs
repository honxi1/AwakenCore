export const onHand = (part,zone) => part?.endsWith('Hand') &&
  (zone==null || zone==='palm' || zone==='fingers');
export const canPet = hit => hit?.part==='head' && (!hit.zone || hit.zone==='hair' || hit.zone==='forehead');
export const pokeSite = hit => canPet(hit) || (hit?.part?.endsWith('Shoulder') &&
  (hit.zone==null || hit.zone==='shoulder'));
const limb = hit => hit.part.match(/^(left|right)/)?.[0];
export const sameSite = (a,b) => !!a && !!b && (a.zone ?? a.part)===(b.zone ?? b.part) &&
  (a.zone!=='cheek' || a.side===b.side) &&
  (a.part===b.part || (!!a.zone && limb(a)===limb(b)));
