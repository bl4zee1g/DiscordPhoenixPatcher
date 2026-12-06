# [Discord Phoenix Patcher](https://discord-phoenix-patcher.vendicated.workers.dev/)

A tool to get a working Discord Phoenix build for both desktop and Android platforms.

It downloads Phoenix from Discord's server, then applies a patch to remove the account access gate. Unlike alternatives, this doesn't include any mods. The Phoenix build is otherwise identical to the official Discord release.

## Website

You can use the live instance at https://discord-phoenix-patcher.vendicated.workers.dev/

Or run it yourself with

```sh
pnpm dev
```

## Run the patcher locally

1. Install [Node.js](https://nodejs.org/en/download) 24 or newer.
2. Download the [source code](https://github.com/Vendicated/DiscordPhoenixPatcher/archive/refs/heads/main.zip) and extract it.
3. Open a terminal in the extracted folder.

### Building for Desktop

Run the following command. Once done, it will print the folder containing the built app. Move this to a place you can remember, but keep all files together! Open the app by running the appropriate executable for your platform.

```sh
node scripts/patchDesktop.ts
```

The desktop patcher enables Experiments in Settings by default. Uncheck the option on the website or pass `--no-experiments` in the CLI to skip it. If the Experiments patch fails, the build continues and shows a warning.

| Platform | Executable inside the output directory |
| -------- | -------------------------------------- |
| Linux    | `DiscordDevelopment`                   |
| macOS    | `Discord Development.app`              |
| Windows  | `DiscordDevelopment.exe`               |

To patch an already downloaded `full.distro` instead of downloading it again (works offline):

```sh
node scripts/patchDesktop.ts --input full.distro --sha256 sha256-... --output discord-phoenix
```

### Enabling Experiments

You can also just enable experiments without patching the gate. This is useful if you already have Phoenix access and just want to enable Experiments.

```sh
node scripts/patchExperimentSettings.ts ./DiscordPhoenix.AppImage ./output
```

### Building for Android

Run the following command. Adjust the architecture, density, package name, and output file as needed.

```sh
node scripts/patchAndroid.ts --architecture arm64_v8a --density xxhdpi --language en --package com.discord.phoenix --output phoenix.apk
```

Pass `--version <build>` to patch a specific Phoenix Android build instead of the latest alpha.

### Automated Android builds

`.github/workflows/android.yml` checks the Discord alpha tracker every hour and, when a build has no release yet, patches it for ARM64/xxhdpi/English and publishes it as a GitHub release tagged `v<build>`.

1. Fork the repository and enable Actions on the fork.
2. That is it. Each new alpha becomes a release with `discord-phoenix-<build>-arm64-v8a.apk` attached.

CI builds use the stock `com.discord` package name, so the APK replaces official Discord instead of installing alongside it. Because it is signed with this project's key, uninstall official Discord first; Play Store updates for it will no longer apply.

Add the fork to [Obtainium](https://github.com/ImranR98/Obtainium) with the GitHub source, `\.apk$` as the filter, and prereleases disabled. CI reuses `src/web/workers/browser-signing-key.json`, so its APKs share the website build's signature and update each other in place.

