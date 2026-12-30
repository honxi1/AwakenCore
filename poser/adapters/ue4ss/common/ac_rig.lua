-- Component-space retargeting. Cache the component reference pose before applying
-- any frame. Quaternions are XYZW and multiplication is parent * child.
local M={}
local function v(x,y,z) return {X=x,Y=y,Z=z} end
local function add(a,b) return v(a.X+b.X,a.Y+b.Y,a.Z+b.Z) end
local function sub(a,b) return v(a.X-b.X,a.Y-b.Y,a.Z-b.Z) end
local function mul(a,t) return v(a.X*t,a.Y*t,a.Z*t) end
local function dot(a,b) return a.X*b.X+a.Y*b.Y+a.Z*b.Z end
local function cross(a,b) return v(a.Y*b.Z-a.Z*b.Y,a.Z*b.X-a.X*b.Z,a.X*b.Y-a.Y*b.X) end
local function length(a) return math.sqrt(dot(a,a)) end
local function unit(a) local n=length(a); assert(n>1e-5,"退化骨轴"); return mul(a,1/n) end
local function quat(x,y,z,w)
    local n=math.sqrt(x*x+y*y+z*z+w*w)
    assert(n>.00001 and n<1e5,"无效旋转")
    return {X=x/n,Y=y/n,Z=z/n,W=w/n}
end
local I=quat(0,0,0,1)
local function compose(a,b)
    local r=add(add(mul(a,b.W),mul(b,a.W)),cross(a,b))
    return quat(r.X,r.Y,r.Z,a.W*b.W-dot(a,b))
end
local function rotate(q,p)
    local t=mul(cross(q,p),2)
    return add(add(p,mul(t,q.W)),cross(q,t))
end
local function swing(a,b)
    a=unit(a); b=unit(b)
    local d=dot(a,b); assert(d>-.999,"骨轴相反")
    local c=cross(a,b)
    return quat(c.X,c.Y,c.Z,1+d)
end
local function mix(a,b,t)
    local k=(dot(a,b)+a.W*b.W<0) and -t or t
    local r=add(mul(a,1-t),mul(b,k))
    return quat(r.X,r.Y,r.Z,a.W*(1-t)+b.W*k)
end
local function copy(p) return v(p.X,p.Y,p.Z) end
local function copyq(q) return quat(q.X,q.Y,q.Z,q.W) end
function M.copyTransform(t)
    return {Rotation=copyq(t.Rotation),Translation=copy(t.Translation),Scale3D=copy(t.Scale3D)}
end
local function product(a,b) return v(a.X*b.X,a.Y*b.Y,a.Z*b.Z) end
-- Match a separate CopyPose component's actual Head bone to the solved Head.
-- Keep its own mesh, skin, eye materials and local facial animation intact.
function M.headWorld(body,head,localHead,scale)
    local wr=copyq(body.Rotation)
    local q=localHead.Rotation
    local result=compose(compose(wr,head.Rotation),quat(-q.X,-q.Y,-q.Z,q.W))
    local target=add(copy(body.Translation),rotate(wr,product(body.Scale3D,head.Translation)))
    return {Rotation=result,Scale3D=scale,
        Translation=sub(target,rotate(result,product(scale,localHead.Translation)))}
end
local bones=require("ac_bones")
local order,parents,points=bones.order,bones.parents,bones.points
M.order,M.orderPart,M.optional,M.name=order,points,bones.optional,bones.name
function M.bind(mesh)
    local r={ref={},keys={},correct={},pose={}}
    for _,name in ipairs(order) do
        local key=FName(bones.name(name))
        if mesh:GetBoneIndex(key)>=0 then
            r.keys[name]=key
            local t=mesh:GetBoneTransformByName(key,1)
            r.ref[name]={p=copy(t.Translation),q=copyq(t.Rotation),scale=copy(t.Scale3D)}
        else
            assert(M.optional[name],"缺少骨骼 "..name)
            -- Collapse optional chain links to their parent, without writing
            -- a second transform into the same physical bone.
            r.ref[name]=r.ref[parents[name]]
        end
        r.pose[name]=r.ref[name].p
    end
    local function dir(a,b) return sub(r.ref[b].p,r.ref[a].p) end
    local left=dir("thigh_r","thigh_l")
    r.left=unit(v(left.X,left.Y,0))
    r.up=v(0,0,1); r.front=cross(r.up,r.left)
    r.anchor=r.ref.Pelvis.p
    local leg=length(dir("thigh_l","calf_l"))+length(dir("calf_l","foot_l"))
    assert(leg>35 and leg<250,"骨架单位或比例异常")
    r.cm=leg/.86
    for _,s in ipairs({"_l","_r"}) do
        local side=mul(r.left,s=="_l" and 1 or -1)
        r.correct["upperarm"..s]=swing(dir("upperarm"..s,"lowerarm"..s),side)
        r.correct["lowerarm"..s]=swing(dir("lowerarm"..s,"hand"..s),side)
        r.correct["hand"..s]=r.correct["lowerarm"..s]
        r.correct["thigh"..s]=swing(dir("thigh"..s,"calf"..s),v(0,0,-1))
        r.correct["calf"..s]=swing(dir("calf"..s,"foot"..s),v(0,0,-1))
    end
    return r
