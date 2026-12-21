<a href="https://trustlesswallet.github.io/Trustless/"><img src="https://github.com/user-attachments/assets/b8c370be-840f-4f3e-88a6-5920711ee174" alt="Trustless-logo-dark" height="50" align="middle"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://apps.apple.com/app/apple-store/id6756965117?pt=128138429&ct=github&mt=8"><img src="https://github.com/user-attachments/assets/1c049492-6fb6-43cc-a5eb-0469bbef9b2c" alt="AppStore" height="50" align="middle"></a>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://walletscrutiny.com/iphone/com.btc.trustless/"><img src="https://github.com/user-attachments/assets/7d142492-8520-4469-8022-90f061c42b29" alt="Wallet Scrutiny" height="62" align="middle"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="https://x.com/Trustlessbtc"><img src="https://github.com/user-attachments/assets/d97dcf22-345a-427d-961e-6f4ee308db76" alt="X-logo" height="50" align="middle"></a>

## Intro
Hi! Trustless is a fully open-source, non-custodial (only you have access to your keys), privacy-focused, Bitcoin-only mobile wallet. It is very minimalist and easy to use, yet very functional.

## Table of contents
* [Intro](#intro)
* [Main features](#main-features)
* [Getting started](#getting-started)
* [Reproducible build instructions](#reproducible-build-instructions)
* [Contributing](#contributing)
* [License](#license)

## Main features
* **Bitcoin wallet:** Import or create new wallets, send and receive Bitcoin. Trustless also supports pubkey imports for watch-only wallets and PSBT sigining.

  <img width="250" alt="Bitcoin wallet showing the on-chain balance" src="./assets/Wallet-onboarding.png" />
  <img width="250" alt="Bitcoin wallet in dark mode" src="./.github/images/wallet-dark.png" />


* **Lightning:** Switch between on-chain and lightning wallet with one button. You can top-up and withdraw from your Lightning balance at anytime. Lightning is powered by [Breez SDK](https://breez.technology/) that never has access to your seed phrase. Normal payments and withdrawals require service availability. See the [unilateral exit and recovery guide](RECOVERY.md) for recovery requirements.

  <img width="250" alt="Lightning wallet showing the balance in sats" src="./assets/Lightning-onboarding.png" />
  <img width="250" alt="Lightning wallet in dark mode" src="./.github/images/lightning-dark.png" />

* **Terminal:** Accept Lightning payments, build orders from your item catalog, and track sales from your phone.

  <img width="250" alt="Terminal checkout with a keypad and Generate invoice button" src="./assets/Terminal-onboarding.png" />
  <img width="250" alt="Terminal checkout in dark mode" src="./.github/images/terminal-dark.png" />

* **BTC Map:** Find local and global shops that accept Bitcoin and Lightning payments directly within the app. All thanks to our friends from [BTC Map.](https://github.com/teambtcmap)

  <img width="250" alt="BTCMap" src="https://github.com/user-attachments/assets/9e305d79-f79b-4354-8d07-3f85ed344055" />
  <img width="250" alt="BTCMap" src="https://github.com/user-attachments/assets/4e3807b7-fd53-470c-9cce-ec29f93db3d0" />

* **Balance breakdown:** See actual UTXOs you own by clicking on your total wallet balance.

  <img width="250" alt="Balance details" src="https://github.com/user-attachments/assets/750c5fa2-805a-4e63-8624-2553446a4fa7" />
  <img width="250" alt="Balance details" src="https://github.com/user-attachments/assets/81bb9375-4e1a-42cb-a64e-398be5574015" />

* **Coin control:** Choose which UTXOs to use for a transaction.

  <img width="250" alt="Coin control" src="https://github.com/user-attachments/assets/60111ad7-f238-4bb7-b28f-eb61288d7a22" />
  <img width="250" alt="Coin control" src="https://github.com/user-attachments/assets/68b149fc-02f1-410e-a9ce-be3d30e0f3af" />

* **Custom node and network:** Connect to your own node via Electrum and use testnet network for transaction testing / development.

  <img width="250" alt="Custom node and network" src="https://github.com/user-attachments/assets/3781bfea-ac93-436f-9744-976b59e3f720" />
  <img width="250" alt="Custom node and network" src="https://github.com/user-attachments/assets/b5425274-d652-49a3-b775-7bd16a24265b" />

* **Receive address rotation:** Have 20 unused receive addresses at all times to choose from. This is a privacy feature, because address reuse links payments together.
  <img width="800" alt="Receive rotation" src="https://github.com/user-attachments/assets/71039414-0b14-44d6-8ae6-8794dec7893a" />
  
* **Change address rotation:**  To protect user's privacy even more, all change addresses are automatically derived from 1/n chain and are never reused for receiving. In tandem with the previous feature, Trustless makes it drastically harder to link and track user's BTC.
  <img width="800" alt="Change" src="https://github.com/user-attachments/assets/a5d91210-a1af-45d3-83b0-b71e90920b44" />

## Getting started

To run the project in development mode, you need Node.js 22.14.0 and a setup for ios (xcode) or android (android studio). The required Node version is also recorded in `.nvmrc` and `package.json`.

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/trustlesswallet/trustless.git
    cd trustless
    ```

2.  **Use Node.js 22.14.0:**
    ```bash
    node --version
    ```
    The command must print `v22.14.0` before installing dependencies.

3.  **Install dependencies:**
    ```bash
    npm ci --legacy-peer-deps
    ```

4.  **Run on device / simulator:**

    * **ios (mac only):**
        ```bash
        npm run ios
        ```
        *To run on a physical device, add the `-- --device` flag and ensure your iphone is connected.*

    * **android:**
        ```bash
        npm run android
        ```
        *Make sure you have an android emulator running or a physical device connected.*

    * **Manual build (advanced):**
        If the automated commands fail, you can generate the native directories and build manually:
        ```bash
        npx expo prebuild --clean
        cd ios && pod install && cd ..
        ```
        Then open a trustless workspace file in your ios folder to open the project in xcode. From there you can install the app manually.

#### Making lightning work
Trustless uses [Breez SDK](https://github.com/breez) to handle lightning operations. SDK requires an API key to work. For obvious reasons we don't push the .env file with the key to the GitHub repo. To make lightning work you will have to create your own .env file in the root of the directory and add your own Breez API key there like this:
        ```
        EXPO_PUBLIC_BREEZ_API_KEY=your_api_key
        ```. 
To get the API key just fill out the [form](https://breez.technology/request-api-key/#contact-us-form-sdk) on Breez's website. You will receive a key to your email address. This is completely free.

#### Optional Terminal Pro billing

Terminal checkout, Sales, refunds, basic receipts and encrypted backup work without a billing key. Subscription purchases use RevenueCat’s anonymous identity and verified `terminal_pro` entitlement. Official iOS builds include Trustless’s **public SDK key**. Forks should configure their own RevenueCat project; Android also requires its own store setup. Override the platform’s public SDK key in `.env`:

```dotenv
EXPO_PUBLIC_REVENUECAT_IOS_API_KEY=appl_your_public_sdk_key
EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY=goog_your_public_sdk_key
```

Use a separate RevenueCat project for forks. Never put Apple `.p8` keys or RevenueCat secret keys in the app. Development can explicitly use `EXPO_PUBLIC_REVENUECAT_TEST_API_KEY`; release builds reject Test Store keys. Configure the `terminal_pro` offering with monthly and annual packages for your store products. The pinned purchases SDK is a native dependency, so its first installation requires building a new binary. The public iOS billing identifier is committed for reproducible builds; Apple private keys and RevenueCat secret keys are never included. Free Terminal tools remain usable without a configured billing service.

## Reproducible build instructions

<details>
<summary>Maintainer release checklist</summary>

1. Ensure the working tree is completely clean to avoid the dirty flag.
2. **Bump `android.versionCode` in `app.json`.** It must strictly increase on every release regardless of the version name — check the previous release's value and increment by 1. This is a manual step; nothing enforces it automatically.
3. Set `expo.version` in `app.json` and the root versions in `package.json` and `package-lock.json` to the same release (e.g. `4.0.2`). EAS production builds increment the remote iOS build number automatically. The reproducible Android build reads the local version code.
4. Create and push the new tag:
   `git tag -a 4.0.2 -m "release 4.0.2"`
   `git push origin 4.0.2`
5. Go to GitHub Actions → "Reproducible release build" → Run workflow → enter the tag.
6. Wait for the build to complete and download the unsigned APK artifact (`trustless-unsigned-apk`).
7. **Sign with the existing release keystore. Do not generate a new one** unless you are certain the original is permanently lost (see the recovery note below) — every release must share the same signer so users can install updates in place and verifiers can confirm releases come from the same source.
   `apksigner_path=$(find ~/Library/Android/sdk/build-tools -name "apksigner" | sort -r | head -n 1)`
   `$apksigner_path sign --ks trustless-release.keystore --ks-key-alias trustless-alias --out trustless-v4.0.2-release.apk app-release-unsigned.apk`
8. Generate the official hash:
   `shasum -a 256 trustless-v4.0.2-release.apk`
9. Create the GitHub release. Upload the signed package and paste the hash into the release notes.
10. **Verify the signer matches the previous release** before publishing:
    `$apksigner_path verify --print-certs trustless-v4.0.2-release.apk`
    Compare the SHA-256 cert fingerprint against the last release. If it doesn't match, stop, something is wrong with step 7.

**If the keystore is genuinely lost** (not just misplaced, actually unrecoverable from any backup): generating a replacement is a last resort, not a routine step. It breaks in-place updates for every existing install and resets the signer identity that past releases have been verified against. Only do this if there is truly no way to recover the original file.
```bash
keytool -genkeypair -v -keystore trustless-release.keystore \
  -alias trustless-alias -keyalg RSA -keysize 2048 -validity 10000
```
Immediately back the new file up in at least two separate secure locations before using it, so this is never needed a second time. Note the regeneration in the release notes so users and verifiers understand why the signer changed.

**Build environment:** Ubuntu (linux/amd64), `reactnativecommunity/react-native-android@sha256:88d93a9282e0f54f84cec7b979da6c5e3f20d87f5be246b75c231838be852fec`, Node.js 22.14.0, NDK 27.1.12297006.

</details>

To verify that the official binary was built exactly from the published source code, follow the steps below. This process compares the internal contents of the official signed package (published on GitHub) against a locally built unsigned package (your local build).

The official APK is built on Linux (amd64) inside a pinned Docker container. To get a matching result, your local build must use the same environment.

1. **Download the signed release:**
   Download the official signed file from the GitHub releases page into a new empty directory. Use a published tag in both the download and checkout commands below. The examples use 4.0.2.
```bash
   curl -L -o trustless-release.apk https://github.com/trustlesswallet/trustless/releases/download/4.0.2/trustless-v4.0.2-release.apk
```

2. **Verify the hash matches the one listed on GitHub:**
```bash
   shasum -a 256 trustless-release.apk
```

3. **Clone the repository and check out the release tag:**
```bash
   git clone https://github.com/trustlesswallet/trustless.git
   cd trustless
   git checkout 4.0.2
```

4. **Build the local unsigned package:**
   The official APK is built inside GitHub Actions, whose internal workspace path is `/__w/Trustless/Trustless`. Some native modules embed this absolute build path into their compiled `.so` libraries, so your local build must be mounted at that exact container path to match, regardless of what your local folder is actually named or where it lives on disk.
```bash
   docker run --rm --platform linux/amd64 \
     -v "$(pwd):/__w/Trustless/Trustless" -w /__w/Trustless/Trustless \
     reactnativecommunity/react-native-android@sha256:88d93a9282e0f54f84cec7b979da6c5e3f20d87f5be246b75c231838be852fec \
     bash -c "
     curl -fsSL -o /tmp/node.tar.gz https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.gz && \
     tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1 && \
     rm /tmp/node.tar.gz && \
     node --version && \
     bash reproducibility.sh
     "
```
   *Note: on macOS this runs under emulation and will be slow. A native Linux machine is recommended for faster verification.*

   *If the build fails with a DNS-related error (e.g. `Temporary failure in name resolution`) while Gradle is downloading dependencies, retry with an explicit DNS server:*
```bash
   docker run --rm --platform linux/amd64 --dns 8.8.8.8 \
     -v "$(pwd):/__w/Trustless/Trustless" -w /__w/Trustless/Trustless \
     ...
```

5. **Unpack both packages:**
   Android packages are zip archives. Extract both into separate directories for comparison.
```bash
   cd ..
   mkdir unpacked-signed unpacked-unsigned
   unzip -q -o trustless-release.apk -d unpacked-signed
   unzip -q -o trustless/android/app/build/outputs/apk/release/app-release-unsigned.apk -d unpacked-unsigned
```

6. **Strip metadata and compare:**
   Remove the `META-INF` directory from both folders. This directory contains the cryptographic developer signature and timestamps that will never match between a signed and unsigned package. Compare everything else.
```bash
   rm -rf unpacked-signed/META-INF unpacked-unsigned/META-INF
   diff -r unpacked-signed unpacked-unsigned
```
   If the `diff` command returns empty output, the contents are identical bit-for-bit. The build is reproducible.

#### Important note
For now Android APKs are used exclusively to prove reproducibility. There is no published app on Google Play right now. We don't recommend sideloading the APK to Android devices, since the app hasn't been properly tested there.

#### Lightning reproducibility implications
Trustless uses [Breez SDK](https://github.com/breez) to handle lightning operations. The SDK requires an API key, which is not committed to the repository. Therefore, proper code reproduction is only possible without an API key, meaning lightning won't work in a locally built version. With that said, even without the `.env` file, all lightning-related code is still compiled into the build, guaranteeing code integrity.

## Contributing

We welcome contributions to Trustless! Please follow the standard fork-and-pull request workflow.

### Contribution process

1.  **Fork the repository** to your own github account.
2.  **Clone your fork** to your local machine.
3.  **Create a new branch** for your feature or fix.
4.  **Make your changes** and commit them.
5.  **Push your branch** to your fork.
6.  **Open a pull request** against the `main` branch.

### Guidelines

* **Minimal PRs:** One feature/fix - one PR please.
* **Code style:** Keep code clean and consistent.
* **Testing:** Ensure the app builds and runs via `npm run ios` or `npm run android` before submitting. Also run `npm run test` to see if any tests fail.
* **Issues:** Open an issue to discuss major changes before starting work.

## License

This project is licensed under the **GNU General Public License v3.0** (GPLv3). See the LICENSE file for details.
