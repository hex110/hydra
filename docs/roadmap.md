# Hydra Plus roadmap

What we plan to add or fix. Shipped features are documented in
`docs/features/`; move an item there (and out of this file) when it ships.

## Fix first

- [ ] **Crash loop when resuming an in-place extraction.** Found 2026-12-06.
      Extracting `Sovereign.Tower.Build.26789456.7z` (a solid 7z, 2.35 GB out
      of 961 MB) in place crashed Hydra Plus on a native `tokio-rt-worker`
      thread (`SIGTRAP`, memory climbing to 4–6 GB within ~20 s; one core dump
      was 29 GB). The download stayed flagged `extracting` with
      `inPlaceArchives` set, so every start resumed it
      (`[Startup] Resuming interrupted extraction`) and crashed again, until
      the DB entry was edited by hand. The journal had `"resume": null` while
      the archive was already cut back (904 MB of 961 MB), which is the
      suspect in `hatchzip-core` 0.1.8
      (`native/hydra-native/src/in_place_extraction.rs`); the core dump had no
      symbols, so the cause isn't confirmed. To do: reproduce with a solid 7z
      of that size; find the allocation that runs away; fix or bound it.
      Whatever the cause, a crash must not repeat on the next start: record
      the resume attempt before running it, and after a crash mark the
      extraction failed instead of resuming it.

## Principles

Decided 2026-10-31. Hydra Plus is for anyone playing on Linux, not only the
developer's machine: the same app has to be easy on a high-end desktop with
an HDR monitor and on an older laptop with neither (both run Hyprland).
Weigh every change against these, in this order:

1. **It just works.** Finding a game in the catalogue, adding it, downloading
   it and playing it takes no setup and no knowledge of Wine, Proton or
   prefixes. Prefixes, saves and achievements are managed automatically.
   When something can't work on this machine, the app says so and why,
   instead of failing silently.
2. **Tools are one switch away.** HDR, OptiScaler, GameMode, MangoHud, the
   OnlineFix, Denuvo and generic crack setups and the other tools turn on
   from the game or the defaults page and install whatever they need
   themselves. Auto picks what fits the game and the machine, with a reason.
   Cloud backup is optional, but easy to set up and free.
3. **One app for the whole workflow.** Hydra is also the record of
   everything you have played: playtime, play dates, ratings and status,
   tracked by Hydra itself, with imports (Steam, Floppy, Backloggd, …) and
   two-way sync where the other side allows it (Floppy). The design is one
   consistent, good-looking app with connected pages, comparable to Steam
   and Playnite.

## Order

Work top to bottom. Each phase is roughly one release; the items are described
in the sections below.

