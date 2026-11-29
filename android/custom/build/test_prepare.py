import tempfile
from pathlib import Path
import unittest
from prepare import MARKER, ROOT, prepare, replace_once, validate_output


class IsolationTests(unittest.TestCase):
    def test_changed_or_duplicate_anchor_rejected(self):
        for text in ['missing', 'anchor anchor']:
            with self.assertRaises(ValueError):
                replace_once(text, 'anchor', 'replacement')

    def test_unowned_output_kept(self):
        with tempfile.TemporaryDirectory() as name:
            output = Path(name)
            sentinel = output / 'personal-file'
            sentinel.write_text('keep')
            with self.assertRaises(ValueError):
                validate_output(ROOT, output)
            self.assertEqual(sentinel.read_text(), 'keep')

    def test_source_overlap_rejected(self):
        for output in [ROOT, ROOT.parent, ROOT / 'android/app', ROOT / 'core/out']:
            with self.assertRaises(ValueError):
                validate_output(ROOT, output)

    def test_prepare_rebuild_and_failed_anchor_preserves_output(self):
        import shutil
        with tempfile.TemporaryDirectory() as name:
            root = Path(name) / 'source'
            root.mkdir()
            # Narrow fixture uses actual integration inputs without copying the entire repository.
            for relative in ['go.mod', 'go.sum', 'scripts/build_android_binaries.sh', 'android/app/build.gradle',
                             'core/cmd/hongguotv/ui/app.js', 'core/cmd/hongguotv/ui/index.html',
                             'android/app/src/main/java/rocks/aston/hongguotv/MainActivity.java',
                             'android/app/src/main/java/rocks/aston/hongguotv/PlayerBridge.java',
                             'android/app/src/main/AndroidManifest.xml', 'core/cmd/hongguotv/ui/native-player.js']:
                target = root / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / relative, target)
            shutil.copytree(ROOT / 'android/custom', root / 'android/custom', ignore=shutil.ignore_patterns('__pycache__'))
            output = Path(name) / 'output'
            java_path = Path('android/app/src/main/java/rocks/aston/hongguotv/MainActivity.java')
            original_java = (root / java_path).read_bytes()
            prepare(root, output)
            generated_java = (output / java_path).read_text()
            self.assertNotIn('new AppUpdater(', generated_java)
            self.assertNotIn('appUpdater.new Bridge()', generated_java)
            self.assertNotIn('appUpdater.start()', generated_java)
            self.assertEqual((root / java_path).read_bytes(), original_java)
            prepare(root, output)
            manifest = (output / 'custom-build-manifest.json').read_bytes()
            app = root / 'core/cmd/hongguotv/ui/app.js'
            app.write_text(app.read_text().replace('  function handleBack() {', '  function changedBack() {'))
            with self.assertRaises(ValueError):
                prepare(root, output)
            self.assertEqual(manifest, (output / 'custom-build-manifest.json').read_bytes())
            self.assertTrue((output / MARKER).exists())


if __name__ == '__main__':
    unittest.main()
