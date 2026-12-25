# MAVIKA Mobile — Security Notes

## Local data encryption — Build 7

- Private-space records are encrypted before persistence with AES-256-GCM (256-bit key, authenticated encryption) using the Expo SDK 58 expo-crypto implementation.
- The random data-encryption key is stored using expo-secure-store, backed by Android Keystore on Android and Keychain on Apple platforms. The key is never hard-coded or committed.
- AsyncStorage stores only a versioned encrypted envelope (nonce + ciphertext + authentication tag), not the plaintext record JSON.
- On first launch after this update, existing Build 6 / legacy plaintext records are read, normalized, encrypted, written to the new encrypted key, and only then are legacy plaintext keys removed. If decryption or migration fails, the app does not overwrite the existing data with demo values.
- Backup export now produces an encrypted envelope. It is device-key-bound in this release; it can be restored on the same installation while its SecureStore key remains available. Cross-device portable backup with a user-controlled recovery secret is a separate future task.
- Android backup rules explicitly exclude the AsyncStorage SQLite database (RKStorage) and SecureStore key material from both cloud backup and Android 12+ device-to-device transfer. This prevents restoring ciphertext without its device-bound key. The exported encrypted backup is also bound to the current installation key; it cannot be restored after uninstalling the app or on another device. A portable password-protected backup is a separate future task.

## Scope and limitations

- No sign-in, cloud sync, chat, shared spaces, or network transfer of personal records in 0.3.0.
- This is at-rest encryption, not end-to-end messaging encryption. Network E2EE will be designed when server delivery is introduced.
- Data is decrypted in app memory while in use. A compromised/unlocked device, rooted OS, malicious accessibility/service software, screenshots, or runtime instrumentation can still expose data.
- Diagnostic reports do not include record contents. Do not log plaintext, keys, or decrypted payloads.
- App-level encryption does not replace Android screen lock, OS updates, device backups, or safe device handling.

## Dependency remediation — Build 6 retained

- domutils: 4.1.2 via css-select 7.0.0, domhandler 6.0.1 and css-what 8.1.0.
- SVG adapter: retained postinstall patch and security smoke test for react-native-svg 15.16.0.
- minimatch: patched 11.0.10 override retained only with Expo fingerprint smoke test.
- Do not run npm audit fix --force; it previously proposed incompatible major-version changes, including downgrading the Expo / React Native toolchain.

## Required verification

CI must run lockfile regeneration, npm ci, security smoke tests, npm audit, Expo Doctor, Android export, native prebuild, and Release APK assembly. Device testing must additionally verify first-run migration, subsequent encrypted reads/writes, backup export/restore, and behavior when the secure key is unavailable.
