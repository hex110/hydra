import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  bufferSource,
  readIdentifierStrings,
  readPeFile,
  readPeImports,
  readPeVersionStrings,
  toSdkVersion,
} from "./pe-file.ts";
import { buildPeFile } from "./pe-test-helpers.ts";

describe("readPeFile", () => {
  it("reads the machine, version, ProductName and exports of a 64-bit DLL", () => {
    const info = readPeFile(
      buildPeFile({
        machine: "x64",
        productName: "GOG Galaxy",
        fileVersion: [1, 152, 10, 0],
        exports: ["?Init@api@galaxy@@YAXAEBUInitOptions@12@@Z", "load"],
      })
    );

    assert.equal(info.machine, "x64");
    assert.equal(info.fileVersion, "1.152.10.0");
    assert.equal(info.productName, "GOG Galaxy");
    assert.deepEqual(info.exports, [
      "?Init@api@galaxy@@YAXAEBUInitOptions@12@@Z",
      "load",
    ]);
  });

  it("reads a 32-bit DLL", () => {
    const info = readPeFile(
      buildPeFile({
        machine: "x86",
        productName: "UniverseLAN Client",
        fileVersion: [1, 104, 2, 0],
      })
    );

    assert.equal(info.machine, "x86");
    assert.equal(info.productName, "UniverseLAN Client");
    assert.equal(toSdkVersion(info.fileVersion), "1.104.2");
  });

  it("returns nothing for files that are not PE files", () => {
    assert.deepEqual(readPeFile(Buffer.from("not a dll")), {
      machine: "other",
      fileVersion: null,
      productName: null,
      exports: [],
    });
  });
});

describe("readPeVersionStrings", () => {
  it("reads the asked strings and leaves missing ones empty", async () => {
    const file = buildPeFile({
      machine: "x86",
      productName: "Game - Expansion      ",
      versionStrings: { CompanyName: "GOG.com   " },
    });

    assert.deepEqual(
      await readPeVersionStrings(bufferSource(file), [
        "CompanyName",
        "ProductName",
        "ProductVersion",
      ]),
      {
        CompanyName: "GOG.com",
        ProductName: "Game - Expansion",
        ProductVersion: null,
      }
    );
  });

  it("returns empty strings for files that are not PE files", async () => {
    assert.deepEqual(
      await readPeVersionStrings(bufferSource(Buffer.from("no")), [
        "CompanyName",
      ]),
      { CompanyName: null }
    );
  });
});

describe("readPeImports", () => {
  it("lists what a file imports from one DLL, ignoring case", async () => {
    const file = buildPeFile({
      imports: {
        "steam_api64.dll": ["SteamAPI_Init", "SteamAPI_Shutdown"],
        "KERNEL32.dll": ["Sleep"],
      },
    });

    assert.deepEqual(
      await readPeImports(bufferSource(file), "STEAM_API64.DLL"),
      ["SteamAPI_Init", "SteamAPI_Shutdown"]
    );
    assert.deepEqual(await readPeImports(bufferSource(file), "x.dll"), []);
  });
});

describe("toSdkVersion", () => {
  it("drops the fourth number and rejects other shapes", () => {
    assert.equal(toSdkVersion("1.148.3.0"), "1.148.3");
    assert.equal(toSdkVersion("1, 148, 3, 0"), null);
    assert.equal(toSdkVersion(null), null);
  });
});

describe("readIdentifierStrings", () => {
  it("finds identifier-like strings of four characters or more", () => {
    const strings = readIdentifierStrings(
      Buffer.from("\0GetAchievementsNumber\0abc\0%s: id=%u\0Get_Name1\0")
    );

    assert.ok(strings.has("GetAchievementsNumber"));
    assert.ok(strings.has("Get_Name1"));
    assert.ok(!strings.has("abc"));
  });
});
