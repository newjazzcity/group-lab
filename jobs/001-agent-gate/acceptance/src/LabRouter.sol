// SPDX-License-Identifier: MIT
// Group Lab job 001 acceptance: a minimal v4 router (protected; written by New Jazz City for the harness).
// The caller of modifyLiquidity/swap is the payer; the router is the PoolManager's `sender`. registerSelf lets a router
// instance be an ERC-8004 agent itself (the "agent contract that calls the PoolManager itself" case).
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {Currency} from "v4-core/src/types/Currency.sol";

interface IERC20Lab {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

contract LabRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function modifyLiquidity(PoolKey calldata key, IPoolManager.ModifyLiquidityParams calldata params, bytes calldata hookData)
        external
        returns (BalanceDelta delta)
    {
        delta = abi.decode(manager.unlock(abi.encode(uint8(0), msg.sender, key, abi.encode(params), hookData)), (BalanceDelta));
    }

    function swap(PoolKey calldata key, IPoolManager.SwapParams calldata params, bytes calldata hookData)
        external
        returns (BalanceDelta delta)
    {
        delta = abi.decode(manager.unlock(abi.encode(uint8(1), msg.sender, key, abi.encode(params), hookData)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        require(msg.sender == address(manager), "only manager");
        (uint8 kind, address payer, PoolKey memory key, bytes memory params, bytes memory hookData) =
            abi.decode(raw, (uint8, address, PoolKey, bytes, bytes));
        BalanceDelta delta;
        if (kind == 0) {
            (delta,) = manager.modifyLiquidity(key, abi.decode(params, (IPoolManager.ModifyLiquidityParams)), hookData);
        } else {
            delta = manager.swap(key, abi.decode(params, (IPoolManager.SwapParams)), hookData);
        }
        _settle(key.currency0, payer, delta.amount0());
        _settle(key.currency1, payer, delta.amount1());
        return abi.encode(delta);
    }

    function _settle(Currency currency, address payer, int128 amount) private {
        if (amount < 0) {
            manager.sync(currency);
            require(IERC20Lab(Currency.unwrap(currency)).transferFrom(payer, address(manager), uint256(uint128(-amount))), "pay");
            manager.settle();
        } else if (amount > 0) {
            manager.take(currency, payer, uint256(uint128(amount)));
        }
    }

    function registerSelf(address registry, string calldata uri) external returns (uint256 agentId) {
        (bool ok, bytes memory ret) = registry.call(abi.encodeWithSignature("register(string)", uri));
        require(ok, "register");
        agentId = abi.decode(ret, (uint256));
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }
}
