# Android TV customization implementation plan

> Execute with superpowers:subagent-driven-development. Preserve the existing dirty Agents.md and .gitignore. Do not commit or push implementation automatically.

**Goal:** Deliver an Android-only TV presentation and paired phone console using the current project's business runtime.

**Architecture:** Keep the existing UI DOM contract and all upstream business functions. Apply explicit, count-checked integration edits only to an isolated Android build source copy. A closure-local runtime adapter exposes commands/state; separate presentation resources implement navigation, themes and episode UI. A foreground Android LAN host serves phone resources and dispatches whitelisted commands into that same runtime.

**Tech stack:** Existing Java/API 23, Go build, WebView-compatible JavaScript/CSS, Python source preparation, existing Gradle dependencies.

## Global constraints

- All hongguo calls, signatures, retries, login, device simulation and loading behavior stay in the current project.
- Reference hongguoTV is a UI/interaction reference only.
- Android 6 / API 23; no other platform implementation changes.
- Do not duplicate API clients, add business polling/retries, or modify playback internals.
- New remote transport must reject unpaired requests and not expose Core directly.
- Keep tests targeted to protocol, command safety and build integration; no new CI.

## Tasks

- [ ] Runtime adapter: create android/custom/adapters/runtime.js, inserted immediately before the final closure terminator in app.js. Export window.HongguoCustomRuntime.dispatch(command) and snapshot(). Both return serializable objects; dispatch returns {ok, data} or {ok:false,error}. Whitelist navigation/search/playback/library/account commands and call existing functions. State reads existing variables, not DOM text. Reject stale scope/series mutations.
- [ ] TV UI: create android/custom/tv-ui resources and explicit renderer/key hooks. Preserve the upstream required element IDs and original loading flows, add navigation/theme/settings/paired-phone entry and 20-episode grouping. Only custom presentation is loaded in prepared Android builds.
- [ ] Android phone host: create android/custom/remote Java files in rocks.aston.hongguotv and phone-ui assets. Host constructor receives Activity, WebView and trusted-state callback; attach bridge before initial page load, expose loaded/foreground/close lifecycle methods. Serve paired local pages and bounded JSON commands with origin/session validation. Dispatch to runtime on main thread; no direct Core proxy or hongguo calls.
- [ ] Packaging: create android/custom/build/prepare.py and build.sh. Copy required Android/Core source to ignored output; fail if upstream anchors differ; overlay generated scripts/resources and Java host, add exact lifecycle hooks and use existing Core/Gradle builders in the copy. Provide prepare-only mode and manifest with base commit and integration anchors. No source file overwrites.
- [ ] Validation: JS syntax and focused adapter tests; LAN protocol tests where feasible; prepare-twice determinism and missing-anchor rejection; Android build if local JDK/SDK/NDK are available. Record actual success/failure and device limitations.
- [ ] Documentation: provide exact prepare/build commands, scope, interface contract, rollback, sync checks and unsupported capabilities. Update this ledger with evidence.

## Cross-module contract

Android injects HongguoCustomHost with connection(): string (JSON), showPairing(): void, disconnect(): void. Runtime exports window.HongguoCustomRuntime.snapshot() and dispatch(object). The phone server sends dispatch JSON and returns the resulting JSON envelope. TV resources load after the original app.js; runtime adapter is inside its closure and performs no initial requests. Android host onPageFinished may initialize UI pairing status but must not execute remote commands until trusted and foreground. Phone assets are served under a token-bearing session route; credentials never leave the TV runtime.

## Review and execution scope

This is an execution ledger, not permission to change upstream behavior. Explicit exports/build entry wiring are part of the approved integration; any necessary change to protected business policies must be reported before implementation. Optional child mode, later list, upload installer and foreign-account migration remain excluded as designed.
