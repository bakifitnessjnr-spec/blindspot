// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

interface IRouter {
    function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint min, address[] calldata path, address to, uint deadline) external payable;
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint min, address[] calldata path, address to, uint deadline) external;
}
interface IERC20 {
    function balanceOf(address) external view returns (uint);
}

/// Never deployed. Its code is placed at an unused address for one eth_call,
/// where it buys a token and immediately sells it, so nothing is spent.
contract Sim {
    receive() external payable {}

    // stage: 0 = round trip worked, 1 = buy failed, 2 = approve failed, 3 = sell failed
    function run(IRouter router, address[] calldata buy, address[] calldata sell)
        external payable
        returns (uint8 stage, uint quotedTokens, uint gotTokens, uint quotedBack, uint gotBack)
    {
        address token = buy[buy.length - 1];
        quotedTokens = router.getAmountsOut(msg.value, buy)[buy.length - 1];
        try router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: msg.value}(0, buy, address(this), block.timestamp) {}
        catch { return (1, quotedTokens, 0, 0, 0); }
        gotTokens = IERC20(token).balanceOf(address(this));
        if (gotTokens == 0) return (1, quotedTokens, 0, 0, 0);
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0x095ea7b3, address(router), type(uint).max));
        if (!ok || (data.length > 0 && !abi.decode(data, (bool)))) return (2, quotedTokens, gotTokens, 0, 0);
        quotedBack = router.getAmountsOut(gotTokens, sell)[sell.length - 1];
        uint before = address(this).balance;
        try router.swapExactTokensForETHSupportingFeeOnTransferTokens(gotTokens, 0, sell, address(this), block.timestamp) {}
        catch { return (3, quotedTokens, gotTokens, quotedBack, 0); }
        gotBack = address(this).balance - before;
    }
}
