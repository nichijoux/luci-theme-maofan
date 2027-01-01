assert(_VERSION == "Lua 5.1")
package.path = arg[1] .. "?.lua;" .. package.path
local common = require "common"
local encode = common.json_encode

assert(encode(common.arr()) == "[]" and encode({}) == "{}")
assert(encode(common.obj({true})) == '{"1":true}')
assert(encode({'\\\t\b\n\r\f"\0\1\31', "猫点饭"}) == [=[["\\\t\b\n\r\f\"\u0000\u0001\u001f","猫点饭"]]=])
assert(encode({ 0/0, math.huge, -math.huge, false, true, 1.25 }) == '[null,null,null,false,true,1.25]')
assert(encode({2147483647, 2147483648, 9007199254740991, -9007199254740992}) ==
	'[2147483647,2147483648,9007199254740991,-9007199254740992]')

-- Force repeated flushes inside arrays, object keys and nested values.
local input, expected = {}, {}
for i = 1, 4097 do
	input[i] = { ["k\n" .. i] = { i, { rx = i * 3 }, false } }
	expected[i] = string.format('{"k\\n%d":[%d,{"rx":%d},false]}', i, i, i * 3)
end
assert(encode(input) == '[' .. table.concat(expected, ',') .. ']')
assert(encode({ "next" }) == '["next"]')
