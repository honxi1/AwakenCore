local profile=require("ac_profile")
local helpers=require("UEHelpers")
local rig=require("ac_rig")
local link=require("ac_link")
local freezeTarget=require("ac_freeze")
local scan=require("ac_scan")
local parts=require("ac_parts")
local M={}
function M.start(dir)
    local bridge=dir.."/../Runtime/"..profile.bridge
    local identity={Rotation={X=0,Y=0,Z=0,W=1},Translation={X=0,Y=0,Z=0},Scale3D={X=1,Y=1,Z=1}}
    local current,frozen,selection
    local function log(m) print("["..profile.name.."] "..tostring(m).."\n") end
    local object=require("ac_object")
    local try,valid,same=object.try,object.valid,object.same
    local function need(o,name) assert(valid(o),name); return o end
    local function undo(s,fn) s.undo[#s.undo+1]=fn end
    local function stop(msg)
        local s=current
        current=nil
        if not s then return end
        link.close()
        for i=#s.undo,1,-1 do
            local ok,e=pcall(s.undo[i])
            if not ok then log("恢复异常 "..tostring(e)) end
        end
        log(msg or "已退出")
    end
    local function resetAll(msg)
        if selection then selection=nil;link.close() end
        local f=frozen
        frozen=nil
        stop()
        if f then freezeTarget.release(f,log) end
        if msg then log(msg) end
    end
    local function guard(fn)
        local ok,err=pcall(fn)
        if not ok then resetAll(err) end
    end
    local function getPlayer(gs)
        local gi=need(helpers.GetGameInstance(),"游戏实例尚未加载")
        local p=need(gs:GetPlayerCharacter(gi,0),"请先进入可操作场景")
        assert(p:IsPlayerControlled() and p:IsLocallyControlled() and not p.bHidden,"主角不可用")
        assert(not gs:IsGamePaused(p),"暂停时不可用")
        local hp=try(function() return profile.health(p) end)
        assert(not hp or hp>0,"角色已倒下")
        return p
    end
    local function freeze()
        if frozen then resetAll("已解除目标冻结"); return end
        if current then stop() end
        local gs=need(StaticFindObject("/Script/Engine.Default__GameplayStatics"),"缺少 GameplayStatics")
        local player=getPlayer(gs)
        local pc=need(player:GetController(),"找不到玩家控制器")
        assert(not pc.bShowMouseCursor and not try(function() return pc:IsInCinematicMode() end),"请退出菜单或演出")
        local picked
        if selection then
            picked=scan.confirm(selection,player)
            selection=nil; link.close()
        end
        frozen={player=player,gs=gs,restore={},log=log,scanned=picked~=nil}
        local class=freezeTarget.acquire(frozen,picked)
        log("已冻结 "..class.." | F8 鼠标互动 | F10 解除")
    end
    local function cycle()
        if frozen or current then resetAll() end
        local gs=need(StaticFindObject("/Script/Engine.Default__GameplayStatics"),"缺少 GameplayStatics")
        local p=getPlayer(gs)
        if not selection or #selection.list==0 then
            selection=scan.collect(gs,p,rig,log)
            link.open(bridge)
        else
            selection.index=selection.index%math.max(1,#selection.list)+1
        end
        scan.display(selection,p,link,log,true)
    end
    local function displayMesh(s,source,asset)
        local cls=need(StaticFindObject("/Script/Engine.PoseableMeshComponent"),"缺少 PoseableMeshComponent")
        local c=need(s.pawn:AddComponentByClass(cls,true,identity,false),"创建显示组件失败")
        undo(s,function() if valid(c) then c:K2_DestroyComponent(c) end end)
        c:SetHiddenInGame(true,false)
        c:SetMobility(2)
        c:SetCollisionEnabled(0)
        c:SetGenerateOverlapEvents(false)
        c:SetSkinnedAssetAndUpdate(asset,true)
        assert(same(c:GetSkinnedAsset(),asset),"模型绑定失败")
        assert(c:K2_AttachToComponent(s.mesh,FName("None"),2,2,2,false),"跟随失败")
        c:SetCastShadow(source.CastShadow==true)
        local count=source:GetNumMaterials()
        assert(count>0 and count<=128,"材质数量异常")
        for i=0,count-1 do
            local m=source:GetMaterial(i)
            if valid(m) then c:SetMaterial(i,m) end
        end
        try(function()
            local l=source.LightingChannels
            c:SetLightingChannels(l.bChannel0,l.bChannel1,l.bChannel2)
        end)
        return c
    end
    local function renderOff(s,c,prop,setter)
        if c[prop]~=true then return end
        undo(s,function() if valid(c) and c[prop]==false then c[setter](c,true) end end)
        c[setter](c,false)
    end
    local function suppress(s,c)
        for _,pair in ipairs({{"CastShadow","SetCastShadow"},{"bVisibleInRayTracing","SetVisibleInRayTracing"},
                {"bRenderCustomDepth","SetRenderCustomDepth"},{"bRenderInDepthPass","SetRenderInDepthPass"},
                {"bRenderInMainPass","SetRenderInMainPass"}}) do
            renderOff(s,c,pair[1],pair[2])
        end
        assert(c.bRenderInMainPass==false,"原网格显示开关不可用")
    end
    local function engage(s)
        s.liveCloth=frozen and frozen.ambient
        parts.bind(s)
        if s.liveCloth and (#s.cloths>0 or s.groomCount>0) then
            local f=frozen
            undo(s,function() freezeTarget.visualTime(f,false) end)
            freezeTarget.visualTime(f,true)
            log("剧情 NPC 外观更新，角色时间倍率 "..tostring(f.previousTime))
        end
        s.proxy:SetHiddenInGame(false,false)
        suppress(s,s.mesh)
        undo(s,function()
            if valid(s.pc) and valid(s.ui) then s.ui:SetInputMode_GameOnly(s.pc,true) end
        end)
        undo(s,function() if valid(s.pc) then s.pc.bShowMouseCursor=s.cursor end end)
        s.ui:SetInputMode_UIOnlyEx(s.pc,nil,0,true)
        s.pc.bShowMouseCursor=true
        s.active=true
        log(s.boss and "目标 鼠标模式" or "主角 鼠标模式")
    end
    local function stage()
        if current then stop(frozen and "退出互动，目标仍冻结，F10 解除" or nil); return end
        if selection then freeze() end
        local s={undo={},hide=false,boss=frozen~=nil}
        current=s
        s.gs=need(StaticFindObject("/Script/Engine.Default__GameplayStatics"),"缺少 GameplayStatics")
        s.player=getPlayer(s.gs)
        if frozen then freezeTarget.check(frozen,s.player) end
        s.pawn=frozen and frozen.boss or s.player
        s.pc=need(s.player:GetController(),"找不到玩家控制器")
        s.cursor=s.pc.bShowMouseCursor
        assert(s.cursor==false,"请关闭游戏菜单")
        s.ui=need(StaticFindObject("/Script/UMG.Default__WidgetBlueprintLibrary"),"缺少 UMG")
        s.cam=need(s.gs:GetPlayerCameraManager(s.player,0),"找不到本地相机")
        s.mesh=need(frozen and frozen.mesh or s.pawn.Mesh,"找不到互动模型")
        assert(not s.mesh.bHiddenInGame and s.mesh.bRenderInMainPass and s.mesh:IsVisible(),"当前目标本体不可见")
        s.asset=need(s.mesh:GetSkeletalMeshAsset(),"身体尚未加载")
        if not s.boss then s.outfit=try(function() return profile.outfit(s.pawn) end) end
        link.open(bridge)
        s.log=log
        s.clone=function(source,asset) return displayMesh(s,source,asset) end
        s.suppress=function(source) suppress(s,source) end
        local c=s.clone(s.mesh,s.asset)
        s.proxy=c
        s.rig=rig.bind(c)
        c:CopyPoseFromSkeletalComponent(s.mesh)
    end
    local function tick()
        local s=current
        if selection then
            scan.display(selection,getPlayer(selection.gs),link,log,false)
            return
        end
        if not s and not frozen then return end
        local p=getPlayer(s and s.gs or frozen.gs)
        if frozen then freezeTarget.check(frozen,p) end
        if not s then return end
        assert(same(p,s.player) and same(p:GetController(),s.pc) and (s.boss or same(s.pawn.Mesh,s.mesh))
           and same(s.mesh:GetSkeletalMeshAsset(),s.asset) and valid(s.cam) and valid(s.proxy),"角色或模型已更换")
        assert(not s.mesh.bHiddenInGame and s.mesh:IsVisible(),"目标已隐藏")
        assert(not try(function() return s.pc:IsInCinematicMode() end),"进入演出")
        if s.outfit then
            assert(s.outfit==profile.outfit(p),"已换装")
        end
        if s.active then
            assert(s.mesh.bRenderInMainPass==false and not s.proxy.bHiddenInGame,"外观状态变化")
            if not s.pc.bShowMouseCursor then
                s.ui:SetInputMode_UIOnlyEx(s.pc,nil,0,true)
                s.pc.bShowMouseCursor=true
                if not s.cursorReset then log("已恢复鼠标输入");s.cursorReset=true end
            end
        end
        local bodyWorld=rig.copyTransform(s.mesh:K2_GetComponentToWorld())
        local data=rig.frame(s.rig,bodyWorld,s.cam)
        local pose,code=link.frame(data,(s.hide and 2 or 0)+(s.boss and 4 or 0))
        if not pose then resetAll("已退出，状态码 "..tostring(code)); return end
        if pose[94]==1 and not s.down then
            log(("鼠标按下 窗口内=%d 最近抓点=%d 命中=%d"):format(pose[96],pose[95],pose[3]))
        elseif pose[94]==0 and s.down then
            log("鼠标松开")
        end
        s.down=pose[94]==1
        if pose[3]~=(s.held or -1) then
            s.held=pose[3]
            log(s.held>=0 and ("抓住 "..rig.orderPart[s.held+1]) or "已松开抓点")
        end
        local transforms=rig.solve(s.rig,pose)
        rig.apply(s.rig,s.proxy,transforms)
        if not s.active then engage(s) end
        parts.apply(s,transforms,bodyWorld)
    end
    local function bind(key,fn)
        RegisterKeyBind(key,function() ExecuteInGameThread(function()
            log("按键 "..tostring(key))
            guard(fn)
        end) end)
    end
    bind(Key.F8,stage)
    bind(Key.F9,stage)
    bind(Key.F10,freeze)
    bind(Key.F6,cycle)
    bind(Key.F5,function() if selection or current or frozen then resetAll("已取消选择和互动") end end)
    bind(Key.F7,function() if current then current.hide=not current.hide end end)
    local function reset() if current or frozen or selection then resetAll("角色重载或切图") end end
    if type(RegisterLoadMapPreHook)=="function" then RegisterLoadMapPreHook(reset) end
    if type(RegisterHook)=="function" then
        pcall(RegisterHook,"/Script/Engine.PlayerController:ClientRestart",function() end,reset)
    end
    local function update() if current or frozen or selection then guard(tick) end end
    if type(LoopInGameThreadWithDelay)=="function" then
        LoopInGameThreadWithDelay(16,update)
    else
        local queued=false
        LoopAsync(16,function()
            if not queued then
                queued=true
                ExecuteInGameThread(function() queued=false;update() end)
            end
            return false
        end)
    end
    log("已加载 | F6 扫描/切换 | F5 清除 | F10 冻结/解除 | F8/F9 鼠标 | F7 显示")
end
return M
