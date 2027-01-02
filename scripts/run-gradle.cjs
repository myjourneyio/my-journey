/**
 * Cross-platform Gradle wrapper execution script.
 * Runs gradlew.bat on Windows and ./gradlew on Linux/macOS.
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const task = process.argv[2] || 'assembleDebug';
const isWindows = process.platform === 'win32';
const androidDir = path.resolve(__dirname, '..', 'android');

let command = isWindows ? 'gradlew.bat' : './gradlew';

if (!isWindows) {
  const gradlewPath = path.join(androidDir, 'gradlew');
  try {
    fs.chmodSync(gradlewPath, 0o755);
  } catch {
    // Ignore permission errors if file system does not support chmod
  }
}

const result = spawnSync(command, [task], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: isWindows
});

if (result.error) {
  console.error(`Failed to execute Gradle task ${task}:`, result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 0);
