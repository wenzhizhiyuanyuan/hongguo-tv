#!/usr/bin/env python3
"""Build only in the generated workspace; upstream signing/flavors are retained."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
from prepare import ROOT, prepare


def name_ui_apks(apk_directory):
    """Use the APK version metadata as the filename's single source of truth."""
    plans = []
    targets = set()
    for apk in sorted(apk_directory.rglob('*.apk')):
        metadata_path = apk.parent / 'output-metadata.json'
        metadata = json.loads(metadata_path.read_text())
        elements = [e for e in metadata.get('elements', []) if e.get('outputFile') == apk.name]
        if len(elements) != 1:
            raise ValueError('Expected one APK version metadata entry: ' + str(apk))
        element = elements[0]
        version = re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:[-+][0-9A-Za-z.+-]+)?', str(element.get('versionName', '')))
        if not version:
            raise ValueError('APK versionName must use a.b.c: ' + str(element.get('versionName')))
        target = apk.with_name('hongguo-tv-ui-' + '.'.join(version.groups()) + '.apk')
        if target in targets or target != apk and target.exists():
            raise ValueError('Custom APK filename collision: ' + str(target))
        targets.add(target)
        plans.append((apk, target, metadata_path, metadata, element))
    for apk, target, metadata_path, metadata, element in plans:
        if target != apk:
            apk.rename(target)
            element['outputFile'] = target.name
            metadata_path.write_text(json.dumps(metadata, indent=2) + '\n')
    return [target for _, target, _, _, _ in plans]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--output', type=Path, default=ROOT / '.omx/android-custom')
    parser.add_argument('--variant', choices=['standardDebug', 'standardRelease', 'mpvDebug', 'mpvRelease'], default='standardDebug')
    args = parser.parse_args()
    output = prepare(ROOT, args.output)
    print('Prepared: ' + str(output), flush=True)
    if args.prepare_only:
        return
    env = os.environ.copy()
    # MainActivity verifies the child's version before loading its page. Both
    # upstream builders must receive the same value (their defaults differ).
    import re
    declared = re.search(r'def appVersion = "([^"]+)"', (output / 'android/app/build.gradle').read_text())
    if not declared:
        raise ValueError('Upstream Android version declaration changed.')
    if env.get('VERSION') and env.get('HONGGUO_CORE_VERSION') and env['VERSION'] != env['HONGGUO_CORE_VERSION']:
        raise ValueError('VERSION and HONGGUO_CORE_VERSION must match.')
    core_version = env.get('HONGGUO_CORE_VERSION') or env.get('VERSION') or declared.group(1) + '-custom-dev'
    env['VERSION'] = env['HONGGUO_CORE_VERSION'] = core_version
    sdk = next((Path(p).expanduser() for p in [env.get('ANDROID_HOME', ''), env.get('ANDROID_SDK_ROOT', ''), str(Path.home() / 'Library/Android/sdk'), str(Path.home() / 'Android/Sdk')] if p and Path(p).expanduser().is_dir()), None)
    if sdk is None:
        raise ValueError('Android SDK missing: set ANDROID_HOME to an SDK with platform android-36 and build-tools.')
    env['ANDROID_HOME'] = str(sdk)
    if not (sdk / 'platforms/android-36/android.jar').is_file():
        raise ValueError('SDK platform 36 missing: install platforms;android-36 using sdkmanager.')
    if not env.get('JAVA_HOME') and sys.platform == 'darwin':
        result = subprocess.run(['/usr/libexec/java_home', '-v', '17+'], capture_output=True, text=True)
        if result.returncode == 0:
            env['JAVA_HOME'] = result.stdout.strip()
    if env.get('JAVA_HOME'):
        env['PATH'] = str(Path(env['JAVA_HOME']) / 'bin') + os.pathsep + env.get('PATH', '')
    java = shutil.which('java', path=env.get('PATH'))
    if not java:
        raise ValueError('JDK 17+ missing: install it and set JAVA_HOME.')
    version = subprocess.run([java, '-version'], env=env, capture_output=True, text=True)
    import re
    match = re.search(r'version "(\d+)', version.stderr + version.stdout)
    if version.returncode or not match or int(match.group(1)) < 17:
        raise ValueError('JDK 17+ required: set JAVA_HOME to a compatible JDK.')
    ndk = env.get('ANDROID_NDK_HOME') or env.get('ANDROID_NDK_ROOT')
    if not ndk and (sdk / 'ndk').is_dir():
        installed = sorted(p for p in (sdk / 'ndk').iterdir() if p.is_dir())
        ndk = str(installed[-1]) if installed else None
    toolchain = env.get('ANDROID_NDK_TOOLCHAIN_DIR')
    if not toolchain:
        if not ndk or not Path(ndk).is_dir():
            raise ValueError('Android NDK missing: install an NDK and set ANDROID_NDK_HOME.')
        env['ANDROID_NDK_HOME'] = ndk
        candidates = sorted((Path(ndk) / 'toolchains/llvm/prebuilt').glob('*/bin'))
        toolchain = str(candidates[0]) if candidates else ''
    for compiler in ['aarch64-linux-android23-clang', 'armv7a-linux-androideabi23-clang', 'x86_64-linux-android23-clang']:
        if not (Path(toolchain) / compiler).is_file():
            raise ValueError('NDK compiler missing: ' + str(Path(toolchain) / compiler))
    env['ANDROID_NDK_TOOLCHAIN_DIR'] = toolchain
    env['ANDROID_API'] = '23'
    if not shutil.which('go'):
        raise ValueError('Go 1.25+ required on PATH.')
    # Prefer the known compatible Gradle 8 distribution when no wrapper is shipped.
    distributions = sorted((Path.home() / '.gradle/wrapper/dists').glob('gradle-8.*-bin/*/gradle-*/bin/gradle'), reverse=True)
    compatible = [p for p in distributions if tuple(int(n) for n in p.parents[1].name.removeprefix('gradle-').split('.')) >= (8, 13)]
    gradle = str(compatible[0]) if compatible else shutil.which('gradle', path=env.get('PATH'))
    if not gradle:
        raise ValueError('Gradle missing: install a Gradle version compatible with Android Gradle Plugin 8.13.2 (Gradle 8.13+).')
    if args.variant.startswith('mpv'):
        for abi in ['arm64-v8a', 'armeabi-v7a', 'x86_64']:
            if not (output / 'android/app/src/mpv/jniLibs' / abi / 'libmpv.so').is_file():
                raise ValueError('MPV native library missing for ' + abi + '; use standardDebug or prepare existing MPV natives first.')
    subprocess.run(['bash', 'scripts/build_android_binaries.sh'], cwd=output, env=env, check=True)
    subprocess.run([gradle, '--no-daemon', '--no-watch-fs', ':app:assemble' + args.variant[0].upper() + args.variant[1:]], cwd=output / 'android', env=env, check=True)
    apks = name_ui_apks(output / 'android/app/build/outputs/apk')
    if not apks:
        raise ValueError('Gradle completed without APK output.')
    manifest_path = output / 'custom-build-manifest.json'
    manifest = json.loads(manifest_path.read_text())
    manifest['variant'] = args.variant
    manifest['core_version'] = core_version
    manifest['apks'] = {str(apk.relative_to(output)): hashlib.sha256(apk.read_bytes()).hexdigest() for apk in apks}
    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
    for apk in apks:
        print(apk)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit('build: ' + str(error))
