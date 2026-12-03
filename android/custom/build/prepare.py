#!/usr/bin/env python3
"""Generate the Android-only integration without changing upstream sources."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
from playback_hooks import transform_java, transform_app, transform_native

ROOT = Path(__file__).resolve().parents[3]
MARKER = '.hongguo-custom-owned.json'
OWNER = 'hongguo-android-custom-v1'
APP = 'core/cmd/hongguotv/ui/app.js'
INDEX = 'core/cmd/hongguotv/ui/index.html'
JAVA = 'android/app/src/main/java/rocks/aston/hongguotv/MainActivity.java'
VERSION_FILE = Path(__file__).with_name('release-version.json')


def replace_once(text, anchor, replacement):
    count = text.count(anchor)
    if count != 1:
        raise ValueError('Upstream integration anchor count changed: %r (expected 1, got %d)' % (anchor[:100], count))
    return text.replace(anchor, replacement, 1)


def custom_version():
    """Read the custom release version; upstream sources stay untouched."""
    data = json.loads(VERSION_FILE.read_text())
    version = data.get('versionName')
    code = data.get('versionCode')
    if not isinstance(version, str) or not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)', version):
        raise ValueError('Invalid custom versionName: ' + repr(version))
    if isinstance(code, bool) or not isinstance(code, int) or code <= 0:
        raise ValueError('Invalid custom versionCode: ' + repr(code))
    return version, code


def transforms(root):
    custom = root / 'android/custom'
    app = transform_app((root / APP).read_text())
    key = '    var key = normalizedKey(event);'
    app = replace_once(app, key, key + '\n    if (window.HongguoChildUI && window.HongguoChildUI.beforeKey(key, !!event.repeat)) { event.preventDefault(); event.stopPropagation(); return; }\n    if (window.HongguoCustomNavigation && window.HongguoCustomNavigation.beforeKey(key, !!event.repeat)) { event.preventDefault(); event.stopPropagation(); return; }\n    if (window.HongguoCustomUI && window.HongguoCustomUI.beforeKey(key, !!event.repeat)) { event.preventDefault(); event.stopPropagation(); return; }\n    if (window.HongguoCustomShell && window.HongguoCustomShell.beforeKey(key, !!event.repeat)) { event.preventDefault(); event.stopPropagation(); return; }')
    menu = '  function togglePlaybackCommandMenu() {'
    app = replace_once(app, menu, menu + '\n    if (window.HongguoCustomUI && window.HongguoCustomUI.openMenu(false)) return;')
    back = '  function handleBack() {'
    app = replace_once(app, back, back + '\n    if (window.HongguoChildUI && window.HongguoChildUI.beforeBack()) return true;\n    if (window.HongguoCustomNavigation) window.HongguoCustomNavigation.clear();\n    if (window.HongguoCustomUI && window.HongguoCustomUI.beforeBack()) return true;\n    if (window.HongguoCustomShell && window.HongguoCustomShell.beforeBack()) return true;\n    if (window.HongguoCustomShell && window.HongguoCustomShell.atRoot()) return false;')
    presentation_hooks = [
        ('  function activeSidebar() {', '  function activeSidebar() {\n    var customSidebar = window.HongguoCustomShell && window.HongguoCustomShell.activeSidebar();\n    if (customSidebar) return customSidebar;'),
        ('  function firstContentFocus() {', '  function firstContentFocus() {\n    var customContentFocus = window.HongguoCustomShell && window.HongguoCustomShell.firstContentFocus();\n    if (customContentFocus) return customContentFocus;'),
        ("  function zoneOf(element) {\n    if (!element) return '';", "  function zoneOf(element) {\n    if (!element) return '';\n    if (element.classList.contains('custom-shell-nav')) return 'sidebar';"),
    ]
    for anchor, replacement in presentation_hooks:
        app = replace_once(app, anchor, replacement)
    notify = '\n    if (window.HongguoCustomRuntime) window.HongguoCustomRuntime.notify();'
    notification_anchors = [
        '  function setFeatured(item, waitingForProgress, transitionKind) {\n    if (!item || !item.series_id) return;\n    featuredItem = item;',
        '  function updateFeedCounter() {',
        '  function updateSavedButtons() {',
        '  function renderAccount() {',
        '    detailModalOpen = true;',
        '    detailModalOpen = false;',
        "    shell.dataset.mode = 'player';",
        '    shell.dataset.mode = kind;',
        "    shell.dataset.mode = item.dataset.page || 'recommend';",
        "    shell.classList.toggle('is-cinema', enabled);",
    ]
    for anchor in notification_anchors:
        app = replace_once(app, anchor, anchor + notify)
    start = "    (item.episodes || []).forEach(function (episode) {"
    end = "      nodes.episodes.appendChild(button);\n    });"
    if app.count(start) != 1 or app.count(end) != 1:
        raise ValueError('Episode render anchors changed')
    first, last = app.index(start), app.index(end) + len(end)
    if last <= first or last - first > 2000:
        raise ValueError('Episode render block changed')
    original = app[first:last]
    app = replace_once(app, original, '    if (!(window.HongguoCustomUI && window.HongguoCustomUI.renderEpisodes(nodes, item, playEpisode, detailEpisodeNumber(item)))) {\n' + original + '\n    }')
    # Presentation routing only: catalog cards open detail; explicit playback stays direct.
    app = replace_once(app, '  function startPlayer(item, returnFocus, startOptions) {', """  function startPlayer(item, returnFocus, startOptions) {
    if (window.HongguoCustomUI && window.HongguoCustomUI.shouldOpenDetail(item, returnFocus, startOptions)) {
      openDetail(item, 'overview', returnFocus); return;
    }""")
    app = replace_once(app, '    loadDetailEpisodes(item);\n  }\n\n  function closeDetail', """    renderDetail(item);
    loadDetailEpisodes(item);
    if (window.HongguoCustomUI) window.HongguoCustomUI.detailOpened(item, initialTab);
  }

  function closeDetail""")
    app = replace_once(app, '    updateDetailProgress();\n    if (retryFocused', '    updateDetailProgress();\n    if (window.HongguoCustomUI) window.HongguoCustomUI.detailRendered(item);\n    if (retryFocused')
    app = replace_once(app, "    favorite.querySelector('span').textContent = uiText(saved ? 'ui.favorited' : 'ui.favorite', saved ? '已收藏' : '收藏');", "    favorite.querySelector('span').textContent = saved ? '已加入本机收藏' : '加入本机收藏';")
    app = replace_once(app, "      ++detailGeneration; currentDetail = next; detailSeriesID = next.series_id; renderDetail(next);", """      ++detailGeneration; currentDetail = next; detailSeriesID = next.series_id; renderDetail(next);
      if (detailModal.classList.contains('custom-detail-overview')) { updateSeriesRows(); return; }""")
    app = replace_once(app, '    var id = activePlayback && activePlayback.item.series_id || detailSeriesID;', "    var id = detailModal.classList.contains('custom-detail-overview') ? detailSeriesID : activePlayback && activePlayback.item.series_id || detailSeriesID;")
    app = replace_once(app, "      row.classList.toggle('is-current', playing || !activePlayback && detailSeriesID === item.series_id);", "      row.classList.toggle('is-current', detailModal.classList.contains('custom-detail-overview') ? detailSeriesID === item.series_id : playing || !activePlayback && detailSeriesID === item.series_id);")
    app = replace_once(app, "      row.setAttribute('aria-current', playing || !activePlayback && detailSeriesID === item.series_id ? 'true' : 'false');", "      row.setAttribute('aria-current', (detailModal.classList.contains('custom-detail-overview') ? detailSeriesID === item.series_id : playing || !activePlayback && detailSeriesID === item.series_id) ? 'true' : 'false');")
    # Gates run even when the presentation is switched back to upstream UI.
    gates = [
        ('  function startPlayer(item, returnFocus, startOptions) {', '    if (!window.HongguoChildPolicy.allows(item)) { showNotice("请家长加入允许列表"); return; }'),
        ('  function openDetail(item, initialTab, returnFocus) {', '    if (!window.HongguoChildPolicy.allows(item)) { showNotice("请家长加入允许列表"); return; }'),
        ('  function playFeedItem(index, forcedEpisode, forcedPosition, continuation, resumeCheckpoint, recovery, orientationContext) {', '    if (window.HongguoChildPolicy.state().enabled && !window.HongguoChildPolicy.allows(feedItems[index])) { showNotice("当前作品不在允许列表中"); return; }'),
        ('  function canContinuePlayback(playback) {', '    if (!window.HongguoChildPolicy.allows(playback && playback.item)) return false;'),
        ('  function playMedia(video) {', '    if (document.documentElement.getAttribute("data-custom-screen") === "home") { video.pause(); return Promise.resolve(); }\n    if (!window.HongguoChildPolicy.allows(activePlayback && activePlayback.item)) { video.pause(); return Promise.resolve(); }'),
        ('  function finishPlaybackPreparation(playback) {', '    if (!window.HongguoChildPolicy.allows(playback && playback.item)) { if (window.HongguoCustomRuntime) window.HongguoCustomRuntime.childChanged(); return; }'),
        ('  function renderFeed(items) {', '    if (window.HongguoChildPolicy.state().enabled) { feedItems = window.HongguoChildPolicy.filter(items); if (window.HongguoCustomRuntime) window.HongguoCustomRuntime.notify(); return; }'),
        ('  function toggleDanmaku() {', '    if (window.HongguoChildPolicy.state().enabled) return;'),
    ]
    for anchor, guard in gates:
        app = replace_once(app, anchor, anchor + '\n' + guard)
    app = replace_once(app, '  function renderSearchResults(items, append) {', '  function renderSearchResults(items, append) {\n    items = window.HongguoCustomSeasonOrder.sort(items, activeSearchQuery);')
    source_guard = 'if (!window.HongguoChildPolicy.allows(activePlayback && activePlayback.item)) { if (window.HongguoCustomRuntime) window.HongguoCustomRuntime.childChanged(); return; }\n'
    if app.count('video.src = data.path;') != 2:
        raise ValueError('Playback source assignment anchors changed')
    app = app.replace('video.src = data.path;', source_guard + '          video.src = data.path;')
    app = replace_once(app, 'video.src = values[1].path;', source_guard + '      video.src = values[1].path;')
    app = replace_once(app, '  function maybePrefetchNextEpisode(video) {', '  function maybePrefetchNextEpisode(video) {\n    if (!window.HongguoChildPolicy.allows(activePlayback && activePlayback.item)) return;')
    app = replace_once(app, '  function leavePlayer() {', '  function leavePlayer() {\n    if (window.HongguoCustomRuntime && window.HongguoCustomRuntime.returnToDetail()) return;')
    app = replace_once(app, '  function closeDetail(skipPlaybackMenuReturn) {', '  function closeDetail(skipPlaybackMenuReturn) {\n    if (window.HongguoCustomRuntime && window.HongguoCustomRuntime.finishDetailReturn()) return;')
    app = replace_once(app, '  function playEpisode(index) {', '  function playEpisode(index) {\n    if (window.HongguoCustomPlayback) window.HongguoCustomPlayback.cancelExternalReturn();\n    if (window.HongguoCustomRuntime) window.HongguoCustomRuntime.resumeFromDetail();')
    app = replace_once(app, "    searchSuggestionReturnKey = '';\n    scheduleControlsHide();\n  }", "    searchSuggestionReturnKey = '';\n    scheduleControlsHide();\n    if (window.HongguoCustomPlayback) setTimeout(function () { window.HongguoCustomPlayback.externalPanelClosed(); }, 0);\n  }")
    app = replace_once(app, '    discussionReturn = null;\n  }', "    discussionReturn = null;\n    if (restore !== false && window.HongguoCustomPlayback) setTimeout(function () { window.HongguoCustomPlayback.externalPanelClosed('discussion'); }, 0);\n  }")
    for rank_hook in ['  function renderRankSelectors(data) {', '  function renderRank(items, append) {']:
        app = replace_once(app, rank_hook, rank_hook + '\n    setTimeout(function () { if (window.HongguoCustomRanks) window.HongguoCustomRanks.refresh(); }, 0);')
    from phone_search_hooks import apply_phone_search_hooks
    app = apply_phone_search_hooks(app)
    app = replace_once(app, "    document.getElementById('search-hot').classList.toggle('is-hidden', !selected);", "    tabs.classList.toggle('custom-single-hot-tab', tabs.children.length <= 1);\n    document.getElementById('search-hot').classList.toggle('is-hidden', !selected);")
    app = replace_once(app, "      status: function (p) { listStatus(p, id); },", "      status: function (p) { listStatus(p, id); if (endpoint === '/api/v1/lists/recommend' && window.HongguoCustomRuntime) window.HongguoCustomRuntime.notify(); },")
    runtime = (custom / 'adapters/runtime.js').read_text() + '\n' + (custom / 'adapters/ranking.js').read_text()
    # The runtime needs access to upstream closure-owned controllers/state.
    closing = '\n}());'
    if not app.rstrip().endswith(closing):
        raise ValueError('Upstream app closure ending changed')
    position = app.rfind(closing)
    app = app[:position] + '\n' + runtime + app[position:]
    index = replace_once((root / INDEX).read_text(), '</head>', '  <link rel="stylesheet" href="/custom/custom-tv.css">\n  <link rel="stylesheet" href="/custom/custom-playback.css">\n  <link rel="stylesheet" href="/custom/custom-shell.css">\n  <link rel="stylesheet" href="/custom/child-ui.css">\n</head>')
    index = replace_once(index, '  <script src="/app.js"></script>', '  <script src="/custom/child-policy.js"></script>\n  <script src="/custom/season-order.js"></script>\n  <script src="/app.js"></script>\n  <script src="/custom/custom-tv.js"></script>\n  <script src="/custom/custom-playback.js"></script>\n  <script src="/custom/custom-shell.js"></script>\n  <script src="/custom/child-ui.js"></script>\n  <script src="/custom/custom-navigation.js"></script>\n  <script>window.HongguoCustomUI.init(); window.HongguoCustomShell.init(); window.HongguoCustomPlayback.init(); window.HongguoChildUI.init(); window.HongguoCustomRuntime.childChanged();</script>')
    java = (root / JAVA).read_text()
    anchors = [
        ('    private volatile boolean destroyed;', '    private CustomTvHost customTvHost;\n    private volatile boolean destroyed;'),
        ('        WebSettings settings = webView.getSettings();', '        customTvHost = new CustomTvHost(this, webView, () -> pageReady && !destroyed);\n        WebSettings settings = webView.getSettings();'),
        ('                    pageReady = true;', '                    pageReady = true;\n                    customTvHost.loaded();'),
        ('    protected void onPause() {', '    protected void onPause() {\n        if (customTvHost != null) customTvHost.foreground(false);'),
        ('        super.onResume();', '        super.onResume();\n        if (customTvHost != null) customTvHost.foreground(true);'),
        ('    protected void onDestroy() {', '    protected void onDestroy() {\n        if (customTvHost != null) customTvHost.close();'),
    ]
    for anchor, value in anchors:
        java = replace_once(java, anchor, value)
    updater = '''        appUpdater = new AppUpdater(this, new AppUpdater.Host() {
            public boolean trusted() { return pageReady; }
            public boolean foreground() { return activityForeground; }
            public void restoreFocus() { if (!destroyed && webView != null) { grantWebViewFocus(false); scheduleFullscreen(); } }
            public void allowPrompt(AppUpdater.PromptCheck check) {
                if (!pageReady || webView == null) { check.result(false); return; }
                webView.evaluateJavascript("!!(window.HongguoTV && window.HongguoTV.canShowAppUpdate())", result -> check.result("true".equals(result)));
            }
        });
        webView.addJavascriptInterface(appUpdater.new Bridge(), "HongguoTVUpdates");'''
    java = replace_once(java, updater, '        // Custom build: manual APK upgrades until the B release channel is configured.')
    java = replace_once(java, '                    appUpdater.start();\n', '')
    gradle_path = 'android/app/build.gradle'
    gradle = replace_once((root / gradle_path).read_text(), 'dependencies {', 'dependencies {\n    implementation "com.google.zxing:core:3.5.3"')
    version, version_code = custom_version()
    declared_version = re.search(r'def appVersion = "[^"]+"', gradle)
    declared_code = re.search(r'^[ \t]*versionCode \d+$', gradle, re.MULTILINE)
    if not declared_version or not declared_code:
        raise ValueError('Upstream Android version declaration changed.')
    gradle = replace_once(gradle, declared_version.group(0), 'def appVersion = "%s"' % version)
    gradle = replace_once(gradle, declared_code.group(0), '    versionCode %d' % version_code)
    manifest_path = 'android/app/src/main/AndroidManifest.xml'
    manifest = replace_once((root / manifest_path).read_text(), '    <application', '    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />\n    <application')
    manifest = replace_once(manifest, '            android:name=".MainActivity"', '            android:name=".MainActivity"\n            android:screenOrientation="sensorLandscape"')
    manifest = replace_once(manifest, '    </application>', '        <receiver android:name=".CustomLocalUpdate$ResultReceiver" android:exported="false" />\n        <service android:name=".CustomLocalUpdate$CleanupService" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="true" />\n    </application>')
    player_path = 'android/app/src/main/java/rocks/aston/hongguotv/PlayerBridge.java'
    native_path = 'core/cmd/hongguotv/ui/native-player.js'
    return {player_path: transform_java((root / player_path).read_text()), native_path: transform_native((root / native_path).read_text()), APP: app, INDEX: index, JAVA: java, gradle_path: gradle, manifest_path: manifest}


def validate_output(root, output):
    if output.is_symlink():
        raise ValueError('Output must not be a symlink')
    output = output.resolve()
    if output == root or root.is_relative_to(output) or output.is_relative_to(root / 'android') or output.is_relative_to(root / 'core'):
        raise ValueError('Output overlaps source directories')
    if output.exists():
        marker = output / MARKER
        if not marker.is_file() or marker.is_symlink() or json.loads(marker.read_text()) != {'owner': OWNER, 'source': str(root)}:
            raise ValueError('Refusing to replace output without matching ownership marker: ' + str(output))
    return output


def prepare(root, output):
    root = root.resolve()
    output = validate_output(root, output)
    changes = transforms(root)  # Validate every anchor/input before touching output.
    custom = root / 'android/custom'
    required = ['tv-ui/custom-tv.js', 'tv-ui/custom-tv.css', 'tv-ui/custom-shell.js', 'tv-ui/custom-shell.css', 'phone-ui/index.html', 'phone-ui/phone.js', 'phone-ui/phone.css', 'remote/CustomTvHost.java', 'remote/CustomChildStore.java', 'tv-ui/child-policy.js', 'tv-ui/child-ui.js', 'tv-ui/child-ui.css', 'tv-ui/custom-navigation.js', 'tv-ui/season-order.js', 'phone-ui/phone-child.js', 'phone-ui/phone-update.js', 'remote/CustomLocalUpdate.java', 'remote/CustomPlaybackPolicy.java', 'remote/CustomPlaybackRenderers.java', 'tv-ui/custom-playback.js', 'tv-ui/custom-playback.css', 'build/playback_hooks.py']
    for name in required:
        if not (custom / name).is_file():
            raise ValueError('Missing custom input: ' + name)
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix='.' + output.name + '-stage-', dir=output.parent))
    backup = None
    try:
        ignore = shutil.ignore_patterns('.git', '.gradle', 'build', 'custom', '__pycache__', 'local.properties')
        for name in ['core', 'android']:
            shutil.copytree(root / name, staging / name, ignore=ignore)
        for name in ['go.mod', 'go.sum', 'scripts/build_android_binaries.sh']:
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(root / name, target)
        for name, value in changes.items():
            (staging / name).write_text(value)
        shutil.copytree(custom / 'tv-ui', staging / 'core/cmd/hongguotv/ui/custom')
        shutil.copytree(custom / 'phone-ui', staging / 'android/app/src/main/assets/custom/phone')
        for source in sorted((custom / 'remote').glob('*.java')):
            shutil.copy2(source, staging / Path(JAVA).parent / source.name)
        def hashes(directory):
            return {str(p.relative_to(directory)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(directory.rglob('*')) if p.is_file() and '.git' not in p.parts}
        try:
            commit = subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True, stderr=subprocess.DEVNULL).strip()
        except subprocess.CalledProcessError:
            commit = 'unknown'
        manifest = {'contract': 3, 'integration_hooks': ['key:ui-shell', 'back:ui-shell', 'playback-menu', 'episode-render', 'sidebar-focus', 'content-focus', 'navigation-zone', 'notify:featured-feed-saved-account-mode-cinema', 'native-host-lifecycle', 'updater-disabled'], 'source_commit': commit, 'min_sdk': 23, 'custom_inputs': {name: hashlib.sha256((custom / name).read_bytes()).hexdigest() for name in required + ['adapters/runtime.js']}, 'transformed_sources': {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in changes}, 'files': hashes(staging)}
        (staging / 'custom-build-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
        (staging / MARKER).write_text(json.dumps({'owner': OWNER, 'source': str(root)}) + '\n')
        # Existing output is retained until staging is complete; only owned trees are removed.
        if output.exists():
            validate_output(root, output)
            backup = Path(tempfile.mkdtemp(prefix='.' + output.name + '-old-', dir=output.parent))
            backup.rmdir()
            output.rename(backup)
        try:
            staging.rename(output)
        except BaseException:
            if backup is not None:
                backup.rename(output)
                backup = None
            raise
        if backup is not None:
            shutil.rmtree(backup)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return output


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / '.omx/android-custom')
    args = parser.parse_args()
    try:
        print(prepare(ROOT, args.output))
    except (OSError, ValueError) as error:
        parser.exit(1, 'prepare: ' + str(error) + '\n')
