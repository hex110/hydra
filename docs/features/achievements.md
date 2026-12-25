# Achievements

## Emulator achievement files at launch

Games cracked with a Steam emulator keep their own achievement files, and some
of them cannot work until those files exist. Hydra prepares them when a game
starts, before the game process is launched, so the player does not have to.
Both steps only apply to Steam games, and both read the achievement list from
the Hydra catalogue.

### Goldberg metadata and icons

For a game with a Goldberg `steam_settings` folder, Hydra writes
`steam_settings/achievements.json` and downloads the achievement icons next to
it, unless they are already there. It runs in the background, shows its
progress in the launcher status and stops when the game closes. The code is in
`src/main/services/achievements/metadata-export/`.

### Goldberg save folders

Goldberg writes unlocks to `%APPDATA%\GSE Saves\<AppId>\achievements.json`
(older builds: `Goldberg SteamEmu Saves`), in the game's prefix on Linux. Some
repacks rename that folder with `saves_folder_name` in
`steam_settings/configs.user.ini`, so Hydra reads the name from there and looks
in that folder as well. Only a plain folder name is accepted, because **Reset
achievements** deletes the files found. The code is in
`goldberg-save-folder.ts`. A `local_save_path` in the same file, which moves
the saves out of `%APPDATA%`, is not read.

### RUNE and CODEX achievement lists

RUNE and CODEX ship as `steam_api64.dll` and `steam_emu.ini` (plus a `.rne` or
`.cdx` file). The emulator only knows the achievements already listed in its
`achievements.ini`. With a fresh, empty file it reports zero achievements and
fails every lookup. Unreal Engine games read the whole list first and skip the
ones they cannot read, so in those games nothing ever unlocks.

Before launch, Hydra finds the game's `steam_emu.ini`, works out whether it is
RUNE or CODEX and which app id it uses, and lists every achievement of the game
as locked in:

```
<prefix>/drive_c/users/Public/Documents/Steam/<RUNE|CODEX>/<AppId>/achievements.ini
```

On Windows the same path is under `C:\Users\Public\Documents`. The code is in
`seed-emulator-achievement-lists.ts`, with the file format in
`emulator-achievement-list.ts`.

- It only adds achievements the file is missing, as locked. Sections that
  already exist, unlocked ones included, are left exactly as they are.
- If the file already lists everything, it is not written at all.
- It never creates a Wine prefix. If the prefix is not set up yet (a first
  launch before game setup), it logs that and does nothing; the next launch
  seeds the file.
- It runs during the launch delay. If it is still busy after 4 seconds (the
  catalogue does not answer, or a slow disk), the game starts anyway.
- Achievements the player earned before the file was seeded are not recovered:
  the emulator never recorded them.

## GOG builds