1. **Updates.** Finish the install → update loop. Shipped:
   [Game updates](features/updates.md), backups in
   [Save import](features/save-import.md#backups). What is left (installer
   releases, rollback, crash recovery) is phase 25.
   1. [x] Store the installed version
   2. [x] Better version stripping
   3. [x] Update detection
   4. [x] Update a game in place
   5. [x] Backup cleanup, with backup sizes
   6. [x] Steam games: updates through Steam, the beta a game follows, other
          launch entries ([Steam games](features/updates.md#steam-games),
          [Steam launch options](features/launch-rules.md#steam-launch-options))
   7. [x] A Steam button in the header ([Steam in the
          header](features/steam-history.md#steam-in-the-header))
2. **Setup you can see and fix.** Shipped: setup log and per-step re-runs in
   [Game setup](features/game-setup.md#setup-log), the per-game switch in
   [OnlineFix](features/online-fix.md), the preview in
   [Launch rules](features/launch-rules.md#launch-command-preview).
   1. [x] Per-game OnlineFix switch
   2. [x] Setup log per game
   3. [x] Run a setup step again
   4. [x] Launch command preview
3. **Proton and launch options.** Shipped:
   [Proton builds and launch tools](features/proton-and-launch-tools.md)
   (built-in MangoHud editor chosen over GOverlay; the upscaler line covers
   OptiScaler games), per-game OptiScaler versions in
   [OptiScaler](features/optiscaler.md).
   1. [x] Proton manager
   2. [x] Proton version in launch rules
   3. [x] GOverlay vs a built-in MangoHud editor (decision)
   4. [x] GameMode and MangoHud settings
   5. [x] Gamescope as a launch-rule action
   6. [x] Upscaler and frame-gen indicator
   7. [x] OptiScaler per game
   8. [x] Prefix tools
4. **Small fixes.** Cheap items batched into one release. Shipped:
   [Game page and interface](features/game-page.md), ignored and skipped
   folders in [Library scanning](features/library-scanning.md), free space
   and Steam links in [Downloads](features/downloads.md).
   1. [x] One name for the options dialog
   2. [x] Move pin and favourite
   3. [x] Open elsewhere
   4. [x] Ignore a folder
   5. [x] Explain skipped folders
   6. [x] Mark missing games
   7. [x] Check free space
   8. [x] Paste a Steam link
   9. [x] Middle-click autoscroll
5. **Launch tool conflicts.** Outside wrappers that manage the same game
   folder as Hydra. Shipped: the launch check and wrapper warnings in
   [OptiScaler](features/optiscaler.md#files-removed-outside-hydra),
   [launcher redirects](features/proton-and-launch-tools.md#launcher-redirects).
   vkBasalt and lsfg-vk moved to "Not scheduled yet" (not used, 2026-10-19).
   1. [x] Check OptiScaler files at launch
   2. [x] Warn about wrappers that manage OptiScaler
   3. [x] Launcher redirects
6. **Fixes from other forks.** Bugs other forks fixed that are confirmed on
   our code ([fork survey](fork-survey.md)), plus cheap improvements.
   Shipped: [Steam shortcuts](features/proton-and-launch-tools.md#steam-shortcuts),
   [`hydralauncher://` links](features/browser-addon.md#hydralauncher-links),
   [cancelling downloads](features/downloads.md#cancelling), the rest in
   [Game page and interface](features/game-page.md#fixes).
   1. [x] Add to Steam keeps Hydra's prefix
   2. [x] Hydra links reach Hydra Plus
   3. [x] Library refreshes after a playtime change
   4. [x] Catalogue survives failed requests
   5. [x] Achievements without metadata
   6. [x] Cap achievement bursts
   7. [x] Pause videos while hidden
   8. [x] Gamescope follows the display
   9. [x] Keep files when cancelling
   10. [x] Open the window sooner (measure first)
7. **Library.** Shipped: [Library](features/library.md), automatic rescans
   in [Library scanning](features/library-scanning.md#rescan-automatically),
   details, genres and artwork in [Game page](features/game-page.md#details).
   1. [x] Play status
   2. [x] Genres
   3. [x] Source tabs
   4. [x] Sorting
   5. [x] Library filters (OpenCritic dropped: the API has no source for
          it; Metacritic comes from Steam's store data)
   6. [x] Rescan automatically
   7. [x] Collections
   8. [x] Download state on cards
   9. [x] Hide duplicates
   10. [x] Edit metadata
8. **Home page.** Shipped: [Home page](features/home.md).
   1. [x] Redesign around your own games
   2. [x] Play heatmap and streaks
   3. [x] Personalised suggestions (from Hydra's own play history and
          similar-games list; Backloggd and IGDB moved to "Not scheduled yet")
9. **Design and QoL.** Library, home page, catalogue and game page,
   compared with Steam and Playnite (2026-10-20). The first eight are the
   cheapest fixes for the most friction; the rest follow by page.
   1. [x] One name per context-menu entry
   2. [x] Quieter cards
   3. [x] Visible installed filter
   4. [x] Play from the card
   5. [x] Library state in the catalogue
   6. [x] Updates and downloads on the home page
   7. [x] Multi-select
   8. [x] Wishlist with download alerts
   9. [x] Steady library header
   10. [x] One filter system for sidebar and library
   11. [x] Card size slider
   12. [x] Local collections
   13. [x] Saved filters
   14. [x] Group by
   15. [x] Details pane
   16. [x] Keyboard navigation
   17. [x] Surprise me from your library
   18. [x] Notes per game
   19. [x] Library statistics
   20. [x] Recently added shelf
   21. [x] News for your games
   22. [x] Almost done shelf
   23. [x] Customisable home shelves
   24. [x] Friends activity
   25. [x] Catalogue grid view
   26. [x] Hover previews
   27. [x] Catalogue front page
   28. [x] More data on catalogue rows
   29. [x] Load more and keep your place
   30. [x] Your stats on the game page
   31. [x] DLC and news on the game page
   32. [x] Your other copies on the game page
   33. [x] Check slow covers while signed out
10. **Tracking with Floppy and Steam.** Floppy is the record of what you
    played, rated and planned; Steam is a source; Hydra is the view and the
    launcher. Shipped: [Floppy sync](features/floppy.md),
    [Steam history](features/steam-history.md).
    1. [x] Push playtime, status and wishlist to Floppy
    2. [x] Pull status, rating and wishlist from Floppy; rating on the game page
    3. [x] Steam playtime, achievements with unlock dates, activity deltas
    4. [x] Steam games you own appear in the library as uninstalled entries,
           with their history (opt-in; [Steam history](features/steam-history.md))
    5. [x] Floppy-only games (played outside Steam) added to the library,
           matched to the catalogue ([Floppy sync](features/floppy.md))
    6. [x] Background tasks on the Downloads page
    7. [x] Completion suggestions: offer Finished at 100 % achievements or at
           the How Long to Beat main-story time
    8. [ ] ~~Per-session history pushed to Floppy~~ Declined: Floppy would
           count each day as a replay ([why](features/floppy.md#why-there-is-no-per-session-history))
    9. [x] Steam wishlist and release notifications ([Steam history](features/steam-history.md#steam-wishlist))
    10. [x] Fix a wrong or missing Floppy match from the game's options
    11. [x] Polish: remove what an import added, failure reasons with Try again,
            settings as integration cards, imported games become yours once
            downloaded or launched
11. **Hydra without an account.** Everything works signed out; the Hydra
    account becomes an optional setting, off by default. Decided 2026-10-26;
    details in [Hydra without an account](#hydra-without-an-account).
    1. [x] Remove the upstream Steam integration (1532fec85)
    2. [x] SteamGridDB with your own API key (66418f1a1)
    3. [x] Account-only features shown only when signed in (95a886cda)
    4. [x] One "Hydra account" setting (95a886cda)
    5. [x] Self-hosted saves: folder target ([Save sync](features/save-sync.md))
    6. [x] Self-hosted saves: rclone target
    7. [x] Self-hosted saves: automatic sync and conflicts

    Shipped: [Hydra account](features/account.md),
    [Save sync](features/save-sync.md).

    Also shipped with the save store: a Cloud settings tab with a Cloudflare R2
    guide, playtime, status and wishlist sync between devices
    ([Library sync](features/save-sync.md#library-sync)), a commit protocol
    that needs no atomic create on rclone, and storage retention and cleanup
    ([Storage](features/save-sync.md#storage)).

12. **See and steer what Hydra does to a game.** Added 2026-10-29: the tools
    on top of games (HDR, RenoDX, OptiScaler, OnlineFix, …) each grew their own
    settings page, options tab, automatic switch and opt-out, and nothing shows
    what a launch will do or what a run did. Details in
    [See and steer what Hydra does to a game](#see-and-steer-what-hydra-does-to-a-game).
    RenoDX plan phases 5–7 wait until this is done.
    1. [x] Run history and diagnostics ([Game runs](features/game-runs.md))
    2. [x] Capabilities: Auto, On, Off, with a reason
           ([Tools and fixes](features/game-tools.md); the Proton build and
           frame generation move to item 3)
    3. [x] Dependencies and a checked first run
           ([Dependencies](features/game-tools.md#dependencies),
           [first run](features/game-tools.md#the-first-run-is-checked);
           frame generation as a capability was not done)
    4. [x] Compatibility overview and one defaults page
           ([Defaults](features/game-tools.md#defaults-for-every-game),
           [overview](features/game-tools.md#games-and-tools); no "skipped
           automatically" filter)
    5. The in-game overlay moved to phase 18 (2026-10-31).
13. **One app, easy for everyone.** Added 2026-10-31, measured against the
    [Principles](#principles), with upstream 4.3.0 in view so nothing is
    built that the merge in phase 14 brings anyway. Details in
    [One app, easy for everyone](#one-app-easy-for-everyone).
    1. [ ] Review pass: fresh install, signed out, on a modest machine
    2. [ ] Fix what the review found
    3. [ ] Auto fits the machine
    4. [x] Settings regrouped (six groups)
    5. [x] Export and import settings ([Moving settings](features/settings-transfer.md))
    6. [x] Cloud backup without friction (rclone download, R2 Connect form, backup failures on cards and the home Backups shelf; restore on a new device already happens before the first launch)
    7. [x] Shared patterns for every page ([Patterns across pages](features/game-page.md#patterns-across-pages))
    8. [ ] Catalogue (the redesign continues as phase 20)
    9. [ ] Library, and tracking without Floppy
    10. [ ] Home page
14. **Merge upstream 4.3.0.** Fit upstream's new features into the
    principles and the reworked interface. Details in
    [Upstream 4.3.0](#upstream-430). Merged 2026-11-01 (b53fbd333);
    the follow-ups are listed there.
    1. [x] Merge, keeping our library, sidebar, Downloads page and game
           page sidebar
    2. [x] Screenshot hotkey moved to F12 (F10 stays ReShade's)
    3. [x] Leaderboards hidden while signed out
    4. [ ] Follow-ups: virtualised sidebar list, CDN covers on library
           cards, screenshots on the game page
15. **More save sources.**
    1. [ ] Heroic and Lutris
    2. [ ] Ludusavi backups
    3. [ ] Steam's own prefixes
    4. [ ] Steam Cloud
    5. [ ] Hydra cloud account
16. **Distribution.**
    1. [ ] pacman updates
    2. [x] Sign the browser add-on
    3. [ ] Translations
17. **Mods.** Native mod support. Design: [Mods](mods-design.md)
    (Nexus browsed without a key, downloads through TorBox, staging and
    linked deploys).
    1. [x] Mod store: staging, deploy, backups, install from file
    2. [x] Nexus source and TorBox downloads
    3. [x] Mods page, sidebar section, updates ([Mods](features/mods.md))
    4. [x] `nxm://` links
    5. [x] Requirements (listed and flagged, not installed by themselves)
    6. [x] FOMOD options (an installer window with the FOMOD's pages)
    7. [x] Profiles (several mod lists per game, switch redeploys)
18. **In-game overlay** (was phase 12 item 5). Design:
    [In-game overlay](overlay-design.md).
    1. [x] In-game notices through MangoHud ([In-game notices](features/in-game-notices.md))
    2. [ ] Overlay panel on a hotkey (decide where it draws with the owner)
    3. [ ] ReShade add-on for ReShade games
19. **Mods that work in each game.** Added 2026-11-01. Phase 17 puts files in
    the right folder; this phase makes each game load them, for a user
    without Nexus Premium, and makes modding part of Hydra. Spec and plan:
    [Mods, phase 19](mods-phase-19.md) (start there); research:
    [Mods: research](mods-game-support-design.md). Status on 2026-11-11
    (from a review of the code and docs): steps 1–3 are done, 4, 5 and 9
    are partly done, 6–8 and 10–12 have not started.
    1. [x] Research the open-source managers and mod sites
    2. [x] Modding as part of Hydra: activity log and Copy report, Play
           (modded) split button, mods in run records, mod downloads in the
           Downloads queue, states, Settings → Mods
    3. [x] Game support definitions, Thunderstore data for 372 games,
           Valheim first (376 games on 2026-11-04; exe names many games use
           are no longer matched, 2026-11-11)
    4. [ ] Loaders installed and started automatically (BepInEx, SMAPI,
           script extenders, REFramework), proxy DLL clash check. Done:
           BepInEx 5/6 and MelonLoader, the clash check (2026-11-04). Open:
           SMAPI and script extenders (they start through their own exe),
           REFramework (`dinput8.dll`), UE4SS, 32-bit Unity games. Hydra
           already recognises these loaders from a game's Nexus mods and
           names them; it can't install them.
    5. [ ] Load order and the game's own list: `plugins.txt`, LOOT, manual
           order, generic dependency order, Baldur's Gate 3. Done: manual
           order and the generic dependency sort. Open: `plugins.txt`, LOOT,
           Baldur's Gate 3's and RimWorld's own lists.
    6. [ ] Files in the Wine prefix
    7. [ ] Did it load: the loader's log after a run
    8. [ ] Downloads without Premium: TorBox for big files, the limit shown,
           Prism-style manual queue with the Downloads folder watched. Today
           a Nexus download needs a TorBox token; without one the user
           downloads by hand and uses Install from file.
    9. [ ] Install knowledge in layers: content preview, archive clues,
           optional AI plan, shared install plans. Done: Nexus loader
           evidence, the placement dialog, placement examples, the
           description reader (not yet wired into placement). Open: the
           rest of step 9 in [Mods, phase 19](mods-phase-19.md).
    10. [ ] More sources: Thunderstore, GameBanana, ModDB, Modrinth last
    11. [ ] Modpacks: Thunderstore, Nexus Collections, export a profile
    12. [ ] Prism's comforts: details page, update all, requirements with
            the mod, game-version filtering
    13. [x] Game updates and mods (2026-11-11): mods taken out while an
            update is compared and installed and put back after; each mod
            notes the game version it was installed for; mod files replaced
            outside Hydra are kept; Nexus mods checked after an update
    14. [ ] Check against real use what is so far only tested in the
            sandbox or unit tests: MelonLoader, a Mono Unity game, a Nexus
            download through TorBox, a Nexus description in the placement
            dialog, a real game update of a modded game
    15. [ ] FOMOD conditions Hydra doesn't evaluate: other mods' plugin
            files (only "missing" is known) and game version checks (taken
            as met)
20. **Catalogue: Discover, Charts, Browse.** Added 2026-11-03 from the
    owner's design pass over the catalogue (continues phase 13 item 8).
    Spec and plan: [Catalogue, phase 20](catalogue-phase-20.md) (start
    there; every step names its files and how to check it).
    1. [x] One store card, row and shelf for every store game; the white
           skeletons, shelf scrollbars and AnkerGames subtitles fixed
    2. [x] Discover, Charts and Browse tabs; Browse toolbar; one Hide my
           games switch for all tabs
    3. [x] Filter sidebar: counts per tag and genre in grey, ordered by
           count, From your library, no software genres, searchable
           developers, drawer on narrow windows
    4. [x] Store data in the main process: Steam store items, charts and
           daily snapshots, SteamSpy, ProtonDB, steamcmd build dates
    5. [x] Charts: playing now, most played, trending, singleplayer, 30 and
           90 days, top releases, best rated, as one sortable table
    6. [x] Recommender: taste profile from the whole library (idle playtime
           at 10 %, ratings, status, cap per game), candidates from Steam's
           "More like this" and tag searches, re-ranked
    7. [x] For you with the Tune panel: Based on, Avoid tags, Leans toward,
           sliders, filters, presets, Not interested
    8. [x] Discover grouped by purpose (For you, Popular now, New, Explore),
           See all on every shelf
    9. [x] Home suggestions on the same recommender and card
    10. [x] Docs: catalogue, home, patterns table
21. **Catalogue: groups, one rating, cache first.** Added 2026-11-03 from
    the owner's use of phase 20. Spec and plan:
    [Catalogue, phase 21](catalogue-phase-21.md) (start there; it also
    records what other recommenders and stores do).
    1. [x] One Hydra rating: Steam reviews adjusted for their count, with
           Metacritic, used by every sort, chip and chart
    2. [x] Cache first: Discover, Charts, For you and home suggestions open
           with what was known before and refresh in place
    3. [x] Charts as metrics, with a release period filter; Best rated and
           Most reviewed per period, Most anticipated; Steam's stale top
           releases dropped
    4. [x] Browse: Steam's store search for excluded tags and Best rated,
           include/exclude tags, players, decades, saved searches
    5. [x] Recommender in groups: catalogue-wide tag rarity, named taste
           groups, the anchor rule for rare tags, Mix all, weekly freshness,
           seen-and-skipped decay; idle tags in the default avoid list
    6. [x] For you around groups: every game in Based on, Games and Tags
           modes, More like this from the game page
    7. [x] Feedback: Not interested with a reason, Already played, moods
    8. [x] Discover opens on the recommender; group shelves replace
           Because you played; Outside your usual
    9. [x] Docs
22. **Catalogue: groups you can shape, newer games first.** Added 2026-11-03
    from the owner's use of phase 21. Spec: [Catalogue, phase 22](catalogue-phase-22.md).
    1. [x] Last 90 days removed; recent play still counts up to twice
    2. [x] Newer games first: popularity per year since release, a stronger
           Older ↔ Newer slider leaning newer by default
    3. [x] Groups split by how games are played, and when too spread out
    4. [x] Leave out multiplayer games, for all groups and per group
    5. [x] Hide a group, refine a group, build a group around games
23. **Downloads: one activity list.** Added 2026-11-06 with the owner.
    Spec and plan: [Downloads redesign](downloads-redesign.md) (start there).
    1. [x] Shared progress bar and activity row
    2. [x] One action language: ✕ to clear or ignore, one primary, the rest
           in ⋮
    3. [x] Now, Up next, Needs you, Recent
    4. [x] Bottom bar: what's happening now, +N more, needs you
    5. [x] Jobs that outlive their page (Proton, bulk tools, imports,
           backups) on the Downloads page
    6. [x] Polish: keyboard, narrow windows, loading
    7. [x] Docs
24. **Download to playable: sources and fixes.** Added 2026-11-07 from the
    owner's night of downloads and a review of the pipeline. The map and
    the "which fix goes where" guide: [Fixing games](features/fixing-games.md).
    1. [x] AnkerGames: Direct over mirrors, short archive names, **Choose
           the downloaded file…**
    2. [x] TorBox: a link it can't fetch gives way to the next one
    3. [x] **Download from another source** on unfinished downloads
    4. [x] One installer check; no executable guess while an installer is
           there; repack tools never guessed
    5. [x] One list of setup steps; new launch-rule presets reach saved
           lists
    6. [x] The fixing-games guide
    7. [ ] Crack detection as a table (`markers`, `proxyDlls`,
           `keepSteamBridge`), OnlineFix and UCOnline as its first entries,
           then RUNE/CODEX-style loaders
    8. [ ] Hydra's launch DLL overrides as a list of contributors in
           `launch-additions.ts` instead of a hand-written call per tool
    9. [ ] One "is this downloader set up" helper for the download dialog,
           download options and the Downloads row (Big Picture has one)
    10. [ ] A downloader table (name, URI prefixes, multi-part, TorBox) that
            the hoster lists derive from; fork hosters first, upstream ones
            left until the next upstream merge
    11. [ ] Unattended NSIS and MSI installers, each tested with a real one
    12. [ ] Ask for an archive password when the known ones fail
25. **Updates that keep what you added.** Added 2026-11-11 after the
    mods-and-updates work, from a review of what the update flow and the
    game-folder tools still lack. Shipped first:
    [Game updates](features/updates.md) now take mods, OptiScaler, ReShade
    and the widescreen patch out and put them back, and keep files replaced
    outside Hydra.
    1. [x] Mods and tools survive an in-place update; generic exe names no
           longer match a game support definition
    2. [x] Say before the update what it takes out and puts back; the
           notification says what happened
    3. [ ] Updates from installer releases (`setup.exe`: FitGirl, DODI and
           most repacks). Today Hydra refuses and asks the user to run the
           installer into the game's folder by hand; for a repack library
           this is the common case. Builds on unattended installers
           (phase 24 item 11)
    4. [ ] Roll back an update: keep the files an update replaces until the
           new version has been played, with **Undo update**. Saves are
           backed up today; the old game files are not
    5. [ ] Recover from a crash mid-update: tools left in
           `.hydra-update-stash/` are put back on the next start
    6. [ ] Lift tools before extracting when an update extracts straight
           into the game folder; today a tool file the update changed is
           overwritten there and the tool is left incomplete
    7. [ ] Version matching across sources that number releases
           differently; today it falls back to upload dates and can miss an
           update or offer a wrong one
    8. [ ] An end-to-end check with a real game: a modded game with
           OptiScaler and the widescreen patch updated in place; look at the
           update dialog's line and the notification on screen
    9. [ ] Widescreen patch: check it loaded after the first run, and
           follow newer patch builds (pinned today)

Why this order:

- Updates come first: they were already next, and in-place updates need the
  stored version and create backups, so those items ship together.
- Phases 2–3 build on each other: the setup log is what "run again" and the
  launch preview hang off, and the preview is the debugging tool for every
  launch-rule action in phase 3. Pick the Proton build before rules can use it.
- Small fixes go before the library work so they don't wait behind it.
- Launch tool conflicts come next because they break games that already work:
  GOverlay's `bgmod` wrapper silently deleted Hydra's OptiScaler files
  (2026-10-18). The integrity check is cheap and catches any future cause.
- Fixes from other forks are bugs that already bite (Add to Steam swapping
  the prefix loses a game's setup and saves), so they go before new features.
- Play status leads the library phase because filters, sorting and the home
  page's "Clear your backlog" all read it. The home redesign needs the library
  data, so it follows.
- Design and QoL comes before the backend phases because it is what is felt
  every day, and it builds on the data phases 7–8 added (catalogue cache,
  play status, play activity). It is large; split it over several releases
  in the order listed.
- Hydra without an account comes before the other save work: self-hosted
  saves are the save store the other sources can feed, and with Floppy and
  Steam history shipped, the upstream Steam integration only duplicates them
  (both write a game's Steam playtime, differently). The cheap items go
  first, so the account is truly optional before the large saves work starts.
- Seeing and steering what Hydra does to a game comes before more tools:
  each new tool added another settings page, options tab and opt-out, and the
  owner fixes games by handing them to Claude Code, which needs a record of
  each run. Moving the tools onto one model first makes every later RHI
  feature a small addition instead of a new page.
- One app, easy for everyone, comes before more features: most features were
  built and tested on the developer's machine, signed in, with an HDR monitor
  and an RDNA4 card, and Hydra Plus now also runs on an older laptop. The
  review goes first so the fixes and the redesign work from one findings
  list. Settings come before cloud backup because its setup is a settings
  flow, and export follows the regroup because it is cheap once the settings
  stop changing shape. Shared patterns come before the page work so the
  catalogue, library and home are reworked once, in that order (the home page
  reads from the other two).
- The upstream merge follows phase 13: our interface is the one upstream's
  features have to fit into, so it should be settled first. Phase 13 checks
  each item against upstream 4.3.0 so no work is done twice.
- Save sources are independent of everything else; Heroic/Lutris and
  Ludusavi are cheap, Steam Cloud needs a Steam login, Hydra cloud waits on
  the account existing.
- Translations go last, once the settings pages stop changing.
- Mods and the in-game overlay come last at the owner's request
  (2026-10-31); mods are the largest item and need a design first.
- The catalogue redesign (phase 20) was added after them on 2026-11-03.
  It depends on nothing in phases 15–19, so it can be done before them if
  the owner wants. Inside it, the shared card comes first so every later
  step builds on it, the data layer comes before the charts and the
  recommender that read it, and Discover is regrouped last, once the shelves
  it needs exist.
- Phase 25 comes from the mods-and-updates work of 2026-11-11. Installer
  releases go first because they are the most common release format and the
  update flow refuses them; rollback and crash recovery follow because an
  update is the one action that overwrites a working game. Version matching
  and the end-to-end check close it out.
- Phase 21 follows phase 20 directly: it fixes what using it showed. The
  rating and the cache come first because every later step shows ratings and
  every surface reads the cache; the charts go before the recommender since
  they are smaller and fix a stale data source the recommender also uses.

## One app, easy for everyone

Decided 2026-10-31. Phases 1–12 added a lot quickly; this phase makes it one
app that works for someone who isn't the developer.

1. **Review pass.** Walk the whole path as a new user, on a fresh signed-out
   sandbox with no Floppy, no cloud store, no HDR monitor and no RDNA4 card,
   and again on the laptop (`hp-laptop-ari`): find a game, add it, download,
   set up, play, turn tools on, back up saves, track it. For every feature
   added since the fork, check that it explains itself, fails visibly when its
   requirement is missing (`hypr-hdr` needs Hyprland and an HDR monitor,
   RenoDX needs a Proton build with Wayland HDR), doesn't overlap another
   feature, and doesn't assume the developer's paths or hardware. Findings
   go into [Phase 13 review](phase-13-review.md) before any are fixed, marked
   bug, coherence or polish, with where upstream 4.3.0 already covers them.
   First pass done 2026-10-31 (26 findings, the first real umu runs among
   them). Walked on the desktop the same day: Floppy and the Steam history
   import from an empty library, save sync against R2 (a test path), and the
   first-run checks' log lines against RenoDX's source and real OptiScaler
   logs. Still to walk: the AnkerGames browser handoff.
2. **Fix the findings.** Bugs first, then coherence, then polish.
3. **Auto fits the machine.** Auto resolves from the hardware it runs on, not
   only the game: no HDR output means the HDR rule, the monitor switch and
   RenoDX are off with that reason; a GPU without FSR4 gets the OptiScaler
   setup that suits it; a low-end machine gets defaults that suit it. The
   reasons show on the Tools tab and the Games and tools page.
4. **Settings regrouped.** About 18 categories sit at one level today
   (Compatibility, Tool defaults, Games and tools, Launch rules, OptiScaler,
   RenoDX, Cloud, Save import, …). Group them by task (for example Library,
   Games and tools, Saves and sync, Accounts and integrations, App), give each
   setting one home the way the game page's ownership table does, and decide
   whether Games and tools is a page rather than a setting. Tool-specific
   pages keep only what isn't in Tool defaults.
5. **Export and import settings.** Launch rules, library folders, tool
   defaults and the rest in one file, for setting up another machine. After
   the regroup, since the file follows the settings' shape.
6. **Cloud backup without friction.** A short guided setup instead of a form,
   with the free options up front (a Syncthing or NAS folder; Cloudflare R2's
   free tier through rclone). The backup state shows where games are: the game
   page and the library card. A new machine offers the restore by itself, and
   conflicts are a clear choice between two dated versions.
7. **Shared patterns for every page.** Decide once, before the page work: one
   game card, one way to show a game's state (installed, update available,
   downloading, playing, backed up), one filter and sort system, and the
   links between pages (catalogue ↔ library ↔ game page ↔ home). The game
   page is the reference; record the patterns in `docs/features/game-page.md`
   next to the ownership table.
8. **Catalogue.** Gap list against Steam's store and Playnite (2026-10-31).
   Phase 9 already added the front page, grid view, hover previews, tags,
   library state on results, load more and kept scroll.
   - [x] Download from a result: a **Download** button on rows and cards
         that can be downloaded, and one option opening its settings directly.
   - [x] The best option marked **Recommended** in every download list.
   - [x] Sort by release date and rating (already there). ProtonDB tier
         dropped as a sort: the search API can't sort by it, and sorting one
         loaded page would mislead; the ProtonDB filter covers it.
   - [x] Wishlist from a result, next to **+**
         ([Library state](features/catalogue.md#library-state)).
   - [x] A header search that suggests games as you type, like Steam's
         (already there, signed out too).
9. **Library, and tracking without Floppy.** Gap list against Steam's and
   Playnite's libraries (2026-10-31). Hydra already tracks playtime (edited
   by hand in a game's options), play days, status, rating, notes,
   favourites and collections by itself; Floppy and Steam are optional
   sources and sync targets.
   - [x] A list view with sortable columns (Playnite's details view):
         playtime, last played, added, status, rating, size
         ([List view](features/library.md#list-view)).
   - [x] Started and finished dates on play status, shown in the game's
         **Your game** section ([Library](features/library.md#play-status));
         not in the statistics yet.
   - [x] Import installed games from Heroic and Lutris (Playnite's library
         importers), with their prefixes and playtime
         ([Heroic and Lutris](features/launcher-import.md)).
   - [ ] A Playnite library import (its database export), and Backloggd only
         if it gains an export (none as of 2026-10-26).
10. **Home page.** Gap list against Steam's library home (2026-10-31): it
    already has what to play next, updates and downloads, news, play
    activity, friends, customisable shelves and Get started.
    - [x] A backups line: when the last save sync ran and anything that
          failed, linking to the game ([Home](features/home.md#backups)).
    - [x] Games played recently on another device (from library sync), so
          the laptop's session shows on the desktop
          ([Home](features/home.md#on-your-other-devices)).

## Upstream 4.3.0

Released 2026-10-31. 1257 upstream commits since our fork point
(a22ec0220, 2026-10-16); 116 files are changed on both sides. v4.2.0 is
already merged. The parts that matter to us:

| Upstream change                                        | Needs an account    | For us                                                                            |
| ------------------------------------------------------ | ------------------- | --------------------------------------------------------------------------------- |
| Finished download → playable game guide (#2935)        | No                  | Overlaps game setup and "Installer detection"; merge into one flow                |
| Screenshot hotkey and capture (#2951–#2954)            | Upload only (check) | Defaults to **F10**, which is our ReShade overlay key; pick one                   |
| In-place archive extraction (#3009)                    | Server feature flag | Saves disk space; decide whether to enable it without the flag                    |
| Library covers from Hydra's CDN with ThumbHash (#3013) | Check               | Faster covers; check it works signed out                                          |
| 10k+ games performance (#3010)                         | No                  | Touches the library and sidebar we reworked; conflicts expected                   |
| Achievements redesign and sets (#3006)                 | No                  | Fit into the game page; don't redesign achievements in phase 13 before this lands |
| Leaderboards (#2959–#3025)                             | Yes, behind a flag  | Hide while signed out, like the other account features                            |
| Steam uninstall from the context menu (#2963)          | No                  | Built on the Steam integration we removed; port to Steam history if wanted        |
| Epic updates through Legendary, components and DLC     | Epic login          | Keep; Epic cards stay hidden while signed out                                     |
| Multi-part hoster mirrors (#3012)                      | No                  | Keep                                                                              |
| `LD_LIBRARY_PATH` no longer leaks into games (#3003)   | No                  | Bug fix we want                                                                   |
| Realtime RetroAchievements unlocks (#2942)             | RetroAchievements   | Keep, hidden while signed out                                                     |

Upstream also changed the Steam integration we deleted (Steam store session,
sync orchestrator); take our deletion there.

### How it was merged (2026-11-01)

- **Kept ours:** the library page and cards, the sidebar (one filter
  system with the library), the Downloads page (completed-download states,
  dismiss, updates and background tasks) and the game page sidebar. Our
  Steam integration deletion stands.
- **Took upstream's:** the achievements page redesign and sets (signed out
  it shows your local achievements under "Your achievements"; the points
  upsell is hidden), Epic updates through Legendary, the finished-download
  guide on the game page hero, the tracked installer run (a download still
  in its archive is shown in its folder instead), in-place extraction and
  multi-part hoster mirrors (upstream's feature flags, public, so they
  behave the same signed out), `LD_LIBRARY_PATH` not leaking into games.
- **Combined:** extraction keeps the free-space check and game setup after
  an executable is found; achievement notifications use upstream's module
  with our cap for large batches and notifications for unlocks without
  metadata.
- **Decided:** screenshots default to **F12** (Steam's key), F10 stays
  ReShade's overlay key; Leaderboards show only when signed in;
  AnkerGames moved from downloader 16 (upstream's FileKeeper) to 100, with
  a startup migration (`ankergames/downloader-migration.ts`).
- **Not wired in yet:** upstream's virtualised sidebar list (#3010; our
  library is ~800 games, measure before porting), library covers from
  Hydra's CDN with ThumbHash (#3013) on our cards, the game page's
  screenshots section, upstream's Downloads-page installer actions (the
  game page hero has them). Installer detection (Not scheduled yet) is
  covered by upstream's guide.

## Upstream 4.4.0

Released 2026-11-05; 321 upstream commits since 4.3.0 (17158ab3e). A full
merge conflicts in 81 files, most from upstream's UI pass (#3095: one 40px
title bar, no bottom panel), so the 2026-11-10 sync cherry-picked fixes only:

- **Taken:** rich text sanitised with DOMPurify and a generated CSP that
  restricts script sources (#3110, without upstream's release-bundle
  obfuscation), Gofile HTML replies (#3085), torrents that keep their peers
  on resume and stay out of temp during a metadata lookup (#3068, #3070),
  download-source migration fixes (#3050), the **Offline** source badge
  (#3066), an opt-in **Use native system window decorations** setting on
  Linux (#3057).
- **Needs a decision (a merge phase like 14):** the title-bar/bottom-panel
  UI pass (#3095) against our reworked pages, Recomps (PC ports of console
  games, #3051–#3072), PS4 emulation through shadPS4 (#3103) and the generic
  disc-emulator cloud saves (#3104), screenshot fast capture and failure
  notification (#3053, #3048), the achievement-animation fix (#3042, depends
  on #3048), hide community screenshots (#3049), the chat sidebar and
  official Hydra messages (#3074, #3084, account), missions and streaks
  (#2997, account).
- **Skipped:** release-bundle obfuscation (#3065; an open fork gains nothing
  and loses readable stack traces), Steam false-login (#3031; our Steam
  integration is deleted), upstream's version bump.

## Upstream 4.4.1

Released 2026-11-12; ten pull requests since the 4.4.0 survey (e0a7a7973).
Nearly all of it builds on work the 4.4.0 survey left for a decision, so the
2026-11-15 sync took one fix:

- **Taken (rewritten):** emulator-import profile merges read and write each
  game inside the library write queue, so a write queued at the same moment
  is not overwritten (from #3120).
- **Joins the 4.4.0 decision:** shadPS4 polish and PKG extraction (#3108,
  #3113, #3128), PS4 cloud saves (#3105, #3123), PS3 trophies from RPCS3
  (#3114, built on the shadPS4 trophy watcher), more Recomps ports and the
  game-options danger-zone table (#3113, #3125, #3127), custom library order
  with per-collection order saved to the account (#3120; our library page is
  reworked and has its own sorting).
- **Skipped:** upstream's version bump (#3129).

## Upstream after 4.4.1

Three pull requests landed on upstream `main` up to 0efc3fadb; the
2026-11-22 sync took one:

- **Taken:** electron-builder 26.18.1 with its bundled fpm 1.17.0 (#3154).
  The `.pacman` and AppImage contain the same app; the AppImage's new
  `AppRun` adds `--no-sandbox` itself on hosts without unprivileged user
  namespaces, where it used to crash. The deb and snap settings from the same
  pull request are inert, since we build neither.
- **Skipped:** the README rewrite (#3152; ours is Hydra Plus's own), and the
  CSP hosts for upstream's Chatwoot support chat and Formbricks survey
  (0efc3fadb). Our builds don't set `RENDERER_VITE_EXTERNAL_RESOURCES_URL`,
  so that bundle never loads, and the CSP stays closed to hosts we don't use.

## Upstream 4.4.2 and 4.4.3

Four pull requests landed on upstream `main` up to 1582ab849 (4.4.2), and
4.4.3 added one more on its release branch. The 2026-12-06 sync took two:

- **Taken:** hosters and the HTTP downloader send one random desktop-browser
  user agent per run instead of a fixed Firefox 144 string, with
  `user-agents` 2.x (#3183); a torrent that was downloading when Hydra closed
  is resumed through the download queue on startup, so the Downloads page
  shows it as active again, and stale progress polls from a replaced download
  are dropped (#3198).
- **Skipped:** the Steam Store session sync fix (#3197; our Steam integration
  is deleted), upstream's version bumps (#3186, 4.4.3), and the Hydra Neo
  installer card for the Neo canary (#3207, release branch only).

## Upstream 5.0 (end of the Electron line)

Upstream shipped Hydra 5.0 on 2026-12-11: a native desktop app in Rust and
GPUI, with a web app in `web/`. It replaced the Electron tree on upstream
`main` in one commit (d8f48f2e6), under a new licence (Apache 2.0 with the
Commons Clause). Everything after it on `main` is Hydra 5 work (CI, Cargo
profiles, save-stats schemas, 5.0.1) and can't be merged into this Electron
fork. The `release/v4.4.x` branches keep serving Electron installs, but so far
they only carry the migration screen that moves people to Hydra 5 and the
Recap 2026 home banner. From now on, Electron fixes can only come from those
branches, so expect most syncs to bring nothing. The 2026-12-13 sync took the
last two Electron pull requests from `main`:

- **Taken:** souvenir uploads back off on a 429 quota reply and stop on a
  409 souvenir conflict instead of retrying (#3213); the leftover Featurebase
  checks in the window manager and modal are removed (#3215).
- **Skipped:** Hydra 5 itself and everything after it on `main`; the Neo
  migration takeover screen (#3229, #3230, #3231), the Recap 2026 hero banner
  (#3220, #3221, #3222) and the code-signed Neo installer card (#3216, #3223)
  on the release branches.

The 2026-12-20 sync found 25 more pull requests on `main` (Hydra 5.0.2 and
5.0.3), all native, and nothing new on the release branches:

- **Ported:** the startup refresh of stored download sources from #3300.
  The catalogue's download source filter sends the fingerprint stored with
  each source, and that was only refreshed by **Sync sources** in Settings,
  so a stale one left the filter empty. Rewritten for the Electron main
  process, with the same guard against a removed source coming back.
- **Not ported, worth a look by hand:** the torrent speed work (#3330:
  libtorrent settings after qBittorrent's, announcing to all trackers and
  tiers, a checked tracker list, saved resume data and DHT nodes). It needs a
  new settings entry point in the C++ torrent bridge and rebuilt prebuilts.
- **Skipped:** everything else, which is GPUI, the bundled `rusty-leveldb`,
  Windows-only (taskbar pins, WebView2, PowerShell flags, exe version info),
  CI, the Recap takeover or version bumps.

Between 2026-12-20 and 2026-12-27 upstream rewrote its published history again,
every branch and tag included. No upstream commit shares a merge-base with this
fork any more, so upstream refs can only be compared by tree or by commit
title. The release branches hold the same work as before; the rewrite took out
the built-in archive passwords, renamed `Cracker` to `AchievementSource` and
made names in tests and docs generic. We keep ours as they are. The 2026-12-27
sync went through Hydra 5.0.4 and the work after it on `main`, all native:

- **Ported:** a slow source host no longer holds up the others when Hydra
  refreshes its own copies of the sources (#3393); a resumed HTTP download
  keeps its progress while it connects, instead of showing and saving 0%
  (from #3332).
- **Taken:** axios 1.22.0, which upstream's `web/` is moving to. The 1.18.0 we
  had is covered by several security advisories.
- **Not ported, worth a look by hand:** the rest of #3332. One failed
  connection still stops all of ours, and after two failures the rest of the
  file comes over a single connection. Its torrent half (check files only when
  they changed) needs the C++ torrent bridge, like #3330.
- **Watch:** Hydra 5.0.4 matches sources on the user's computer and no longer
  sends them to the API (#3358). Adding a source here still goes through
  `POST /download-sources`, and the catalogue's source filter uses the
  fingerprint it returns. The API still answered on 2026-12-27, but Hydra 5 no
  longer calls those routes, so they may go away.
- **Skipped:** everything else, which is GPUI, Big Picture, Recomps, profile
  widgets, the in-game overlay, Steam sync, Epic prefixes, store prices, CI or
  version bumps.

## See and steer what Hydra does to a game

Decided 2026-10-29. The goal is that installing a game and pressing Play is
enough: HDR, RenoDX, OptiScaler with the newest FSR and frame generation, and
any fix the game needs are applied without questions. The balance between
doing it automatically and giving control:

- **Automatic by default, always with a reason.** Every decision Hydra makes
  for a game says why, where it is shown.
- **Overrides are rare and one click.** The usual case is a small game whose
  HDR was not detected: set HDR to On for that game.
- **Failures are loud.** An automatic change that breaks a game is noticed
  on the next run and can be undone.
- **A run can be handed to Claude Code.** Fixing games is mostly done by
  asking Claude Code, so every run leaves a record it can read.

1. **Run history and diagnostics.** Each launch writes a folder under
   `<userData>/runs/<game>/<timestamp>/`: start and end, exit code, how the
   game ended (normal, closed right after starting, crashed), the launch
   command and environment, the Proton build, the tools installed in the game
   with their versions, and copies of the logs (umu, Proton, `ReShade.log`,
   `OptiScaler.log`). The newest runs are kept per game. The game's options
   list the runs; **Copy diagnostics** puts a summary with the folder path on
   the clipboard, and `runs/<game>/latest` always points at the newest run.
2. **Capabilities: Auto, On, Off, with a reason.** OnlineFix, the HDR rule,
   the monitor switch, RenoDX, OptiScaler, frame generation, MangoHud and the
   Proton build become capabilities with one shape. A game's value is
   resolved from layers, the last one winning: built-in default, the global
   default, our own per-game fixes manifest, detection, the game's override.
   Each resolved value carries its reason ("Auto: on, stable RenoDX mod
   matched by Steam ID"; "Auto: off, Vulkan only"; "On: set for this game").
   This is the RenoDX plan's component model, widened to launch settings.
   Fixes found by hand go into the manifest as data, so they become part of
   Auto. PCGamingWiki's HDR field is a candidate source for native HDR.
3. **Dependencies and a checked first run.** A capability names what it needs
   (RenoDX needs the HDR rule, the monitor switch and a Proton build with
   Wayland HDR); the resolver turns those on or reports "blocked" and why,
   instead of a silent no-HDR. After an automatic change, the next run is
   checked: an early exit or crash, RenoDX failing to set the colour space,
   OptiScaler not loading. A failed check marks the capability "Auto:
   failed", offers to undo it and notifies.
4. **Compatibility overview and one defaults page.** A page listing installed
   games against their capabilities and last run, filterable ("last run
   failed", "skipped automatically", "update available"), with bulk actions.
   The "Install in all games" buttons move there. Global defaults become one
   settings page with Auto, Always or Never per capability, replacing the
   separate "install automatically" switches.
5. **In-game overlay** (now phase 18). Like Steam's: achievements, and what is running in
   the game (OptiScaler, ReShade, RenoDX settings). Mostly a view of the
   data above. Two routes to compare first: a Hyprland layer-shell window
   above the game, or a ReShade add-on drawing inside it.

## Hydra without an account

Decided 2026-10-26. Hydra's servers do two jobs. Public data (catalogue,
search, game details, artwork, achievement names, download sources, update
checks) needs no account and stays: there is nothing realistic to self-host
it with. Account features are replaced or hidden:

| Account feature                                 | In Hydra Plus                                       |
| ----------------------------------------------- | --------------------------------------------------- |
| Profile, library and playtime sync              | [Floppy](features/floppy.md)                        |
| Upstream Steam integration                      | [Steam history](features/steam-history.md); removed |
| Collections                                     | Local collections (already shipped)                 |
| Hydra Cloud saves (paid)                        | Self-hosted saves (folder, rclone)                  |
| SteamGridDB artwork                             | Your own SteamGridDB API key                        |
| Epic, RetroAchievements connections             | Only shown when signed in (not used)                |
| Friends, chat, reviews, profile page, souvenirs | Only shown when signed in                           |

**Rule: hide, don't delete.** About 90 upstream files call Hydra's API.
Deleting account code would make every upstream merge conflict, so
account-only features leave the interface and stop their background jobs
while signed out, and their code stays. Only self-contained modules with a
replacement are deleted (the upstream Steam integration).

1. **Remove the upstream Steam integration.** Delete the settings card, Steam
   OAuth, the sync orchestrator, startup and exit syncs. Check first what
   still reads `hasActiveSteamImport`: the Steam tab, the process watcher's
   playtime policy (`resolveActiveSteamImport` asks Hydra's server), game
   setup skipping, and the profile merge. Games it imported stay in the
   library and move to Steam history's flag so they keep their tab.
   Disconnecting in a build that still has it is the only way to delete the
   copy on Hydra's servers; say so in the release notes.
2. **SteamGridDB with your own API key.** A field in the artwork settings;
   the key is free at steamgriddb.com. Signed-in users without a key keep
   Hydra's proxy.
3. **Account-only features shown only when signed in.** Friends, chat,
   reviews, the profile page, souvenirs, Hydra Cloud panels and upsells,
   the Epic and RetroAchievements cards. Their background jobs (SSE, friend
   snapshots, profile uploads) don't start while signed out. Audit what
   breaks or nags signed out today first.
4. **One "Hydra account" setting.** Sign-in moves out of the sidebar into a
   settings card that says what an account adds. Signing out stays as it is.
5. **Self-hosted saves: folder target.** Snapshots written to a folder you
   pick (a Syncthing folder, a NAS mount, Nextcloud), in Hydra Cloud's
   snapshot format so the save-import restore code applies. Backup, list,
   restore per game.
6. **Self-hosted saves: rclone target.** The same store through an rclone
   remote, which covers Cloudflare R2, S3, Google Drive, SFTP and WebDAV.
   Uses the user's rclone config; Hydra does not store cloud credentials.
7. **Self-hosted saves: automatic sync and conflicts.** Back up on game exit,
   offer a restore on first launch on a new machine, and detect when two
   devices changed the same save. CappyT's local and rclone stores and
   per-device conflict detection are the reference
   ([fork survey](fork-survey.md)).

### Follow-ups

Not scheduled: a history view of older save versions (the newest few are
kept, see [Storage](features/save-sync.md#storage)); emulator memory-card
cloud saves (`emulation-cloud-saves.ts`) still use Hydra Cloud only.

**Browse when Hydra's API is down or rate-limited.** Added 2026-12-08. Browse
runs every query as `/catalogue/search` on Hydra's server, so a 429 or an
outage leaves it with an error page. Fall back to the local copies of the
download sources (`<userData>/download-sources/<id>.json`, see
[Local source matching](features/local-source-matching.md)): list their
releases matched to Steam games by title on this machine, with details and
art from Steam, and say above the results that this is a limited offline
view. Limits to accept or solve: title matching misses some releases,
non-Steam and Classics entries need Hydra's index, and tag, genre and
popularity filters over thousands of games would need a local index built
from Steam data. Start after the rate-limit fix (facet counts and the
recommender stopping at the first 429) has landed.

## Design and QoL

Found by comparing the library, home page, catalogue and game page with
Steam (the catalogue standing in for its store) and Playnite. Numbers match
the list in the order above.

### Fix first

1. **One name per context-menu entry.** Renaming "Properties" to "Options"
   (phase 4) clashed with the existing "Options ▸" submenu (hide, pin,
   folders, remove), so the menu shows `Options ▸` and then `Options`.
   Rename the submenu to "Manage", like Steam.
2. **Quieter cards.** Every card shows a playtime badge, even "0 minutes",
   and a "Ready" badge on installed games. Show playtime only when there is
   some, drop "Ready", and dim the covers of games that aren't installed, as
   Steam does.
3. **Visible installed filter.** "Show installed only" is a lone
   check-circle icon labelled only by a tooltip. Move it into the Filters
   menu or make it a labelled toggle.
4. **Play from the card.** Every click opens the game page; Steam shows a
   Play button over the cover on hover.
5. **Library state in the catalogue.** Mark catalogue rows "In library" or
   "Installed" and add a filter that hides owned games. Today only the +
   button turning into a check shows it.
6. **Updates and downloads on the home page.** Shelves for games with an
   update available (update detection only shows on the game page) and for
   downloads in progress.
7. **Multi-select.** Ctrl/Shift-click cards, then act on all of them from a
   bar: add to a collection, set play status, hide, uninstall (Playnite).
8. **Wishlist with download alerts.** Steam's wishlist alerts on sales;
   Hydra's would alert when a download source adds the game or a newer
   release appears. New download options are already tracked per source.

### Library

9. **Steady library header.** A wheel handler collapses the header on the
   first downward scroll and swallows that scroll. Keep a slim sticky bar
   with search, tabs and Filters instead.
10. **One filter system for sidebar and library.** The sidebar has its own
    filter and sort menu that looks like the library's but doesn't share its
    state. Share it, or have the sidebar list follow the library's tab and
    filters, as Steam's left list does.
11. **Card size slider.** One slider instead of three unlabelled view icons
    (grid, compact, large).
12. **Local collections.** Collections need a Hydra account, Favorites
    don't; signed out, "Create collection" opens sign-in. Keep collections
    locally and sync them only when signed in.
13. **Saved filters.** Save a filter combination as a collection that
    updates itself, e.g. "Installed RPGs under 15 h" (Steam's dynamic
    collections).
14. **Group by** play status, genre, source or installed, with collapsible
    headers (Playnite).
15. **Details pane.** Selecting a game shows cover, Play, playtime, last
    played, status and achievements next to the grid, without leaving the
    library (Playnite).
16. **Keyboard navigation.** Type to jump to a title, arrow keys between
    cards, Enter to open or play.
17. **Surprise me from your library**, picking among installed games. The
    home page's version picks from the store.
18. **Notes per game.** A free text field on the game record ("stuck at
    chapter 3", "needs Proton 9").
19. **Library statistics.** Playtime by genre and month, completion rate,
    counts per status, from the play activity and catalogue cache.

### Home page

20. **Recently added shelf**, for games added or scanned but not opened.
21. **News for your games.** Steam's `ISteamNews/GetNewsForApp` is public
    and needs no key.
22. **Almost done shelf.** Games above 80 % of their achievements, or with
    playtime close to their How Long to Beat time.
23. **Customisable home shelves.** Hide and reorder shelves, including the
    heatmap and suggestions (Steam's library home).
24. **Friends activity**, when signed in: what friends are playing.

### Catalogue

25. **Catalogue grid view** with covers, next to the list rows.
26. **Hover previews.** A screenshot or trailer on hover, as on Steam's
    store; the game page already loads them.
27. **Catalogue front page.** The catalogue opens straight into search and
    filters. Start with featured games, "Recommended because you played"
    (the home page's ranking), new releases, tags to browse and a discovery
    queue.
28. **More data on catalogue rows.** Metacritic and How Long to Beat next to
    the ProtonDB badge, and repack size.
29. **Load more and keep your place.** Replace numbered pages with "Load
    more" or infinite scroll, and keep the scroll position and filters when
    coming back from a game page (check what is kept today first).

### Game page

30. **Your stats on the game page.** A "Your stuff" block like Steam's:
    playtime, last played, achievement progress, play status, notes and
    update status in one card, apart from the store details. The Play status
    button moves there from the action row.
31. **DLC and news on the game page.** The cached Steam details already
    list DLC ids.
32. **Your other copies on the game page.** Links to the game's other
    copies and versions in the library, and similar games you own next to
    the existing similar games.

### To check

33. **Check slow covers while signed out.** In a signed-out sandbox many
    library covers stayed blank until artwork loaded. Find out whether that
    happens on every start. Checked 2026-10-20 in a signed-out sandbox with an empty
    image cache: covers showed on first start, and after a reload all 56
    library covers on screen had loaded within two seconds. Not reproduced;
    nothing changed.

## Not scheduled yet

From the [fork survey](fork-survey.md); each needs a decision on whether
it's wanted.

- [ ] **Storage page.** Disk use per game, with a breakdown bar, and freeing
      space from there.
- [ ] **FSR4 DLLs for OptiScaler.** Download FSR4 override DLLs for GPUs
      without native FSR4 (RDNA3, integrated graphics). Not needed on RDNA4.
- [ ] **Anti-cheat scan for OptiScaler.** Look for anti-cheat files in the
      game folder, on top of the compatibility list.
- [x] **Installer detection.** Covered by upstream 4.3.0's finished-download
      guide (#2935), merged in phase 14.
- [ ] **`--no-tray`.** Quit when the window closes.
- [ ] **Backloggd or IGDB suggestions.** Backloggd has no API or export and
      sits behind a proof-of-work bot check; IGDB needs the user's own Twitch
      client id and secret. See [Home page](features/home.md#other-sources).
- [ ] **Launcher-aware setup.** Recognise games that must be started by
      their own launcher by their files (Soulframe and Warframe have
      `Cache.Windows`, `Tools/CachePlan.txt` and `<Name>.x64.exe`). Offer
      "Install launcher": run the installer MSI in the game's prefix
      (`open-game-installer` already runs installers there; an MSI needs
      `msiexec /i`), set the new `Launcher.exe` as the
      executable once it appears, and tell the user to pick the existing game
      folder in the launcher's prompt. Data as a small table of file
      signature, installer and executable, like the built-in launch rules.
      The manual steps are in
      [Games that close right after starting](features/proton-and-launch-tools.md#games-that-close-right-after-starting).
- [ ] **vkBasalt and lsfg-vk.** Per-game toggles written like the MangoHud
      layout (`ENABLE_VKBASALT=1` plus a config path; lsfg-vk's profile or
      environment). Not used as of 2026-10-19. vkBasalt is only installed
      inside `proton-cachyos-slr`; lsfg-vk is installed as a user layer.
- [x] **Search the catalogue from the sidebar.** Shipped 2026-11-11 as
      results inline under the library matches, not a button; see
      [Library](features/library.md).

## GOG achievements

Shipped 2026-12-02 ([GOG builds](features/achievements.md#gog-builds),
[Tools](features/game-tools.md#gog-achievements)): GOG builds, which only save
achievements through the GOG Galaxy app, get UniverseLAN in place of the
Galaxy SDK (with its server, in a prefix of its own on Linux) or Goldberg in
place of GOG's Steam wrapper, as a per-game Tools row. A rewrite of upstream's
unmerged #3146 (Windows only, a global setting, exact SDK versions only).
Beyond it: Linux, the Steam wrapper, missing SDK versions through UniverseLAN's
compatibility table or a header-and-strings comparison, installed DLC, and
games that ship a C++ runtime too old for UniverseLAN.

- [ ] Let a game update know about the swapped DLL instead of swapping again
      at the next launch.
- [ ] Two GOG games needing different UniverseLAN builds at once (one port).
- [ ] Goldberg's `achievements.json` without a Hydra account.
- [ ] Tested by playing: an unlock in UNSIGHTED, Battle Brothers and MOLE.

## Launch tool conflicts

Found 2026-10-18: GOverlay's `bgmod` wrapper (v1.9.4, in
`~/.local/share/goverlay/gameconfig/global/`) was in Hellraiser Revival's
launch command. With `GOVERLAY_OPTISCALER=0` it treats any OptiScaler files as
its own leftovers and deletes them on every launch: `OptiScaler.ini`,
`OptiScaler/` and `plugins/OptiPatcher.asi`. It keeps `dxgi.dll` because it
counts that as a third-party proxy DLL. OptiScaler then runs with defaults
(menu on Insert, not the configured F9). `PRESERVE_INI` and the undocumented
`OPT_UNMANAGED_INI` only apply when bgmod manages OptiScaler itself; no
setting turns the cleanup off. `bgmod` also exports its own
`MANGOHUD_CONFIGFILE`, which overrides Hydra's per-game layout.

Rule going forward: a tool that only writes config files Hydra points at is
fine to use. Anything that copies files into game folders, wraps the
executable or exports launch environment belongs to Hydra. With launcher
redirects shipped, nothing in use still needs `bgmod`.

## Mods

- [x] **Native mod support.** Shipped as phases 17 and 19
      ([Mods](features/mods.md)); what is left is in phase 19. A mod manager inside Hydra, along the lines of
      Amethyst Mod Manager or another open-source one, ideally as smooth as
      Prism Launcher but for every game. Sources: Nexus Mods, Wabbajack lists,
      and the other popular mod sites. TorBox integration to get around Nexus
      Mods' slow free downloads. Large; needs a design first.

- [x] **RenoDX HDR mods, installed automatically.** Shipped
      ([RenoDX](features/renodx.md)). Match games to RenoDX's
      mod index by Steam ID, install ReShade with add-ons and the mod, and
      remove it cleanly, like OptiScaler. Starts with a manual proof on one
      game. See [HDR and RenoDX: plan](renodx-hdr-plan.md).

## Mods, part 2

Phase 19. Started from the owner's review of phase 17 on 2026-11-01:
"shouldn't we have a more proper method to correctly install mods for each
game?" Everything about it, including the owner's decisions, is in
[Mods, phase 19](mods-phase-19.md); the findings behind it are in
[Mods: research](mods-game-support-design.md).

## Save import, later sources

All of these plug into the `SaveImportSource` interface.

- [x] **Upstream Hydra Launcher.** Reads each game's prefix from
      `~/.config/hydralauncher`, so switching to Hydra Plus keeps saves.
- [ ] **Heroic and Lutris.** Read their per-game prefixes, the same way as
      the upstream Hydra source.
- [ ] **Ludusavi backups.** Import from a Ludusavi backup folder.
- [ ] **Steam Cloud.** Download cloud saves for every owned game, installed or
      not. Needs a Steam login inside Hydra.
- [ ] **Hydra cloud account.** Import from it once it exists.
- [ ] **Steam's own prefixes.** Write imports into Steam's per-game prefixes
      for games played through Steam.

## Distribution and upkeep

- [ ] **pacman updates.** The in-app updater only updates the AppImage. Add a
      `hydra-plus-bin` AUR package or a small pacman repo.
- [ ] **Translations.** The Hydra Plus settings are English-only; other
      languages fall back to English.
- [x] **Sign the browser add-on.** Mozilla signs it as unlisted for Firefox
      and Zen; a Chrome Web Store listing is still open.

## Postponed

- Built-in download sources, and why the laptop gets different server source
  ids for the same URL.

## Known problems

- Broken sources: the Rutracker source URL returns 404; onlinefix sits behind
  a Cloudflare challenge.
- `tsc` reports TS7056 on `src/locales/index.ts` (the inferred translation
  type is too large). It predates the fork's changes.
- The test suite sometimes loses one file to a `V8_Fatal` crash inside Node 26
  (seen on `open-game-save-folder-core.test.ts`); the file passes on its own.
  Rerun before chasing it.

## Declined

- Built-in LinUwUx/Denuvo detection. A launch rule can do it.
- LuaTools, SteamTools, SteaMidra or ACCELA as a download source.
