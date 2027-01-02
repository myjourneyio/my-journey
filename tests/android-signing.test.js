/**
 * Android Release Signing Test Suite — My Journey
 * Validates:
 * 1. android/app/build.gradle has a release signingConfig reading keystore.properties only when it exists.
 * 2. .gitignore (root and android/.gitignore) covers keystore.properties, *.jks, and *.keystore.
 * 3. No .jks, .keystore, or keystore.properties file is tracked in git.
 * 4. android/keystore.properties.example contains placeholder values and no real password.
 * 5. package.json provides cross-platform cap:build and cap:bundle scripts.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

describe('Android Release Signing', () => {
  test('build.gradle has a release signingConfig that reads keystore.properties and only applies when the file exists', () => {
    const buildGradlePath = path.join(ROOT, 'android', 'app', 'build.gradle');
    assert.ok(fs.existsSync(buildGradlePath), 'android/app/build.gradle must exist');

    const content = fs.readFileSync(buildGradlePath, 'utf8');

    // Keystore properties file loading
    assert.ok(
      content.includes("rootProject.file('keystore.properties')") ||
      content.includes('rootProject.file("keystore.properties")'),
      'build.gradle must reference keystore.properties from rootProject'
    );
    assert.ok(
      content.includes('.exists()'),
      'build.gradle must check if keystore.properties file exists'
    );

    // signingConfigs block
    assert.ok(content.includes('signingConfigs {'), 'build.gradle must declare signingConfigs');
    assert.ok(content.includes('release {'), 'build.gradle must declare release configuration');
    assert.ok(content.includes('storeFile'), 'signingConfigs.release must configure storeFile');
    assert.ok(content.includes('storePassword'), 'signingConfigs.release must configure storePassword');
    assert.ok(content.includes('keyAlias'), 'signingConfigs.release must configure keyAlias');
    assert.ok(content.includes('keyPassword'), 'signingConfigs.release must configure keyPassword');

    // buildTypes.release conditional signing
    assert.ok(content.includes('buildTypes {'), 'build.gradle must declare buildTypes');
    assert.ok(
      content.includes('signingConfig signingConfigs.release'),
      'buildTypes.release must reference signingConfigs.release'
    );

    // Confirm versionCode and versionName remain intact
    assert.ok(/versionCode\s+1\b/.test(content), 'versionCode must remain 1');
    assert.ok(/versionName\s+"1\.0"/.test(content), 'versionName must remain "1.0"');
  });

  test('.gitignore covers keystore.properties, *.jks and *.keystore', () => {
    const rootGitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    const androidGitignore = fs.readFileSync(path.join(ROOT, 'android', '.gitignore'), 'utf8');

    // Root .gitignore assertions
    assert.ok(
      rootGitignore.includes('keystore.properties'),
      'Root .gitignore must ignore keystore.properties'
    );
    assert.ok(
      rootGitignore.includes('*.jks'),
      'Root .gitignore must ignore *.jks'
    );
    assert.ok(
      rootGitignore.includes('*.keystore'),
      'Root .gitignore must ignore *.keystore'
    );

    // android/.gitignore assertions
    assert.ok(
      androidGitignore.includes('keystore.properties'),
      'android/.gitignore must ignore keystore.properties'
    );
    // Ensure *.jks and *.keystore are uncommented in android/.gitignore
    const activeLines = androidGitignore
      .split('\n')
      .map(line => line.trim())
      .filter(line => !line.startsWith('#'));

    assert.ok(
      activeLines.includes('*.jks'),
      'android/.gitignore must actively ignore *.jks (uncommented)'
    );
    assert.ok(
      activeLines.includes('*.keystore'),
      'android/.gitignore must actively ignore *.keystore (uncommented)'
    );
    assert.ok(
      activeLines.includes('keystore.properties'),
      'android/.gitignore must actively ignore keystore.properties'
    );
  });

  test('No .jks, .keystore or keystore.properties file is tracked in git', () => {
    const trackedFiles = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    for (const file of trackedFiles) {
      assert.ok(!file.endsWith('.jks'), `No .jks file may be tracked in git: ${file}`);
      assert.ok(!file.endsWith('.keystore'), `No .keystore file may be tracked in git: ${file}`);
      if (file.endsWith('keystore.properties')) {
        assert.fail(`keystore.properties must not be tracked in git: ${file}`);
      }
    }
  });

  test('The example file contains no real password', () => {
    const examplePath = path.join(ROOT, 'android', 'keystore.properties.example');
    assert.ok(fs.existsSync(examplePath), 'android/keystore.properties.example must exist');

    const content = fs.readFileSync(examplePath, 'utf8');
    const lines = content.split('\n').map(l => l.trim()).filter(Boolean);

    const keys = {};
    for (const line of lines) {
      if (line.includes('=')) {
        const [k, v] = line.split('=');
        keys[k.trim()] = v.trim();
      }
    }

    assert.ok(keys.storeFile, 'Example must include storeFile key');
    assert.ok(keys.storePassword, 'Example must include storePassword key');
    assert.ok(keys.keyAlias, 'Example must include keyAlias key');
    assert.ok(keys.keyPassword, 'Example must include keyPassword key');

    // Confirm passwords are placeholders only
    assert.equal(keys.storePassword, 'CHANGE_ME', 'storePassword must be a placeholder');
    assert.equal(keys.keyPassword, 'CHANGE_ME', 'keyPassword must be a placeholder');
    assert.ok(keys.storeFile.includes('YOUR_USER') || keys.storeFile.includes('path/to'), 'storeFile must contain a placeholder path');
  });

  test('package.json defines cross-platform cap:build and cap:bundle scripts', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

    assert.ok(pkg.scripts['cap:bundle'], 'package.json must contain cap:bundle script');
    assert.ok(pkg.scripts['cap:build'], 'package.json must contain cap:build script');

    assert.ok(
      pkg.scripts['cap:bundle'].includes('bundleRelease'),
      'cap:bundle must build bundleRelease'
    );
    assert.ok(
      pkg.scripts['cap:build'].includes('assembleDebug'),
      'cap:build must build assembleDebug'
    );
    assert.ok(
      pkg.scripts['cap:bundle'].includes('run-gradle.cjs'),
      'cap:bundle must use scripts/run-gradle.cjs'
    );
    assert.ok(
      pkg.scripts['cap:build'].includes('run-gradle.cjs'),
      'cap:build must use scripts/run-gradle.cjs'
    );

    const runnerPath = path.join(ROOT, 'scripts', 'run-gradle.cjs');
    assert.ok(fs.existsSync(runnerPath), 'scripts/run-gradle.cjs must exist');

    const runnerContent = fs.readFileSync(runnerPath, 'utf8');
    assert.ok(runnerContent.includes('gradlew.bat'), 'runner must handle Windows gradlew.bat');
    assert.ok(runnerContent.includes('./gradlew'), 'runner must handle Linux/macOS ./gradlew');
  });

  test('Zero emojis across all newly modified and added files', () => {
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    const filesToCheck = [
      'android/app/build.gradle',
      'android/keystore.properties.example',
      '.gitignore',
      'android/.gitignore',
      'package.json',
      'scripts/run-gradle.cjs',
      'tests/android-signing.test.js'
    ];

    for (const rel of filesToCheck) {
      const fullPath = path.join(ROOT, rel);
      if (fs.existsSync(fullPath)) {
        const text = fs.readFileSync(fullPath, 'utf8');
        assert.ok(!emojiRegex.test(text), `File ${rel} must contain zero emojis`);
      }
    }
  });
});

describe('Release builds cannot silently produce an unsigned bundle', () => {
  test('build.gradle fails the build when keystore.properties is missing', () => {
    const content = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
    assert.ok(
      content.includes('GradleException'),
      'a missing keystore must throw, not quietly skip signing'
    );
    assert.match(content, /taskGraph\.whenReady/, 'the check must run once the task graph is known');
    assert.match(
      content,
      /contains\('debug'\)/,
      'debug packaging must not be blocked by the release keystore check'
    );
    // The throw must live in the else branch of the keystore check, not replace it.
    const elseIndex = content.indexOf('} else {');
    const throwIndex = content.indexOf('GradleException');
    assert.ok(elseIndex > -1 && throwIndex > elseIndex, 'the guard belongs in the missing-keystore branch');
  });
});
