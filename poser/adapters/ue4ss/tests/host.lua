-- Run from this directory under Lua 5.4. No game process or native plugin.
package.path="../common/?.lua;"..package.path
package.loaded.ac_profile={name="Sample",bridge="sample",range=10,releaseRange=12}
package.loaded.ac_link={}
package.loaded.UEHelpers={}
FName=function(x) return x end
local session=require("ac_session")
local rig=require("ac_rig")
local object=require("ac_object")
local buttons={}
Key={F5=5,F6=6,F7=7,F8=8,F9=9,F10=10}
function RegisterKeyBind(k,cb) buttons[k]=cb end
function LoopInGameThreadWithDelay(ms,cb) assert(ms>0);cb() end
session.start(".")
for i=5,10 do assert(type(buttons[i])=="function") end
assert(not object.valid({IsValid=function()error("stale")end}))
local function v(x,y,z) return {X=x,Y=y,Z=z} end
local function tf(p) return {Translation=p,Rotation={X=0,Y=0,Z=0,W=1},Scale3D=v(1,1,1)} end
local positions={}
for i,id in ipairs(rig.order) do positions[id]=v(0,0,90+i) end
for _,s in ipairs({1,-1}) do
    local side=s==1 and "_l" or "_r"
    for i,id in ipairs({"thigh","calf","foot"}) do positions[id..side]=v(0,s*10,90-43*(i-1)) end
    for i,id in ipairs({"upperarm","lowerarm","hand"}) do positions[id..side]=v(0,s*25*i,135) end
end
local mesh={}
function mesh:GetBoneIndex(k) return positions[k] and 1 or -1 end
function mesh:GetBoneTransformByName(k) return tf(positions[k]) end
local written={}
function mesh:SetBoneTransformByName(k,t,space)
    assert(space==1 and math.abs(t.Translation.Z-positions[k].Z)<1e-5)
    assert(not written[k]);written[k]=true
end
local cam={GetFOVAngle=function()return 70 end,GetCameraLocation=function()return v(200,0,100) end,
           GetCameraRotation=function()return {Yaw=180,Pitch=0,Roll=0} end}
for _,count in ipairs({25,20}) do
    if count==20 then for name in pairs(rig.optional) do positions[name]=nil end end
    written={}
    local r=rig.bind(mesh)
    local data=rig.frame(r,tf(v(0,0,0)),cam)
    assert(#data==52 and data[1]==70)
    local pose={}
    for i=1,93 do pose[i]=0 end
    for i=1,21 do pose[9+i*4]=1 end
    rig.apply(r,mesh,rig.solve(r,pose))
    local n=0;for k in pairs(written) do n=n+1 end;assert(n==count)
end
positions.hand_l=nil
assert(not pcall(rig.bind,mesh))
print("PASS session, stale object, 25/20 bones, camera frame, pose round trip and missing wrist")