end
local function fromSolver(r,x,y,z)
    return add(add(mul(r.left,x),mul(r.up,y)),mul(r.front,z))
end
function M.solve(r,p)
    local rotations={}
    local hierarchy={0,1,2,3,4,3,6,7,8,1,10,11,12,3,14,15,16,1,18,19,20}
    for i=1,21 do
        local k=10+(i-1)*4
        -- The anatomical axes form a reflection. Quaternion axes are axial vectors.
        local a=fromSolver(r,-p[k],-p[k+1],-p[k+2])
        rotations[i]=compose(rotations[hierarchy[i]] or I,quat(a.X,a.Y,a.Z,p[k+3]))
    end
    local d={Pelvis=rotations[1],spine_01=mix(rotations[1],rotations[2],.5),
             spine_02=rotations[2],spine_03=mix(rotations[2],rotations[3],.33),
             spine_04=mix(rotations[2],rotations[3],.67),spine_05=rotations[3],
             neck_01=rotations[4],neck_02=mix(rotations[4],rotations[5],.5),Head=rotations[5]}
    if not r.keys.spine_05 then
        d.spine_04=rotations[3]
        if not r.keys.spine_04 then d.spine_03=rotations[3] end
    end
    for n,s in ipairs({"_l","_r"}) do
        for j,b in ipairs({"clavicle","upperarm","lowerarm","hand","thigh","calf","foot","ball"}) do
            d[b..s]=rotations[5+(n-1)*8+j]
        end
    end
    local t={}
    for _,name in ipairs(order) do
        local parent=parents[name]; local base=r.ref[name]
        d[name]=compose(d[name],r.correct[name] or I)
        if parent then
            r.pose[name]=add(r.pose[parent],rotate(d[parent],sub(base.p,r.ref[parent].p)))
        else
            r.pose[name]=add(r.anchor,mul(fromSolver(r,p[7],p[8],p[9]),r.cm))
        end
        t[name]={Translation=r.pose[name],Rotation=compose(d[name],base.q),Scale3D=base.scale}
    end
    if p[5]==1 and p[6]~=0 then
        local dz
        for n,name in ipairs({"foot_l","foot_r"}) do
            if p[6] & (1<<(n-1))~=0 then
                dz=math.max(dz or -math.huge,r.ref[name].p.Z-r.pose[name].Z)
            end
        end
        if dz then
            for _,name in ipairs(order) do r.pose[name].Z=r.pose[name].Z+dz end
        end
    end
    return t
end
function M.apply(r,mesh,t)
    for _,name in ipairs(order) do
        if r.keys[name] then mesh:SetBoneTransformByName(r.keys[name],t[name],1) end
    end
end
-- Use camera-relative coordinates to keep precision in large UE worlds.
function M.frame(r,world,cam)
    local rot=copyq(world.Rotation)
    local scale=world.Scale3D.X
    assert(scale>.01 and math.abs(scale-world.Scale3D.Y)<.01 and math.abs(scale-world.Scale3D.Z)<.01)
    local axes={rotate(rot,r.left),rotate(rot,r.up),rotate(rot,mul(r.front,-1))}
    local fov=cam:GetFOVAngle()
    assert(fov>5 and fov<170,"相机视角异常")
    local data={fov}
    local function push(d,amount)
        for _,axis in ipairs(axes) do data[#data+1]=dot(d,axis)*amount end
    end
    local center=add(copy(world.Translation),rotate(rot,mul(r.anchor,scale)))
    push(sub(copy(cam:GetCameraLocation()),center),1/(scale*r.cm))
    local a=cam:GetCameraRotation()
    local y,b,c=math.rad(a.Yaw),math.rad(a.Pitch),math.rad(a.Roll)
    local cy,sy,cb,sb,cc,sc=math.cos(y),math.sin(y),math.cos(b),math.sin(b),math.cos(c),math.sin(c)
    push(v(sc*sb*cy-cc*sy,sc*sb*sy+cc*cy,-sc*cb),1)
    push(v(-cc*sb*cy-sc*sy,-cc*sb*sy+sc*cy,cc*cb),1)
    push(v(cb*cy,cb*sy,sb),1)
    for _,name in ipairs(points) do push(rotate(rot,sub(r.pose[name],r.anchor)),1/r.cm) end
    return data
end
return M
