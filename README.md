# [Discord Phoenix Patcher](https://discord-phoenix-patcher.vendicated.workers.dev/)

A tool to get a working Discord Phoenix build for both desktop and Android platforms.

It downloads Phoenix from Discord's server, then applies a patch to remove the account access gate. Unlike alternatives, this doesn't include any mods. The Phoenix build is otherwise identical to the official Discord release.

## Fork

I forked the repository and added a Github runner that runs every hour and checks for a new App version from Discord, applies the patches for Android arm64 xxhdpi en and sets app ID to com.discord. Then it makes a new release. I created this just so the App would auto update over Obtainium, here's the link to add it to Obtainium:
[<img src="https://raw.githubusercontent.com/ImranR98/Obtainium/refs/heads/main/assets/graphics/badge_obtainium.png" alt="Get it on Obtainium" width="160">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/bl4zee1g/DiscordPhoenixPatcher)

The same runner also checks Discord's desktop manifest every hour and publishes a patched Linux x64 build as `linux-v<version>` when Discord ships a new one. Download the `.tar.gz`, extract it, and run `DiscordDevelopment` from the extracted folder.

Please do check out the [original repository](https://github.com/Vendicated/DiscordPhoenixPatcher) to see how exactly the patching and stuff works. This fork really only adds the github actions bot for releases.
