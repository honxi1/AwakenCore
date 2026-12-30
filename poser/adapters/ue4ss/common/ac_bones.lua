-- Logical skeleton in component space. Override name() in your host before binding.
local b={order={},parents={},optional={},name=function(id) return id end}
local function chain(parent,ids)
    for id in ids:gmatch("%S+") do
        table.insert(b.order,id)
        b.parents[id]=parent
        parent=id
    end
end
chain(nil,"Pelvis spine_01 spine_02 spine_03 spine_04 spine_05 neck_01 neck_02 Head")
for _,side in ipairs({"_l","_r"}) do
    chain("spine_05","clavicle"..side.." upperarm"..side.." lowerarm"..side.." hand"..side)
    chain("Pelvis","thigh"..side.." calf"..side.." foot"..side.." ball"..side)
end
for id in ("spine_04 spine_05 neck_02 ball_l ball_r"):gmatch("%S+") do b.optional[id]=true end
b.points={"hand_l","hand_r","clavicle_l","clavicle_r","Pelvis","Head","lowerarm_l",
          "lowerarm_r","calf_l","calf_r","foot_l","foot_r","spine_05"}
return b
