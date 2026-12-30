-- UE4SS wrappers can outlive their UObject, including on map changes.
local function try(fn)
    local ok,value=pcall(fn)
    if ok then return value end
end
local function valid(obj)
    return obj~=nil and try(function() return obj:IsValid() end)==true
end
local function same(a,b)
    return valid(a) and valid(b) and a:GetAddress()==b:GetAddress()
end
local function distanceSquared(a,b)
    local p,q=a:K2_GetActorLocation(),b:K2_GetActorLocation()
    return (p.X-q.X)^2+(p.Y-q.Y)^2+(p.Z-q.Z)^2
end
return {try=try,valid=valid,same=same,distanceSquared=distanceSquared}
