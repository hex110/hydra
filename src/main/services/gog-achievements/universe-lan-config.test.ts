import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildBootFile,
  buildClientConfig,
  buildDlcFile,
  buildServerConfig,
  generateAuthenticationKey,
  readIniValue,
  setIniValue,
} from "./universe-lan-config.ts";

describe("UniverseLAN config files", () => {
  it("reads and sets values, keeping the rest of the file", () => {
    const template = "[Authentication]\n; comment\nKey = public-key\n";

    assert.equal(readIniValue(template, "Key"), "public-key");
    assert.equal(
      setIniValue(template, "Key", "secret"),
      "[Authentication]\n; comment\nKey = secret\n"
    );
    assert.equal(setIniValue("A = 1", "B", "2"), "A = 1\nB = 2\n");
  });

  it("writes a boot file with Hydra's key, not the public one", () => {
    const key = generateAuthenticationKey();

    assert.equal(Buffer.from(key, "base64").length, 64);
    assert.equal(
      readIniValue(buildBootFile("Key = public-key\n", key), "Key"),
      key
    );
  });

  it("writes a client config with no console and DLC from DLC.ini", () => {
    const config = buildClientConfig(
      "[Settings]\nEnableAllDLC = 0\nEnableConsole = 1\nSignedIn = 0\n[Client]\nServerAddress = 192.168.1.2\n"
    );

    assert.equal(readIniValue(config, "EnableConsole"), "0");
    assert.equal(readIniValue(config, "EnableAllDLC"), "0");
    assert.equal(readIniValue(config, "SignedIn"), "1");
    assert.equal(readIniValue(config, "SaveAchievementsAndStats"), "1");
    assert.equal(readIniValue(config, "ServerAddress"), "127.0.0.1");
  });

  it("binds the server to this machine only", () => {
    assert.equal(
      readIniValue(
        buildServerConfig("[Server]\nBindAddress = 0.0.0.0\n"),
        "BindAddress"
      ),
      "127.0.0.1"
    );
  });

  it("marks the installed DLC as owned and keeps the other lines", () => {
    assert.equal(
      buildDlcFile("[DLC]\n0 = 1 ; basegame\n1262476412 = 0\n", [
        "1262476412",
        "1354029796",
      ]),
      "[DLC]\n1354029796 = 1\n0 = 1 ; basegame\n1262476412 = 1\n"
    );
    assert.equal(buildDlcFile(null, ["7"]), "[DLC]\n7 = 1\n");
  });
});
