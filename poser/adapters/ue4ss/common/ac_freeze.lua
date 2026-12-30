local profile=require("ac_profile")
local M={}
local scan=require("ac_scan")
local reason=profile.name.." interaction"
local object=require("ac_object")
local try,valid,same=object.try,object.valid,object.same
local distance=object.distanceSquared
function M.release(s,log)
    if not s then return end
    for i=#s.restore,1,-1 do
        local ok,e=pcall(s.restore[i])
        if not ok then log("目标恢复异常 "..tostring(e)) end
    end
    s.restore={}
end
-- Component ticks inherit the owner clock. For narrative NPCs leave the
-- simulation clock running during manipulation, keeping gameplay frozen
-- through the controller, movement, actor tick and primary animation locks.
function M.visualTime(s,active)
    if not s.ambient then return end
    s.visualTime=active
    if valid(s.boss) then s.boss.CustomTimeDilation=active and s.previousTime or 0 end
end
function M.check(s,player)
    local b=s.boss
    assert(same(s.player,player) and scan.live(b,player,s.ambient) and valid(s.mesh)
        and not s.mesh.bHiddenInGame and s.mesh:IsVisible() and same(s.asset,s.mesh:GetSkeletalMeshAsset()),
        "目标或玩家已切换")
    if s.primary then assert(same(s.mesh,b.Mesh),"目标网格已切换")
    else assert(same(s.mesh:GetOwner(),b),"目标网格归属变化") end
    if s.move then assert(same(b.CharacterMovement,s.move),"移动组件已切换") end
    local ai=try(function() return b:GetController() end)
    assert((s.hasAI and same(ai,s.ai)) or (not s.hasAI and not valid(ai)),"目标控制器变化")
    if s.brain then assert(same(s.brain,s.ai.BrainComponent),"目标 AI 变化") end
    assert(distance(player,b)<(profile.releaseRange*100)^2,"已离开目标")
    -- The combat scheduler can rewrite individual fields between frames.
    -- Only reassert those fields while we still own the same live target.
    local changes=0
    if s.brain and not s.brain:IsPaused() then
        assert(valid(s.api) and s.brain:IsRunning(),"目标 AI 已停止")
        profile.pauseAI(s.api,s.brain,reason)
        changes=changes | 1
    end
    local clock=s.visualTime and s.previousTime or 0
    if b.CustomTimeDilation~=clock then
        b.CustomTimeDilation=clock
        changes=changes | 2
    end
    if not s.mesh.bPauseAnims then
        s.mesh.bPauseAnims=true
        changes=changes | 4
    end
    if s.move and s.move:IsComponentTickEnabled() then
        s.move:SetComponentTickEnabled(false)
        changes=changes | 8
    end
    if (s.tickOwned or s.visualTime) and b:IsActorTickEnabled() then
        b:SetActorTickEnabled(false)
        changes=changes | 16
    end
    if s.rateOwned and s.mesh.GlobalAnimRateScale~=0 then
        s.mesh.GlobalAnimRateScale=0
        changes=changes | 32
    end
    if changes~=0 then
        if changes & ~s.seen~=0 then
            s.log(("已重新冻结，变化项 %d (1 AI, 2 时间, 4 动画, 8 移动, 16 角色更新, 32 动画速度)"):format(changes))
            s.seen=s.seen | changes
        end
        s.repairs=s.repairs+1
        assert((not s.brain or s.brain:IsPaused()) and s.mesh.bPauseAnims and (not s.move or not s.move:IsComponentTickEnabled()),
            "重新冻结失败，已退出")
    end
    s.frames=s.frames+1
    if s.frames==30 or s.frames==300 then
        s.log(("目标冻结持续 %d 次检查，重设 %d 次"):format(s.frames,s.repairs))
    end
end
function M.acquire(s,picked)
    local b=picked and picked.actor or profile.defaultTarget(s.player)
    s.ambient=picked and picked.ambient
    assert(scan.live(b,s.player,s.ambient) and distance(s.player,b)<=(profile.range*100)^2,"选中的目标已失效")
    local ai=try(function() return b:GetController() end)
    local brain=valid(ai) and try(function() return ai.BrainComponent end) or nil
    local api=StaticFindObject(profile.aiLibrary)
    local mesh=picked and picked.mesh or b.Mesh
    s.primary=same(mesh,try(function() return b.Mesh end))
    local move=try(function() return b.CharacterMovement end)
    if not valid(move) then
        assert(picked,"目标移动组件尚未就绪")
        move=nil
    end
    s.hasAI=valid(ai)
    if valid(brain) and (not s.ambient or (brain:IsRunning() and not brain:IsPaused())) then
        assert(valid(api) and brain:IsRunning() and not brain:IsPaused(),"目标 AI 已停止或暂停")
    else
        assert(picked,"目标 AI 尚未就绪")
        brain=nil
    end
    local previous=b.CustomTimeDilation
    s.previousTime=previous
    assert(type(previous)=="number" and previous>0 and (mesh.bPauseAnims==false or s.ambient),
        "请等待角色开始正常行动")
    s.boss,s.mesh,s.asset,s.ai,s.brain,s.move=b,mesh,mesh:GetSkeletalMeshAsset(),ai,brain,move
    s.api,s.seen,s.frames,s.repairs=api,0,0,0
    assert(valid(s.asset),"角色模型尚未加载")
    local function save(f) s.restore[#s.restore+1]=f end
    if brain then
        save(function()
            if valid(api) and valid(brain) and brain:IsPaused() then profile.resumeAI(api,brain,reason) end
        end)
        profile.pauseAI(api,brain,reason)
        assert(brain:IsPaused(),"暂停 AI 失败")
    end
    if move and move:IsComponentTickEnabled() then
        save(function() if valid(move) and not move:IsComponentTickEnabled() then move:SetComponentTickEnabled(true) end end)
        move:SetComponentTickEnabled(false)
    end
    local paused=mesh.bPauseAnims
    save(function() if valid(mesh) and mesh.bPauseAnims then mesh.bPauseAnims=paused end end)
    mesh.bPauseAnims=true
    save(function() if valid(b) and b.CustomTimeDilation==0 then b.CustomTimeDilation=previous end end)
    b.CustomTimeDilation=0
    local rate=mesh.GlobalAnimRateScale
    if type(rate)=="number" and rate>0 then
        save(function() if valid(mesh) and mesh.GlobalAnimRateScale==0 then mesh.GlobalAnimRateScale=rate end end)
        mesh.GlobalAnimRateScale=0
        s.rateOwned=true
    end
    if b:IsActorTickEnabled() then
        save(function() if valid(b) and not b:IsActorTickEnabled() then b:SetActorTickEnabled(true) end end)
        b:SetActorTickEnabled(false)
        s.tickOwned=true
    end
    M.check(s,s.player)
    return scan.className(b)
end
return M
