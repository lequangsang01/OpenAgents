const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Timelock — Security Hardening", function () {
  let timelock;
  let admin, attacker, other;
  const DELAY = 2 * 24 * 60 * 60; // 2 days in seconds

  beforeEach(async function () {
    [admin, attacker, other] = await ethers.getSigners();
    const Timelock = await ethers.getContractFactory("Timelock");
    timelock = await Timelock.deploy(admin.address, DELAY);
    await timelock.waitForDeployment();
  });

  // ─────────────────────────────────────────────
  // Bug 1: setDelay — missing onlyAdmin
  // ─────────────────────────────────────────────
  describe("setDelay access control", function () {
    it("allows admin to set delay", async function () {
      await expect(timelock.connect(admin).setDelay(DELAY))
        .to.emit(timelock, "NewDelay")
        .withArgs(DELAY);
    });

    it("reverts when non-admin calls setDelay", async function () {
      await expect(
        timelock.connect(attacker).setDelay(1)
      ).to.be.revertedWith("Timelock: caller is not admin");
    });
  });

  // ─────────────────────────────────────────────
  // Bug 2: setDelay — delay can be set to 0
  // ─────────────────────────────────────────────
  describe("setDelay zero-value guard", function () {
    it("reverts when delay is set to 0", async function () {
      await expect(
        timelock.connect(admin).setDelay(0)
      ).to.be.revertedWith("Timelock: delay must be > 0");
    });

    it("reverts when delay exceeds maximum", async function () {
      const maxDelay = await timelock.MAXIMUM_DELAY();
      await expect(
        timelock.connect(admin).setDelay(maxDelay + 1n)
      ).to.be.revertedWith("Timelock: delay exceeds max");
    });
  });

  // ─────────────────────────────────────────────
  // Bug 3: queueTransaction — missing eta validation
  // ─────────────────────────────────────────────
  describe("queueTransaction eta validation", function () {
    it("reverts when eta < block.timestamp + delay", async function () {
      const block = await ethers.provider.getBlock("latest");
      const pastEta = block.timestamp + 1; // way too soon
      await expect(
        timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", pastEta)
      ).to.be.revertedWith("Timelock: eta too soon");
    });

    it("succeeds when eta >= block.timestamp + delay", async function () {
      const block = await ethers.provider.getBlock("latest");
      const validEta = block.timestamp + DELAY + 100;
      await expect(
        timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", validEta)
      ).to.emit(timelock, "QueueTransaction");
    });
  });

  // ─────────────────────────────────────────────
  // Execution window: within grace period succeeds
  // ─────────────────────────────────────────────
  describe("executeTransaction — within window", function () {
    it("executes within eta..eta+GRACE_PERIOD", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 10;

      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);

      // Advance time to eta
      await ethers.provider.send("evm_setNextBlockTimestamp", [eta]);
      await ethers.provider.send("evm_mine", []);

      await expect(
        timelock.connect(admin).executeTransaction(ethers.ZeroAddress, 0, "0x", eta)
      ).to.emit(timelock, "ExecuteTransaction");
    });
  });

  // ─────────────────────────────────────────────
  // Execution window: after grace period reverts
  // ─────────────────────────────────────────────
  describe("executeTransaction — stale after grace period", function () {
    it("reverts when block.timestamp > eta + GRACE_PERIOD", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 10;
      const gracePeriod = await timelock.GRACE_PERIOD();

      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);

      // Advance time past grace period
      const staleTimestamp = eta + Number(gracePeriod) + 1;
      await ethers.provider.send("evm_setNextBlockTimestamp", [staleTimestamp]);
      await ethers.provider.send("evm_mine", []);

      await expect(
        timelock.connect(admin).executeTransaction(ethers.ZeroAddress, 0, "0x", eta)
      ).to.be.revertedWith("Timelock: tx stale");
    });
  });

  // ─────────────────────────────────────────────
  // Execution window: before eta reverts
  // ─────────────────────────────────────────────
  describe("executeTransaction — before eta", function () {
    it("reverts when block.timestamp < eta", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 100;

      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);

      // Try executing immediately (before eta)
      await expect(
        timelock.connect(admin).executeTransaction(ethers.ZeroAddress, 0, "0x", eta)
      ).to.be.revertedWith("Timelock: eta not reached");
    });
  });

  // ─────────────────────────────────────────────
  // Cancel flow
  // ─────────────────────────────────────────────
  describe("cancelTransaction", function () {
    it("cancels a queued transaction", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 10;

      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);

      const txHash = await timelock.queuedTransactions(
        ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
          ["address", "uint256", "bytes", "uint256"],
          [ethers.ZeroAddress, 0, "0x", eta]
        ))
      );
      expect(txHash).to.be.true;

      await timelock.connect(admin).cancelTransaction(ethers.ZeroAddress, 0, "0x", eta);

      const txHashAfter = await timelock.queuedTransactions(
        ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
          ["address", "uint256", "bytes", "uint256"],
          [ethers.ZeroAddress, 0, "0x", eta]
        ))
      );
      expect(txHashAfter).to.be.false;
    });

    it("reverts execute after cancel", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 10;

      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);
      await timelock.connect(admin).cancelTransaction(ethers.ZeroAddress, 0, "0x", eta);

      await ethers.provider.send("evm_setNextBlockTimestamp", [eta]);
      await ethers.provider.send("evm_mine", []);

      await expect(
        timelock.connect(admin).executeTransaction(ethers.ZeroAddress, 0, "0x", eta)
      ).to.be.revertedWith("Timelock: tx not queued");
    });
  });

  // ─────────────────────────────────────────────
  // Full lifecycle
  // ─────────────────────────────────────────────
  describe("full lifecycle", function () {
    it("queue → wait → execute within window", async function () {
      const block = await ethers.provider.getBlock("latest");
      const eta = block.timestamp + DELAY + 60;

      // Queue
      const txHash = await timelock.connect(admin).queueTransaction.staticCall(
        ethers.ZeroAddress, 0, "0x", eta
      );
      await timelock.connect(admin).queueTransaction(ethers.ZeroAddress, 0, "0x", eta);

      // Verify queued
      expect(await timelock.queuedTransactions(txHash)).to.be.true;

      // Advance to eta + half grace period
      const gracePeriod = await timelock.GRACE_PERIOD();
      const execTime = eta + Number(gracePeriod) / 2;
      await ethers.provider.send("evm_setNextBlockTimestamp", [execTime]);
      await ethers.provider.send("evm_mine", []);

      // Execute
      await timelock.connect(admin).executeTransaction(ethers.ZeroAddress, 0, "0x", eta);

      // Verify dequeued
      expect(await timelock.queuedTransactions(txHash)).to.be.false;
    });
  });
});
