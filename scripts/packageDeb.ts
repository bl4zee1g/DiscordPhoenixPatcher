import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";

import { checkOutput } from "./lib/output.ts";

const run = promisify(execFile);

process.umask(0o022);

const maintainer = "bl4zee1g <bl4zee1g@users.noreply.github.com>";
const homepage = "https://github.com/bl4zee1g/DiscordPhoenixPatcher";
const dependencies =
    "libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libpulse0, libuuid1, libsecret-1-0";

const postinst = `#!/bin/bash
set -e

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi
`;

async function exists(path: string) {
    return (await lstat(path).catch(() => undefined)) !== undefined;
}

async function directorySize(path: string): Promise<number> {
    let total = 0;
    for (const entry of await readdir(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isDirectory()) {
            total += await directorySize(child);
            continue;
        }
        total += (await lstat(child)).size;
    }
    return total;
}

async function normalizePermissions(path: string) {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
        return;
    }
    if (info.isDirectory()) {
        await chmod(path, 0o755);
        for (const entry of await readdir(path)) {
            await normalizePermissions(join(path, entry));
        }
        return;
    }
    await chmod(path, info.mode & 0o111 ? 0o755 : 0o644);
}

async function copyIfMissing(source: string, destination: string) {
    if (!(await exists(destination)) && (await exists(source))) {
        await cp(source, destination, { recursive: true });
    }
}

async function writeChecksums(staging: string) {
    const files: string[] = [];
    async function walk(path: string) {
        for (const entry of await readdir(path, { withFileTypes: true })) {
            const child = join(path, entry.name);
            if (entry.isDirectory()) {
                if (child !== join(staging, "DEBIAN")) {
                    await walk(child);
                }
            } else if (entry.isFile()) {
                files.push(child);
            }
        }
    }
    await walk(staging);

    const lines = await Promise.all(
        files.sort().map(async path => {
            const hash = createHash("md5");
            for await (const chunk of createReadStream(path)) {
                hash.update(chunk);
            }
            return `${hash.digest("hex")}  ${relative(staging, path)}`;
        })
    );
    await writeFile(join(staging, "DEBIAN/md5sums"), lines.join("\n") + "\n", { mode: 0o644 });
}

async function main() {
    const { values } = parseArgs({
        options: {
            input: { type: "string" },
            version: { type: "string" },
            output: { type: "string" },
            assets: { type: "string", default: "packaging/linux" },
            force: { type: "boolean", short: "f", default: false },
            help: { type: "boolean", short: "h" }
        }
    });
    if (values.help) {
        console.log(
            `
Usage: node scripts/packageDeb.ts --input DIR --version VERSION --output FILE.deb [--assets DIR] [--force|-f]

Packages a patched Linux app directory (as written by patchDesktop --output DIR) into a Debian package.
The package installs the app to /opt/discord-phoenix, a launcher to /usr/bin/discord-phoenix, and the
desktop entry and icons to /usr/share. It expects dpkg-deb and Debian's xz support on the build host.
Requires bin/, lib/, and a desktop entry plus icons from the app's share/ or --assets.`.trim()
        );
        return;
    }

    const input = values.input && resolve(values.input);
    const output = values.output && resolve(values.output);
    const version = values.version;
    if (!input) {
        throw new Error("Use --input DIR with a patched app directory.");
    }
    if (!version || !/^[0-9][0-9A-Za-z.+~-]*$/.test(version)) {
        throw new Error("Use --version with a Debian version such as 2.0.101081.");
    }
    if (!output) {
        throw new Error("Use --output FILE.deb.");
    }
    if (!output.endsWith(".deb")) {
        throw new Error("--output must end with .deb.");
    }
    if (!(await exists(join(input, "bin"))) || !(await exists(join(input, "lib")))) {
        throw new Error("The input directory must contain the patched app's bin/ and lib/.");
    }

    const assets = resolve(values.assets);
    checkOutput(output, values.force, "file");
    const staging = await mkdtemp(join(tmpdir(), "discord-phoenix-deb-"));
    try {
        const app = join(staging, "opt/discord-phoenix");
        await mkdir(app, { recursive: true });
        for (const name of ["bin", "lib"]) {
            await cp(join(input, name), join(app, name), { recursive: true });
        }

        const share = join(staging, "usr/share");
        if (await exists(join(input, "share"))) {
            await cp(join(input, "share"), share, { recursive: true });
        }
        await copyIfMissing(
            join(assets, "applications"),
            join(share, "applications")
        );
        await copyIfMissing(join(assets, "icons"), join(share, "icons"));

        if (!(await readdir(join(share, "applications")).catch(() => [])).some(name => name.endsWith(".desktop"))) {
            throw new Error("The package needs a desktop entry in the app's share/applications or --assets.");
        }

        // Newer Phoenix builds ship bin/discord-phoenix; older ones bin/DiscordDevelopment.
        let executable = "discord-phoenix";
        if (!(await exists(join(app, "bin", executable)))) {
            executable = "DiscordDevelopment";
        }
        if (!(await exists(join(app, "bin", executable)))) {
            throw new Error("The input directory has no Phoenix executable in bin/.");
        }
        await mkdir(join(staging, "usr/bin"), { recursive: true });
        await symlink(`/opt/discord-phoenix/bin/${executable}`, join(staging, "usr/bin/discord-phoenix"));

        const installedSize = Math.ceil((await directorySize(staging)) / 1024);
        const control = `Package: discord-phoenix
Version: ${version}
License: custom
Vendor: ${maintainer}
Architecture: amd64
Maintainer: ${maintainer}
Installed-Size: ${installedSize}
Depends: ${dependencies}
Recommends: libappindicator3-1
Section: default
Priority: optional
Homepage: ${homepage}
Description: Discord Phoenix (development channel) desktop client with the account access gate patched
 Discord Phoenix is Discord's next-generation desktop client. This build is
 patched to remove the account access gate and enable Experiments in Settings.
`;
        await mkdir(join(staging, "DEBIAN"), { recursive: true });
        await writeFile(join(staging, "DEBIAN/control"), control);
        await writeFile(join(staging, "DEBIAN/postinst"), postinst, { mode: 0o755 });

        await writeChecksums(staging);
        await normalizePermissions(staging);

        if (values.force) {
            await rm(output, { force: true });
        }
        await mkdir(dirname(output), { recursive: true });
        await run("dpkg-deb", ["--build", "--root-owner-group", "-Zxz", staging, output], {
            maxBuffer: 1024 * 1024
        });
        console.log(output);
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
