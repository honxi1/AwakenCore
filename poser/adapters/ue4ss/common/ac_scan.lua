local profile=require("ac_profile")
local bones=require("ac_bones")
local M={}
local object=require("ac_object")
local try,valid,same=object.try,object.valid,object.same
M.faceTag=profile.faceTag
function M.object(x)
    if x==nil then return end
    local live=try(function() return x:IsValid() end)
    if live==false then return end
    if live==true and try(function() return x:GetAddress() end) then return x end
    local obj=try(function() return x:get() end) or try(function() return x:Get() end)
    if valid(obj) then return obj end
end
-- UE4SS can expose TArray, Lua tables, return wrappers and borrowed elements.
function M.each(arr,fn)
    if not arr then return 0 end
    local list,seen={},{}
    local function collect(a,level)
        if not a or level>3 then return end
        local function add(x)
            local o=M.object(x)
            if o then
                local id=o:GetAddress()
                if not seen[id] then list[#list+1]=o;seen[id]=true end
            end
        end
        local n=try(function() return a:GetArrayNum() end)
        if type(n)=="number" then
            for i=1,n do add(try(function() return a[i] end)) end
            if #list>0 then return end
        end
        if try(function() return type(a.ForEach)=="function" end) then
            pcall(function() a:ForEach(function(_,x) add(x) end) end)
        end
        if type(a)=="table" then
            for k,x in pairs(a) do
                if k=="OutActors" or k=="ReturnValue" or k=="Children" or k=="OutComponents" or k=="OutChildActors" then
                    collect(x,level+1)
                else add(x) end
            end
        end
    end
    collect(arr,0)
    for _,o in ipairs(list) do fn(o) end
    return #list
end
-- GetFName dereferences the native address even when the Lua wrapper is
-- non-nil. A Lua pcall cannot recover from that access violation.
function M.name(o)
    if not valid(o) then return "" end
    return try(function() return o:GetFName():ToString() end) or ""
end
function M.className(x)
    if not valid(x) then return "" end
    return M.name(try(function() return x:GetClass() end))
end
local className=M.className
local npcClass=profile.npcClass
function M.live(a,p,ambient)
    if not valid(a) or same(a,p) or a.bHidden or a:IsActorBeingDestroyed() then return false,"隐藏或销毁" end
    if not same(a:GetWorld(),p:GetWorld()) then return false,"其他世界" end
    if try(function() return a:IsPlayerControlled() end) then return false,"玩家" end
    local hp=try(function() return profile.health(a) end)
    if hp and hp<=0 and not ambient then return false,"生命值" end
    return true
end
local function measure(actor,p,ambient)
    local ok,why=M.live(actor,p,ambient)
    if not ok then return nil,why end
    local a,b=actor:K2_GetActorLocation(),p:K2_GetActorLocation()
    local d=math.sqrt((a.X-b.X)^2+(a.Y-b.Y)^2+(a.Z-b.Z)^2)/100
    if d<=profile.range then return d end
    return nil,"距离"
end
local function missing(m,rig)
    for _,name in ipairs(rig.order) do
        if not rig.optional[name] and m:GetBoneIndex(FName(bones.name(name)))<0 then return name end
    end
end
local function visible(m)
    return valid(m) and not m.bHiddenInGame and m.bRenderInMainPass~=false and m:IsVisible()
end
local function body(actor,rig,hint)
    local best,why
    local function match(m)
        if not visible(m) or not valid(m:GetSkeletalMeshAsset()) then return end
        local miss=missing(m,rig)
        if not best or not miss then best,why=m,miss end
    end
    match(M.object(try(function() return actor.Mesh end)))
    if not best or why then match(hint) end
    if not best or why then
        local parts=try(function() return actor:K2_GetComponentsByClass(StaticFindObject("/Script/Engine.SkeletalMeshComponent")) end)
        M.each(parts,function(c)
            if (not best or why) and same(c:GetOwner(),actor) then match(c) end
        end)
    end
    return best,why
end
function M.collect(gs,p,rig,log)
    local s={gs=gs,player=p,cam=gs:GetPlayerCameraManager(p,0),index=1,list={},rig=rig}
    assert(valid(s.cam),"缺少游戏镜头")
    local seen,counts,sources={},{},{}
    local character=StaticFindObject("/Script/Engine.Character")
    local function count(k) counts[k]=(counts[k] or 0)+1 end
    local function add(a,source,hint)
        local id=a:GetAddress()
        if seen[id] or same(a,p) then return end
        local ok,row=pcall(function()
            local name=className(a)
            local ambient=npcClass(name) and true or false
            local d,why=measure(a,p,ambient)
            if not d then count(why);seen[id]=true;return end
            local mesh,miss=body(a,rig,hint)
            if not mesh then count("无可见身体");return end
            local asset=mesh:GetSkeletalMeshAsset()
            local label=profile.label(name)
            return {actor=a,mesh=mesh,asset=asset,dist=d,label=label,missing=miss,source=source,ambient=ambient}
        end)
        if ok and row then seen[id]=true;s.list[#s.list+1]=row
        elseif not ok then
            count("读取失败")
            if counts["读取失败"]<=3 then log("扫描跳过 "..source.." "..tostring(row)) end
        end
    end
    local function actors(source,a)
        local n=M.each(a,function(v) add(v,source) end)
        sources[#sources+1]=source.."="..n
    end
    for _,kind in ipairs({"Character","Pawn"}) do
        local cls=StaticFindObject("/Script/Engine."..kind)
        if valid(cls) then
            local results={}
            local ok,ret=pcall(function() return gs:GetAllActorsOfClass(p,cls,results) end)
            if ok then
                actors(kind,results)
                if ret then actors(kind.."返回",ret) end
            else log("扫描 "..kind.." "..tostring(ret)) end
        end
    end
    -- Some narrative NPCs are instantiated from game-specific blueprints.
    -- These lookups do not load assets or spawn missing actors.
    for _,cls in ipairs(profile.classes) do
        actors(cls,try(function() return FindAllOf(cls) end))
    end
    -- Follow the actual visible mesh back to its owner when the actor list
    -- or the default Mesh property omits a streamed NPC.
    local meshes=try(function() return FindAllOf("SkeletalMeshComponentBudgeted") end)
    local n=M.each(meshes,function(m)
        local a=try(function() return m:GetOwner() end)
        if not valid(a) or seen[a:GetAddress()] or same(a,p) then return end
        local name=className(a)
        if npcClass(name) or profile.isEnemy(name) or
           (valid(character) and try(function() return a:IsA(character) end)) then
            add(a,"Budgeted",m)
        end
    end)
    sources[#sources+1]="Budgeted="..n
    for k,v in pairs(counts) do sources[#sources+1]=k.."="..v end
    log("扫描来源与过滤 "..table.concat(sources," "))
    table.sort(s.list,function(a,b)
        if (a.missing==nil)~=(b.missing==nil) then return a.missing==nil end
        return a.dist<b.dist
    end)
    log(profile.range.." 米扫描，共 "..#s.list.." 个角色")
    for i,row in ipairs(s.list) do
        log(("%d  %s  %.1fm  %s  %s"):format(i,row.label,row.dist,row.missing and "缺 "..row.missing or "骨架匹配",row.source))
    end
    return s
end
local function current(s,p)
    assert(same(p,s.player),"玩家已更换")
    local row=s.list[s.index]
    if not row then return end
    local d=measure(row.actor,p,row.ambient)
    assert(d and visible(row.mesh) and same(row.mesh:GetSkeletalMeshAsset(),row.asset),
        "目标已离开或换装，按 F6 重新扫描")
    return row,d
end
function M.confirm(s,p)
    local row=current(s,p)
    assert(row,"附近没有可选角色")
    local reason=missing(row.mesh,s.rig)
    assert(not reason,"无法绑定该角色，缺少 "..tostring(reason))
    return row
end
function M.display(s,p,link,log,changed)
    local row,d=current(s,p)
    if not row then
        link.preview(0,0,0,0,0,0,profile.range.." 米内未找到可见角色")
        return
    end
    local label=row.label..(row.missing and ("   缺 "..row.missing) or "")
    if changed then log("扫描选中 "..label) end
    local pos=try(function() return row.mesh:GetSocketLocation(FName(bones.name("Head"))) end) or row.actor:K2_GetActorLocation()
    local cam=s.cam
    local eye=cam:GetCameraLocation()
    local r=cam:GetCameraRotation()
    local yaw,pitch=math.rad(r.Yaw),math.rad(r.Pitch)
    local x,y,z=pos.X-eye.X,pos.Y-eye.Y,pos.Z-eye.Z
    local flat=x*math.cos(yaw)+y*math.sin(yaw)
    local side=y*math.cos(yaw)-x*math.sin(yaw)
    local depth=flat*math.cos(pitch)+z*math.sin(pitch)
    local up=z*math.cos(pitch)-flat*math.sin(pitch)
    local k=depth>1 and .5/(depth*math.tan(math.rad(cam:GetFOVAngle()*.5))) or 0
    link.preview(s.index,#s.list,row.missing and 0 or 1,d,depth>1 and side*k or 10,up*k,label)
end
return M
