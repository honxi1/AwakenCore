-- Render-only parts of the selected actor. Never enumerate foreign attachments
-- unless their immediate parent is the selected native character mesh.
local scan=require("ac_scan")
local rig=require("ac_rig")
local M={}
local profile=require("ac_profile")
local cpt=require("ac_components")
local try,valid,same=cpt.try,cpt.valid,cpt.same
local parent,socket,undo=cpt.parent,cpt.socket,cpt.undo
local children,leader=cpt.children,cpt.leader
local nameOf=scan.name
local cloth=require("ac_cloth")
local gear=profile.gear
local bindCloth,bindGrooms=cloth.bind,cloth.bindGrooms
local function attach(s,c,tag)
    if not same(parent(c),s.mesh) or same(c,s.proxy) then return false end
    local n,key=socket(c)
    if key=="" or key=="none" or not s.proxy:DoesSocketExist(n) then return false end
    local owner=c:GetOwner()
    if not valid(owner) then return false end
    local prior=try(function() return rig.copyTransform(c:GetRelativeTransform()) end)
    local ok=c:K2_AttachToComponent(s.proxy,n,0,0,0,false)
    if not ok then s.log("挂接失败 "..tag.." "..key); return false end
    local id=c:GetAddress()
    local saved=s.attachments[id]
    if saved and same(saved.part,c) and same(saved.owner,owner) then
        saved.key,saved.socket,saved.prior=key,n,prior
        return false
    end
    saved={part=c,owner=owner,key=key,socket=n,prior=prior}
    s.attachments[id]=saved
    undo(s,function()
        if not valid(c) or not valid(s.mesh) or not same(c:GetOwner(),owner) or not same(parent(c),s.proxy) then return end
        local now,current=socket(c)
        local slot=current==saved.key and saved.socket or now
        if c:K2_AttachToComponent(s.mesh,slot,0,0,0,false) and current==saved.key and saved.prior then
            c:K2_SetRelativeTransform(saved.prior,false,{},true)
        end
    end)
    s.log("挂件跟随 "..tag.." -> "..key)
    return true
end

local function equipment(s,c)
    if not valid(c) or same(c,s.proxy) or not same(parent(c),s.mesh) then return end
    local owner=try(function() return c:GetOwner() end)
    if not valid(owner) then return end
    local _,key=socket(c)
    local label=nameOf(c)
    if same(owner,s.pawn) then
        if not gear(label.." "..key) or not try(function() return c:IsA(s.meshClass) end) then return end
    else
        local isRoot=same(try(function() return owner:K2_GetRootComponent() end),c)
        if not isRoot then return end
        local match=(valid(s.gearClass) and try(function() return owner:IsA(s.gearClass) end))
            or (profile.isGearOwner and try(function() return profile.isGearOwner(owner) end)) or gear(nameOf(owner))
        if not match then return end
        label=nameOf(owner).."/"..label
    end
    if attach(s,c,label) then s.gearCount=s.gearCount+1 end
end

