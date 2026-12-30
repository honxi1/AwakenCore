local scan=require("ac_scan")
local object=require("ac_object")
local try,valid,same=object.try,object.valid,object.same
local nameOf=scan.name
local function parent(c)
    return scan.object(try(function() return c:GetAttachParent() end)) or scan.object(try(function() return c.AttachParent end))
end
local function socket(c)
    local n=try(function() return c:GetAttachSocketName() end)
    return n,(type(n)=="string" and n or try(function() return n:ToString() end) or ""):lower()
end
local function undo(s,f) s.undo[#s.undo+1]=f end
local function children(c,fn)
    local seen={}
    local function add(v)
        if not seen[v:GetAddress()] then seen[v:GetAddress()]=true;fn(v) end
    end
    scan.each(try(function() return c.AttachChildren end),add)
    local out={}
    local ret=try(function() return c:GetChildrenComponents(false,out) end)
    scan.each(out,add)
    if ret then scan.each(ret,add) end
end
local function leader(c) return scan.object(try(function() return c.LeaderPoseComponent end)) end

-- A budgeted mesh may stop publishing follower data when the original
-- body is hidden. Only take over tick settings on the selected components.
local function keepUpdating(s,c)
    local option=c.VisibilityBasedAnimTickOption
    if type(option)=="number" and option~=0 then
        undo(s,function()
            if valid(c) and c.VisibilityBasedAnimTickOption==0 then c.VisibilityBasedAnimTickOption=option end
        end)
        c.VisibilityBasedAnimTickOption=0
    end
    if try(function() return c:IsComponentTickEnabled() end)==false then
        undo(s,function() if valid(c) and c:IsComponentTickEnabled() then c:SetComponentTickEnabled(false) end end)
        c:SetComponentTickEnabled(true)
    end
end

return {try=try,valid=valid,same=same,parent=parent,socket=socket,
    undo=undo,children=children,leader=leader,keepUpdating=keepUpdating}
