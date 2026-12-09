# [Discord Phoenix Patcher](https://discord-phoenix-patcher.vendicated.workers.dev/)

A tool to get a working Discord Phoenix build for both desktop and Android platforms.

It downloads Phoenix from Discord's server, then applies a patch to remove the account access gate. The Phoenix build is otherwise identical to the official Discord release, apart from a small compatibility provider that restores Android rich presence (Discord's RPC service still reads a cache the Phoenix client no longer fills on fresh installs).

## Fork

I forked the repository and added a Github runner that checks Discord every hour. Whenever either the Android alpha or the Linux desktop build changes, it publishes a single release containing both: the patched Android APK (arm64-v8a, xxhdpi, English, app ID com.discord) and the patched Linux x64 app as a `.tar.gz`. If only one platform updated, the other platform's previous build is copied into the new release, so the latest release always contains the newest build of both. Tags look like `v359204-linux2.0.101081`. I created this just so the App would auto update over Obtainium, here's the link to add it to Obtainium:

[<img src="https://raw.githubusercontent.com/ImranR98/Obtainium/refs/heads/main/assets/graphics/badge_obtainium.png" alt="Get it on Obtainium" width="160">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/bl4zee1g/DiscordPhoenixPatcher)

The Linux build is the extracted app directory inside the tarball; run `DiscordDevelopment` from it. A Debian package is also attached; install it with `sudo apt install ./discord-phoenix_<version>_amd64.deb`.

Please do check out the [original repository](https://github.com/Vendicated/DiscordPhoenixPatcher) to see how exactly the patching and stuff works. This fork really only adds the github actions bot for releases.
