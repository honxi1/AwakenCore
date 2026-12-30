local scan=require("ac_scan")
local rig=require("ac_rig")
local cpt=require("ac_components")
local try,valid,same=cpt.try,cpt.valid,cpt.same
local parent,socket,undo=cpt.parent,cpt.socket,cpt.undo
local children,leader,keepUpdating=cpt.children,cpt.leader,cpt.keepUpdating
local nameOf=scan.name
local function checkPose(s,c,tag)
    local result={}
    for _,bone in ipairs({"Pelvis","Head","thigh_l","thigh_r"}) do
        local key=s.rig.keys[bone]
        if key and c:GetBoneIndex(key)>=0 then
            local a,b=c:GetSocketLocation(key),s.proxy:GetSocketLocation(key)
            local d=math.sqrt((a.X-b.X)^2+(a.Y-b.Y)^2+(a.Z-b.Z)^2)
            result[#result+1]=("%s=%.2f"):format(bone,d)
        end
    end
    s.log(("布料检查 %s 物理=%s 暂停=%s 更新=%s 骨骼偏差cm %s"):format(tag,
        tostring(c:IsSimulationEnabled()),tostring(c:IsSimulationSuspended()),
        tostring(c:IsComponentTickEnabled()),table.concat(result," ")))
end

-- Chaos reads both its parent pose and the owner's delta time. Keep the
-- native asset, colliders, simulation and weight, including hair panels.
local function liveCloth(s,c,asset,label)
    local original=parent(c)
    local _,slot=socket(c)
    local move=same(original,s.mesh) and (slot=="" or slot=="none")
    local initial=move and rig.copyTransform(c:GetRelativeTransform())
    local tickPose=c.bFollowerShouldTickPose==true
    local suspended=c.bSuspendSimulation==true
    local function owned() return valid(c) and same(c:GetOwner(),s.pawn) end
    local function connect()
        if move and same(parent(c),s.mesh) then
            assert(c:K2_AttachToComponent(s.proxy,FName("None"),0,0,0,false),"布料挂接失败 "..label)
        end
        if not same(leader(c),s.proxy) then c:SetLeaderPoseComponent(s.proxy,true,false) end
        assert(same(leader(c),s.proxy),"布料姿势源未切换 "..label)
        c:ForceNextUpdateTeleportAndReset()
    end
    keepUpdating(s,c)
    undo(s,function()
        if not owned() then return end
        local ours=same(leader(c),s.proxy)
        if move and valid(original) and same(parent(c),s.proxy) then
            if c:K2_AttachToComponent(original,FName("None"),0,0,0,false) then
                c:K2_SetRelativeTransform(initial,false,{},true)
            end
        end
        if valid(s.mesh) and (same(leader(c),s.proxy) or (ours and same(leader(c),s.mesh) and tickPose)) then
            c:SetLeaderPoseComponent(s.mesh,true,tickPose)
        end
        if same(c:GetSkinnedAsset(),asset) then
            if suspended and c.bSuspendSimulation==false then c:SuspendSimulation() end
            if not suspended and same(leader(c),s.mesh) then c:ForceNextUpdateTeleportAndReset() end
        end
    end)
    connect()
    if suspended then c:ResumeSimulation() end
    s.cloths[#s.cloths+1]=function()
        if not owned() or not same(c:GetSkinnedAsset(),asset) then return end
        local p=parent(c)
        if move and not same(p,s.mesh) and not same(p,s.proxy) then return end
        local driver=leader(c)
        if not same(driver,s.proxy) and not same(driver,s.mesh) then return end
        if same(driver,s.mesh) or (move and same(p,s.mesh)) then connect() end
        if s.frames==32 or s.frames==184 then
            local ok,err=pcall(checkPose,s,c,label)
            if not ok then s.log("布料检查跳过 "..tostring(err)) end
        end
    end
    s.log("动态布料 "..label.." 物理权重="..tostring(c.BlendWeight))
end

-- A frozen NPC can keep the last Chaos particle positions even after a
-- leader swap. Use the skinned pose for clothing until interaction ends.
local function bindCloth(s,c,tag)
    local asset=try(function() return c:GetSkinnedAsset() end)
    if not valid(asset) or not same(leader(c),s.mesh) then return end
    local label=tag.." "..nameOf(asset)
    if s.liveCloth then return liveCloth(s,c,asset,label) end
    local weight=not label:lower():find("hair",1,true) and c.BlendWeight
    local skin=type(weight)=="number" and weight>0
    local function owned()
        return valid(c) and same(c:GetOwner(),s.pawn)
    end
    undo(s,function()
        if not owned() then return end
        local driver=leader(c)
        local ours=same(driver,s.proxy)
        if ours and valid(s.mesh) then c:SetLeaderPoseComponent(s.mesh,true,false) end
        if skin and c.BlendWeight==0 then
            c.BlendWeight=weight
            if (ours or same(driver,s.mesh)) and same(c:GetSkinnedAsset(),asset)
                and not c.bSuspendSimulation and c.bEnableSimulation~=false then
                c:ForceNextUpdateTeleportAndReset()
            end
        end
    end)
    c:SetLeaderPoseComponent(s.proxy,true,false)
    if skin then c.BlendWeight=0 end
    s.cloths[#s.cloths+1]=function()
        if not owned() or not same(c:GetSkinnedAsset(),asset) then return end
        local driver=leader(c)
        if same(driver,s.mesh) then c:SetLeaderPoseComponent(s.proxy,true,false)
        elseif not same(driver,s.proxy) then return end
        if skin and c.BlendWeight~=0 then c.BlendWeight=0 end
    end
    s.log("布料跟随 "..label..(skin and " 互动时使用骨骼姿势" or " 保留原权重"))
end

local function bindGrooms(s)
    local cls=StaticFindObject("/Script/HairStrandsCore.GroomComponent")
    if not valid(cls) then return end
    local parents={}
    scan.each(s.pawn:K2_GetComponentsByClass(cls),function(g)
        local p=parent(g)
        if p and same(g:GetOwner(),s.pawn) then
            local id=p:GetAddress()
            parents[id]=(parents[id] or 0)+1
        end
    end)
    for _,r in ipairs(s.replicas) do
        local c,visual=r.part,r.visual
        local n=parents[c:GetAddress()]
        if n then
            local previous=leader(c)
            local tick=c.bFollowerShouldTickPose==true
            local dependents={}
            children(c,function(child)
                if same(leader(child),c) and same(child:GetOwner(),s.pawn) then
                    dependents[#dependents+1]={part=child,tick=child.bFollowerShouldTickPose==true}
                end
            end)
            keepUpdating(s,c)
            keepUpdating(s,visual)
            undo(s,function()
                if not valid(c) or not same(c:GetOwner(),s.pawn) then return end
                if same(leader(c),visual) then c:SetLeaderPoseComponent(valid(previous) and previous or nil,true,tick) end
                for _,v in ipairs(dependents) do
                    if valid(v.part) and same(leader(v.part),visual) then v.part:SetLeaderPoseComponent(c,true,v.tick) end
                end
            end)
            c:SetLeaderPoseComponent(visual,true,false)
            assert(same(leader(c),visual),"发丝绑定的头模未切换姿势")
            r.groom=true
            s.groomCount=s.groomCount+n
            s.log("发丝保留原头模绑定 "..r.tag.." 数量="..n)
        end
    end
end

return {bind=bindCloth,bindGrooms=bindGrooms}