GOG's Galaxy SDK (`Galaxy64.dll`, `Galaxy.dll`) only records achievements while
the GOG Galaxy app runs, signed in to an account that owns the game. Without
it, unlocks are thrown away. Hydra makes them land in a file instead, and
reads that file like an emulator's. It is set per game as **GOG achievements**
in **Options → Tools** ([Tools and fixes](game-tools.md#gog-achievements)).
The game keeps its Steam catalogue entry, so the achievement list, names and
icons come from Steam as for any other game. The code is in
`src/main/services/gog-achievements/`.

### Reading UniverseLAN's file

[UniverseLAN](https://github.com/grasmanek94/UniverseLAN) (MIT) stands in for
the Galaxy SDK and saves unlocks to `Achievements.ini`, one section per
achievement API name:

```
[CompleteGame]
Unlocked = true
UnlockTime = 1700000000
```

Booleans are read the way UniverseLAN's SimpleIni reads them (`true`, `yes`,
`1`, `on`). The file is found by the game directory scan
(`scan-game-directory-achievement-files.ts`), so the watcher, notifications,
sync and **Reset achievements** take it like any other:

- `%LOCALAPPDATA%\UniverseLAN\<rootGameId>\UniverseLANData\Achievements.ini`,
  UniverseLAN's default. The id is the `rootGameId` (else `gameId`) of the
  `goggame-*.info` files above the Galaxy DLL. On Linux `%LOCALAPPDATA%` is
  `drive_c/users/<user>/AppData/Local` in the game's prefix, the user being
  the profile the prefix's `user.reg` names (Proton's `steamuser`).
- `<game folder>\UniverseLANData\Achievements.ini`, when the game folder has
  its own `UniverseLAN.ini` (a setup made by hand).

Reading is always on; only the setup below is switched per game.

### What Hydra sets up

Right before a GOG build starts, Hydra looks at the game folder:

| The game has                                                             | Hydra uses                                                      |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `Galaxy64.dll` or `Galaxy.dll` whose ProductName is exactly `GOG Galaxy` | UniverseLAN's build for that Galaxy SDK version, and its server |
| `steam_api(64).dll` whose ProductName is `GOG Galaxy Steam Wrapper`      | Goldberg's `steam_api(64).dll` (gbe_fork, LGPL-3.0)             |
| Neither (a GOG build without the SDK)                                    | Nothing: the game reports no achievements                       |

Only a DLL with exactly that ProductName is replaced (`GalaxyCSharpGlue.dll`,
Steam's own `steam_api64.dll` and other emulators are left alone). The
original is renamed to `<name>.hydra-original` next to it and a marker
`<name>.hydra-gog-achievements.json` records both hashes. **Off** renames the
original back right away, or at the next launch while the game runs, and
removes the marker and anything Hydra created (`steam_settings` for
Goldberg). A DLL the game replaced since (an update) is kept, and only Hydra's
backup is dropped. Downloads come from the projects' GitHub releases, are
checked against the sha256 digest GitHub lists for the asset, and are kept in
`<userData>/gog-achievements/`.

**UniverseLAN.** Before the swap, the replacement must export every function
the original does. Hydra writes, under
`%LOCALAPPDATA%\UniverseLAN\<rootGameId>\` in the game's prefix:
`UniverseLAN.ini` with Hydra's own key (made once, in
`<userData>/gog-achievements/key`, unless the user already has a
`UniverseLAN.ini` there), and `UniverseLANData\Config.ini` without a console
window, saving achievements, signed in, the server at `127.0.0.1`. DLC is
answered from `DLC.ini`, which Hydra fills with the DLC installed in the game
folder (the `goggame-*.info` files whose game is not the root one), the way
GOG's SDK reports installed DLC.

UniverseLAN only finishes the Galaxy sign-in after its server accepts the
game, even for single player, so Hydra starts `UniverseLANServer64.exe`,
bound to `127.0.0.1`, and waits until it says `Listening...` (up to 30
seconds; the game starts anyway). One server runs while any game uses it and
stops when the last game's run ends or Hydra quits. Builds for different SDK
versions are not compatible and share one port, so a second game that needs
another build is not tracked while the first runs (its run says so).

On Linux the server runs through umu in a prefix of its own,
`<userData>/gog-achievements/server-prefix`, with the Proton build that made
that prefix (else the game's). It cannot share the game's prefix: umu starts
everything with Proton's `waitforexitandrun`, which waits for the prefix's
wineserver to exit, so a game started after the server would wait for the
server to end, and a server started after the game misses the sign-in the
game makes as it starts (UNSIGHTED checks it 1.5 seconds in). The server's
console output goes to `server.log` through `cmd /c … > server.log`: under
umu a console write blocks until something reads it, and the server never
got as far as listening.

**Goldberg.** GOG's Steam wrapper turns Steam API calls into Galaxy ones, so
the game itself speaks the Steam API. Goldberg in its place takes the calls
directly, needs no server and no Galaxy SDK version to match, and the game
unlocks under its Steam API names. Before the swap, every executable in the
game's binaries must import nothing from the DLL that Goldberg lacks. Hydra
creates `steam_settings/steam_appid.txt` with the Steam app id next to it and
writes `steam_settings/achievements.json` from the catalogue before the game
starts (the icons follow in the background): Goldberg only unlocks the
achievements that file lists, and the list needs a signed-in Hydra account.
Unlocks land in `%APPDATA%\GSE Saves\<appid>\achievements.json`, which the
Goldberg finder already reads (in the prefix on Linux).

### Galaxy SDK versions without a build

UniverseLAN ships one build per Galaxy SDK version, and builds are not ABI
compatible across versions: each implements the SDK's C++ interfaces, whose
virtual method order changes between versions. For a version with no build,
another one is used only when one of these shows it matches:

1. **UniverseLAN's own compatibility table.** Its README ("Galaxy SDK
   Backwards Compatibility List") lists, per build, the SDK versions it works
   with, e.g. build 1.152.11 for 1.152.10 and 1.152.11, build 1.148.3 for
   1.148.3 and 1.148.4. Entries marked `?` are not used.
2. **The interfaces.** UniverseLAN vendors the SDK headers per version
   (`Source/DLLs/<version>/galaxy/*.h`). Hydra compares the nearest builds
   below and above in the same major.minor (only the files whose git blobs
   differ). If their interfaces are identical, the version in between has
   them too. If they differ only by whole virtual methods the SDK itself
   implements, the original DLL decides: GOG's DLL writes its method names
   into its log messages, so the side whose added methods all appear among
   the DLL's strings (and the other side's none) is the match. A changed
   signature, a changed listener (implemented by the game, so absent from the
   DLL), or mixed evidence leaves the game alone.

Either way, the replacement must also export every function the original
does. The verdict is kept per original DLL in
`<userData>/gog-achievements/universelan/fallbacks.json`, and the Tools row
names the build ("UniverseLAN 1.152.11 is used for Galaxy SDK 1.152.10").

Measured on build 813 (2026-12-02): of the 68 pairs of consecutive vendored
versions, none has identical interfaces, so the header rule alone rarely
applies. For MOLE's 1.152.10, 1.152.9 and 1.152.11 differ only by three
methods 1.152.11 adds to `IStats` (`GetAchievementsNumber`,
`GetAchievementName`, `GetAchievementNameCopy`); all three are strings in
MOLE's 1.152.10 DLL and none in UNSIGHTED's 1.148.3, so 1.152.10 matches
1.152.11, which is also what UniverseLAN's table says. Export tables say
nothing here: 1.152.9's and 1.152.11's are both identical to the original's.

### Games that ship an old C++ runtime

UniverseLAN is built with Visual Studio 2022 17.10 or newer, whose
`std::mutex` needs `msvcp140.dll` 14.40 or newer. A game that ships an older
one next to its executable or the Galaxy DLL loads that instead, and
UniverseLAN crashes on its first lock (Battle Brothers ships 14.0.23506 and
exited with code 5 at start). On Linux, while UniverseLAN is in place, such a
game runs with Wine's own runtime (`WINEDLLOVERRIDES=msvcp140=b`, added before
the game's own launch options so they still win); on Windows it is left alone
with that reason.

### What each owner's game does

Checked 2026-12-02 on copies of the owner's installs:

| Game            | Galaxy                                                | Result                                                                                                                                                                    |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UNSIGHTED       | 1.148.3 x64, in the root and `UNSIGHTED_Data/Plugins` | UniverseLAN build 813; both DLLs swapped; the game signed in ("User SignedIn: True" in its log)                                                                           |
| Battle Brothers | 1.104.2 x86 in `win32`, old `msvcp140.dll`            | UniverseLAN build 813 with Wine's msvcp140; the server accepted the game; the 8 installed DLC in `DLC.ini`                                                                |
| MOLE            | GOG Steam wrapper 1.2.24 over Galaxy 1.152.10         | Goldberg; the wrapper swapped, `steam_settings/steam_appid.txt` 4064510, Goldberg started (`GSE Saves` created); `Galaxy64.dll` untouched, as only the wrapper imports it |
| Cold Waters     | none                                                  | "This GOG build has no Galaxy SDK"; nothing to track (no achievements on Steam either)                                                                                    |

Achievement names: UNSIGHTED passes the same string to `GiveSteamAchievement`
and `GiveGOGAchievement`, and all 42 Steam API names are in its assembly.
Battle Brothers' scripts call one engine binding, `updateAchievement`, in
both builds; their strings are partly obfuscated, but those in plain text sit
where they unlock (`BagAHag` in the hexe's script). MOLE goes through
Goldberg, so its names are Steam's. No mismatch was found.

UNSIGHTED re-sends every achievement in its save to GOG at the title screen,
so achievements earned before UniverseLAN are recovered there. Other games
only report what is unlocked from then on.

### Not yet

- A game update that replaces the swapped DLL is swapped again at the next
  launch; the update itself does not know about the swap.
- Two GOG games needing different UniverseLAN builds cannot run at once.
- Goldberg needs `achievements.json`, which needs a signed-in account; signed
  out, the wrapper is still swapped but nothing unlocks.