-- CopyPose and LeaderPose are both common on face meshes. A separate visual
-- receives the same spine/neck/head matrices as the body even when the game
-- refreshes its native animation or the old leader every tick.
local function addReplica(s,c,asset,tag,garment)
    local visual=s.clone(c,asset)
    local keys={}
    for _,name in ipairs(garment and rig.order or {"Pelvis","spine_01","spine_02","spine_03","spine_04","spine_05","neck_01","neck_02","Head"}) do
        local key=s.rig.keys[name]
        if key and visual:GetBoneIndex(key)>=0 then keys[#keys+1]={name,key} end
    end
    assert(#keys>0 and (garment or keys[#keys][1]=="Head"),"分件副本网格缺少对应骨骼")
    visual:CopyPoseFromSkeletalComponent(c)
    s.replicas[#s.replicas+1]={part=c,asset=asset,visual=visual,keys=keys,tag=tag}
    s.log((garment and "衣料姿势同步 " or "头脸姿势同步 ")..tag.." "..nameOf(asset).." 骨骼="..#keys)
end

-- Groom binding validates a real SkeletalMeshComponent. Preserve the original
-- parent and all binding assets. Drive that parent's full face skeleton
-- from its poseable copy, rather than attaching groom strands to a proxy.
function M.bind(s)
    local seen={}
    s.faces={};s.replicas={};s.attachments={};s.cloths={};s.gearCount=0;s.groomCount=0;s.frames=0
    local clothClass=s.boss and StaticFindObject("/Script/ChaosClothAssetEngine.ChaosClothComponent") or nil
    local function isCloth(c)
        return valid(clothClass) and try(function() return c:IsA(clothClass) end)
    end
    s.meshClass=StaticFindObject("/Script/Engine.MeshComponent")
    s.gearClass=StaticFindObject(profile.gearClass)
    local function follow(c,tag,known)
        c=scan.object(c)
        if not c or same(c,s.mesh) or same(c,s.proxy) or seen[c:GetAddress()] then return end
        local owner=try(function() return c:GetOwner() end)
        if not same(owner,s.pawn) then return end
        seen[c:GetAddress()]=true
        if isCloth(c) then
            bindCloth(s,c,tag)
            return
        end
        local asset=try(function() return c:GetSkeletalMeshAsset() end)
        -- An unequipped appearance slot may exist with a null mesh handle.
        -- Non-skeletal attachments without this method still use the socket path.
        if asset~=nil and not valid(asset) then return end
        local driver=leader(c)
        local hasHead=try(function() return c:GetBoneIndex(s.rig.keys.Head)>=0 end)
        local label=tag.." "..nameOf(c).." "..nameOf(asset)
        local head=scan.faceTag(label) or (hasHead and try(function()
            return c:GetBoneIndex(FName(profile.faceRoot))>=0 and c:GetBoneIndex(FName(rig.name("thigh_l")))<0
        end))
        local visible=not c.bHiddenInGame and c.bRenderInMainPass~=false and try(function() return c:IsVisible() end)
        if valid(asset) or head then
            s.log(("分件 %s 可见=%s 头骨=%s 跟随源=%s"):format(label,tostring(visible),tostring(hasHead),nameOf(driver)))
        end
        local garment=s.liveCloth and visible and valid(asset) and same(driver,s.mesh)
            and (label:lower():find("cloth",1,true) or label:lower():find("skirt",1,true))
            and not scan.faceTag(label) and c:GetBoneIndex(s.rig.keys.Pelvis)>=0
        if (garment or (head and visible and hasHead and valid(asset))) and c.bRenderInMainPass==true then
            addReplica(s,c,asset,tag,garment)
            seen[s.replicas[#s.replicas].visual:GetAddress()]=true
        elseif same(driver,s.mesh) then
            undo(s,function()
                if valid(c) and valid(s.mesh) and same(leader(c),s.proxy) then
                    c:SetLeaderPoseComponent(s.mesh,true,false)
                end
            end)
            c:SetLeaderPoseComponent(s.proxy,true,false)
            s.log("骨架跟随 "..tag)
        elseif head and visible and hasHead and not valid(driver) then
            local p=parent(c)
            if not p then return end
            local initial=rig.copyTransform(c:GetRelativeTransform())
            local world=rig.copyTransform(c:K2_GetComponentToWorld())
            undo(s,function()
                if valid(c) and same(parent(c),p) then c:K2_SetRelativeTransform(initial,false,{},true) end
            end)
            s.faces[#s.faces+1]={part=c,parent=p,scale=world.Scale3D}
            s.log("头部挂件补偿 "..tag)
        elseif (known or head) and not gear(label) then
            attach(s,c,tag)
        end
    end
    profile.appearance(s,follow,try,valid)
    if valid(clothClass) then
        local cloths=try(function() return s.pawn:K2_GetComponentsByClass(clothClass) end)
        scan.each(cloths,function(c) follow(c,nameOf(c),false) end)
    end
    local components=try(function()
        return s.pawn:K2_GetComponentsByClass(StaticFindObject("/Script/Engine.SkeletalMeshComponent"))
    end)
    local count=scan.each(components,function(c) follow(c,nameOf(c),false) end)
    if #s.faces==0 and #s.replicas==0 then
        -- Also cover budgeted components omitted by the actor's exposed array.
        local extra=try(function() return FindAllOf("SkeletalMeshComponentBudgeted") end)
        scan.each(extra,function(c)
            if not seen[c:GetAddress()] and same(try(function() return c:GetOwner() end),s.pawn) then
                follow(c,nameOf(c),false)
            end
        end)
    end
    children(s.mesh,function(c)
        if not same(c,s.proxy) then
            if isCloth(c) or scan.faceTag(nameOf(c)) or try(function() return valid(c:GetSkeletalMeshAsset()) end) then
                follow(c,nameOf(c),false)
            end
            equipment(s,c)
        end
    end)
    -- Some UE4SS builds only expose the actor-level attachment list.
    local attached={}
    local ret=try(function() return s.pawn:GetAttachedActors(attached,true,false) end)
    local function inspect(a)
        local root=try(function() return a:K2_GetRootComponent() end)
        if valid(root) then equipment(s,root) end
    end
    scan.each(attached,inspect)
    if ret then scan.each(ret,inspect) end
    if s.liveCloth and #s.replicas>0 then bindGrooms(s) end
    s.log(("角色分件=%d 姿势副本=%d 补偿=%d 装备=%d 布料=%d"):format(count,#s.replicas,#s.faces,s.gearCount,#s.cloths))
end

function M.apply(s,t,world)
    for _,r in ipairs(s.replicas) do
        assert(valid(r.visual) and valid(r.part) and same(r.part:GetSkeletalMeshAsset(),r.asset),"头脸分件已切换")
        for _,pair in ipairs(r.keys) do r.visual:SetBoneTransformByName(pair[2],t[pair[1]],1) end
        if r.groom then
            assert(same(leader(r.part),r.visual),"发丝的头模姿势源已切换")
        elseif not r.shown then
            r.visual:SetHiddenInGame(false,false)
            s.suppress(r.part)
            r.shown=true
        elseif r.part.bRenderInMainPass then
            r.part:SetRenderInMainPass(false)
        end
    end
    for _,face in ipairs(s.faces) do
        local c=face.part
        if valid(c) and same(parent(c),face.parent) then
            local localHead=rig.copyTransform(c:GetSocketTransform(s.rig.keys.Head,2))
            c:K2_SetWorldTransform(rig.headWorld(world,t.Head,localHead,face.scale),false,{},true)
        end
    end
    s.frames=s.frames+1
    if s.frames%4==0 then
        for _,refresh in ipairs(s.cloths) do refresh() end
    end
    if s.frames%12==0 then children(s.mesh,function(c) equipment(s,c) end) end
end
return M
