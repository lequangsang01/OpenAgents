const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Timelock Security Fixes", function () {
  let timelock;
  let admin, nonAdmin;
  const DELAY = 2 * 24 * 60 * 60; // 2 days
  const GRACE_PERIOD = 14 * 24 * 60 * 60; // 14 days

  beforeEach(async function () {
    [admin, nonAdmin] = await ethers.getSigners();
    const Timelock = await ethers.getContractFactory("Timelock");
    timelock = await Timelock.deploy(admin.address, DELAY);
    await timelock.deployed();
  });

  describe("setDelay access control", function () {
    it("should allow admin to set delay", async function () {
      const newDelay = 3 * 24 * 60 * 60; // 3 days
      await expect(timelock.connect(admin).setDelay(newDelay))
        .to.emit(timelock, "NewDelay")
        .withArgs(newDelay);
      expect(await timelock.delay()).to.equal(newDelay);
    });

    it("should revert if non-admin calls setDelay", async function () {
      await expect(
        timelock.connect(nonAdmin).setDelay(DELAY)
      ).to.be.revertedWith("Timelock: caller is not admin");
    });

    it("should revert if delay is set to 0", async function () {
      await expect(
        timelock.connect(admin).setDelay(0)
      ).to.be.revertedWith("Timelock: delay must be > 0");
    });

    it("should revert if delay exceeds maximum", async function () {
      const tooLong = 31 * 24 * 60 * 60; // 31 days
      await expect(
        timelock.connect(admin).setDelay(tooLong)
      ).to.be.revertedWith("Timelock: delay exceeds max");
    });
  });

  describe("queueTransaction eta validation", function () {
    it("should revert if eta is too soon (less than block.timestamp + delay)", async function () {
      const target = admin.address;
      const value = 0;
      const data = "0x";
      const eta = (await time.latest()) + DELAY - 100; // too soon

      await expect(
        timelock.connect(admin).queueTransaction(target, value, data, eta)
      ).to.be.revertedWith("Timelock: eta too soon");
    });

    it("should accept eta >= block.timestamp + delay", async function () {
      const target = admin.address;
      const value = 0;
      const data = "0x";
      const eta = (await time.latest()) + DELAY + 100;

      await expect(
        timelock.connect(admin).queueTransaction(target, value, data, eta)
      ).to.emit(timelock, "QueueTransaction");
    });
  });

  describe("executeTransaction grace period", function () {
    let target, value, data, eta, txHash;

    beforeEach(async function () {
      target = admin.address;
      value = 0;
      data = "0x";
      eta = (await time.latest()) + DELAY + 100;
      await timelock.connect(admin).queueTransaction(target, value, data, eta);
      txHash = ethers.utils.keccak256(
        ethers.utils.defaultAbiCoder.encode(
          ["address", "uint256", "bytes", "uint256"],
          [target, value, data, eta]
        )
      );
    });

    it("should execute within grace period", async function () {
      await time.increaseTo(eta);
      await expect(
        timelock.connect(admin).executeTransaction(target, value, data, eta)
      ).to.emit(timelock, "ExecuteTransaction");
    });

    it("should revert if executed after grace period (stale)", async function () {
      await time.increaseTo(eta + GRACE_PERIOD + 1);
      await expect(
        timelock.connect(admin).executeTransaction(target, value, data, eta)
      ).to.be.revertedWith("Timelock: tx stale");
    });

    it("should revert if eta not reached yet", async function () {
      await expect(
        timelock.connect(admin).executeTransaction(target, value, data, eta)
      ).to.be.revertedWith("Timelock: eta not reached");
    });
  });

  describe("cancelTransaction", function () {
    it("should allow admin to cancel queued transaction", async function () {
      const target = admin.address;
      const value = 0;
      const data = "0x";
      const eta = (await time.latest()) + DELAY + 100;
      await timelock.connect(admin).queueTransaction(target, value, data, eta);

      await expect(
        timelock.connect(admin).cancelTransaction(target, value, data, eta)
      ).to.emit(timelock, "CancelTransaction");
    });
  });
});
