// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;
// Test doubles only: a token (with optional sell tax or sell block), a pool and a router.
contract Token {
    string public name = "Test"; string public symbol = "TST"; uint8 public decimals = 18;
    uint public totalSupply; address public owner; address public pool; uint public sellTax; bool public trap;
    mapping(address => uint) public balanceOf; mapping(address => mapping(address => uint)) public allowance;
    constructor(uint supply, uint tax, bool trap_) { owner = msg.sender; totalSupply = supply; balanceOf[msg.sender] = supply; sellTax = tax; trap = trap_; }
    function setPool(address p) external { pool = p; }
    function blacklist(address) external {}
    function approve(address s, uint a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint a) external returns (bool) { _move(msg.sender, to, a); return true; }
    function transferFrom(address f, address to, uint a) external returns (bool) { allowance[f][msg.sender] -= a; _move(f, to, a); return true; }
    function _move(address f, address to, uint a) internal {
        require(!(trap && to == pool && f != owner), "no selling");
        uint fee = to == pool && f != owner ? a * sellTax / 100 : 0;
        balanceOf[f] -= a; balanceOf[to] += a - fee; balanceOf[address(0xdead)] += fee;
    }
}
contract Pair {
    address public token0; address public token1; uint112 r0; uint112 r1; uint public totalSupply = 1000;
    mapping(address => uint) public balanceOf;
    constructor(address a, address b) { token0 = a; token1 = b; balanceOf[address(0xdead)] = 900; }
    function set(uint112 x, uint112 y) external { r0 = x; r1 = y; }
    function getReserves() external view returns (uint112, uint112, uint32) { return (r0, r1, 0); }
}
// Fixed rate: 1 BNB = 600 USDT = 1000 tokens, with a 0.25% fee each way.
contract Router {
    address public wbnb; address public usdt;
    mapping(address => mapping(address => address)) public getPair;
    constructor(address w, address u) payable { wbnb = w; usdt = u; }
    function addPair(address a, address b, address p) external { getPair[a][b] = p; getPair[b][a] = p; }
    function _out(uint amt, address from, address to) internal view returns (uint) {
        uint o = from == wbnb ? amt * (to == usdt ? 600 : 1000) : amt / 1000;
        return o * 9975 / 10000;
    }
    function getAmountsOut(uint amt, address[] calldata p) external view returns (uint[] memory r) {
        r = new uint[](p.length); r[0] = amt; for (uint i = 1; i < p.length; i++) r[i] = _out(r[i-1], p[i-1], p[i]);
    }
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint, address[] calldata p, address to, uint) external payable {
        Token(p[p.length-1]).transfer(to, _out(msg.value, p[0], p[p.length-1]));
    }
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint a, uint, address[] calldata p, address to, uint) external {
        Token t = Token(p[0]); address pool = t.pool(); uint before = t.balanceOf(pool);
        t.transferFrom(msg.sender, pool, a);
        (bool ok,) = to.call{value: _out(t.balanceOf(pool) - before, p[0], wbnb)}(""); require(ok);
    }
}
