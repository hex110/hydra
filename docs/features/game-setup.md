# Game setup

Hydra prepares a game as soon as it becomes playable instead of waiting for
its first launch. Setup runs automatically when:

- a download finishes and Hydra finds the game's executable,
- you pick or change a game's executable in **Game options**,
- a library scan finds the game (see [Library scanning](library-scanning.md)),
- an update was installed over the game (see [Game updates](updates.md)).

Games are set up one at a time in the background. Setup never runs for games
installed by Steam or Epic, since those launchers own their files.

Settings live in **Settings → Proton and Wine → Game setup**.

## Steps

Setup runs these steps in order. One failing step is logged and the rest still
run.

| Order | Step                 | What it does                                                                                                                                                                                                                                     |
| ----- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 50    | Installed version    | Records which release is installed, for [updates](updates.md).                                                                                                                                                                                   |
| 100   | Wine prefix          | Linux, Windows executables only. Creates the game's prefix with `umu-run createprefix`, using the game's Proton version or the default one. Skipped if the prefix is already valid, or when **Create the game's Wine prefix right away** is off. |
| 150   | GOG DLC              | Linux, GOG builds only. Runs the DLC installers that came with the download. See [GOG DLC](#gog-dlc).                                                                                                                                            |
| 200   | OnlineFix            | Linux, Windows executables only. Detects OnlineFix in the game folder and copies Steam's client files into the prefix. See [OnlineFix games](online-fix.md).                                                                                     |
| 300   | Save import          | Linux, Windows executables only. Looks for the game's saves and achievements on Windows installs and imports them or asks first. See [Save and achievement import](save-import.md).                                                              |
| 440   | ReShade              | Applies your ReShade settings to the game's `ReShade.ini`, if it has one. See [ReShade overlay key](#reshade-overlay-key).                                                                                                                       |
| 450   | RenoDX               | Installs ReShade and the game's RenoDX HDR mod when the game has one. See [RenoDX](renodx.md).                                                                                                                                                   |
| 500   | OptiScaler           | See [OptiScaler](optiscaler.md).                                                                                                                                                                                                                 |
| 900   | Post-install command | Runs your command once per game. See below.                                                                                                                                                                                                      |

Prefix creation shares a lock with game launches, so launching a game while its
prefix is still being created waits for that instead of starting a second
`umu-run`.

## Setup log

Each game's **Compatibility** options show a **Setup log**: every step, what
it did the last time it ran or why it was skipped, when, and how long it took.
For example "OnlineFix found (proxy DLLs: winmm). Copied 5 Steam client files
into the prefix", or "Skipped: automatic installation is turned off in
Settings → OptiScaler". A failed step shows its error. When setup did not run
at all, the log says why (no executable yet, or the game belongs to Steam or
Epic).

The log keeps the latest result of each step, so re-running one step leaves
the others' entries alone. It is stored with the game (`setupLog`).

The OptiScaler entry can also come from the check before each launch: it
records OptiScaler files that were removed outside Hydra and whether they were
restored (see [OptiScaler](optiscaler.md#files-removed-outside-hydra)).

### Running one step again

**Run again** next to a step runs only that step, as a manual run:

- **Wine prefix** creates the prefix even when automatic prefix creation is
  off.
- **GOG DLC** installs DLC that is still missing, even when installing without
  the wizard is off.
- **OnlineFix** detects the files again and copies any missing Steam client
  files.
- **ReShade** applies the settings to `ReShade.ini` again, for example after
  you edited them.
- **RenoDX** checks the game even when automatic installation is off, and
  installs the mod if there is one. Opt-outs still apply.
- **OptiScaler** checks the game even when automatic installation is off,
  and installs it if the game qualifies. Opt-outs still apply.
- **Post-install command** runs the command again even if it already ran.

**Run game setup** runs every step this way.

## GOG DLC

GOG's offline installers come one per product: the game, and each DLC on its
own. After the game is installed, this step runs the DLC installers from the
same download, one at a time and unattended, in the game's prefix.

- **Which installers.** Files the installer check accepts
  (`listInstallers`) whose version resource says `GOG.com` and that are Inno
  Setup. The product must be named after the game ("Game - Expansion",
  "Game: Expansion") or sit in a `DLC`, `Expansions` or `Addons` folder, so
  another game in a bundle ("Game 2") is left alone.
- **What is installed already.** Each GOG product leaves a
  `goggame-<id>.info` in the game folder with the same name and build id as its
  installer. DLC that has one is skipped, unless it is from an older build and
  the installer matches the game's current build. An older installer never
  replaces newer files.
- **When it does not install.** The game is running, or **Settings → Proton
  and Wine → Game setup** has installing without the wizard turned off. The
  Setup log names the DLC; **Run again** installs it.
- **Launching meanwhile.** A launch waits for a DLC installer that is running,
  because it ends any Wine process left in the prefix.
- **Installing a newer version** with **Run installer** over a game that already
  has an executable runs only this step afterwards.

The step checks the info files again afterwards and lists DLC that did not
install. Native Linux builds (`.sh` installers) and Windows are not covered.
The code is `gog-dlc.ts` (which installers) and `gog-dlc-step.ts` in
`src/main/services/game-setup/`.

## Preparing prefixes for existing games

**Prepare missing prefixes** queues setup for every library game that has a
Windows executable but no valid prefix. The count next to the button is
recalculated when the page opens and after the queue finishes.

A single game can be set up again from **Game options → Compatibility → Run
game setup**. This also re-runs the post-install command.

## ReShade overlay key

ReShade opens its overlay with Home, which many keyboards lack. The ReShade
step sets the overlay key to **F10** in the `ReShade.ini` next to the game's
executable. It only touches games that already have that file, such as one with
ReShade installed by hand; [RenoDX](renodx.md) writes the same settings when it
installs ReShade itself.

The settings are an INI fragment edited in **Settings → RenoDX → ReShade
settings**, like OptiScaler's overrides. See
[ReShade settings](renodx.md#reshade-settings) for the default and the format.
A key set in the overlay is replaced the next time the step runs.

## Post-install command

A shell command (`/bin/sh -c` on Linux, `cmd.exe /c` on Windows) that runs once
per game after its prefix is ready. Its working directory is the folder of the
game's executable, and it receives:

| Variable                          | Value                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `HYDRA_GAME_TITLE`                | Game title                                                                      |
| `HYDRA_GAME_SHOP`                 | `steam`, `custom`, …                                                            |
| `HYDRA_GAME_OBJECT_ID`            | Store ID (the Steam app ID for Steam games)                                     |
| `HYDRA_GAME_DIR`                  | Folder containing the executable                                                |
| `HYDRA_GAME_EXECUTABLE`           | Full executable path                                                            |
| `HYDRA_SETUP_REASON`              | `download-complete`, `executable-changed`, `library-scan`, `update` or `manual` |
| `WINEPREFIX`, `HYDRA_WINE_PREFIX` | The game's Wine prefix (Wine games only)                                        |
| `PROTONPATH`                      | The Proton version Hydra would launch with, if one is selected                  |

The command is recorded as done for a game only when it exits with code 0, so a
failing command is retried the next time setup runs. Commands are stopped after
15 minutes. Output is appended to `post-install-<object id>.log` in Hydra's
logs folder.

Example: importing Windows save files into each new prefix.

```sh
~/.local/bin/import-saves --game "$HYDRA_GAME_TITLE" --prefix "$WINEPREFIX"
```
