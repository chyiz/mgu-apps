#!/usr/bin/env node
'use strict';
/**
 * Builds MGU Store release/catalog artifacts from mgu-repo.json (including nested
 * git submodules) into dist/:
 *   - <id>@<version>.tgz   (OAP package WITHOUT node_modules/oap-sdk; car links donor)
 *   - <id>.png             (<= 128 KiB Store tile icon)
 *   - mgu-store.json       (Layout 1: GitHub Releases metadata)
 *   - catalog.json         (Layout 2: Schema 2 catalog for `catalog` release or USB stick)
 *
 * Usage:
 *   node release/build_catalog.js [--out dist] [--base-url https://github.com/<owner>/<repo>/releases/download/<tag>]
 *                                 [--only id1,id2] [--expected-version x.y.z] [--strict-only]
 *                                 [--merge-catalog path/to/existing-catalog.json]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { checkSource } = require('./check_es2017');

const ROOT = path.resolve(__dirname, '..');
const IDRIVE_APP_IDS = ['robertn_waze_cluster', 'waze-on-cluster'];

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function fill(tpl, vars) {
    return String(tpl).replace(/\{(id|version|dir)\}/g, (_, k) => vars[k]);
}

function parseArgs(argv) {
    const opts = {
        outDir: path.join(ROOT, 'dist'),
        baseUrl: '',
        author: 'chyiz',
        only: null,
        expectedVersion: '',
        strictOnly: false,
        mergeCatalog: '',
    };
    const onlyItems = [];
    for (let i = 2; i < argv.length; i++) {
        if (argv[i] === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
        else if (argv[i] === '--base-url' && argv[i + 1]) opts.baseUrl = argv[++i].replace(/\/+$/, '');
        else if (argv[i] === '--author' && argv[i + 1]) opts.author = argv[++i];
        else if (argv[i] === '--expected-version' && argv[i + 1]) opts.expectedVersion = argv[++i].trim();
        else if (argv[i] === '--strict-only') opts.strictOnly = true;
        else if (argv[i] === '--only' && argv[i + 1]) {
            for (const part of argv[++i].split(',')) {
                const trimmed = part.trim();
                if (trimmed) onlyItems.push(trimmed);
            }
        } else if (argv[i] === '--merge-catalog' && argv[i + 1]) {
            opts.mergeCatalog = path.resolve(argv[++i]);
        } else {
            throw new Error(`Unknown or incomplete argument: ${argv[i]}`);
        }
    }
    if (argv.includes('--only')) {
        if (onlyItems.length === 0) {
            throw new Error('--only requires at least one component id');
        }
        opts.only = new Set(onlyItems);
    }
    if (opts.expectedVersion) {
        if (!opts.only || opts.only.size !== 1) {
            throw new Error('--expected-version requires --only with exactly 1 component id');
        }
        opts.strictOnly = true;
    }
    return opts;
}

function loadExistingCatalog(catalogPath) {
    if (!fs.existsSync(catalogPath)) {
        throw new Error(`--merge-catalog file not found: ${catalogPath}`);
    }
    const doc = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    if (doc.schema !== 2 || !Array.isArray(doc.components)) {
        throw new Error(`--merge-catalog ${catalogPath} must have schema: 2 and components[]`);
    }
    const byId = new Map();
    for (const entry of doc.components) {
        if (entry && typeof entry.id === 'string') {
            byId.set(entry.id, entry);
        }
    }
    return { doc, byId };
}

function verifyPackage(tgzPath, expectedId, expectedVersion) {
    const stat = fs.statSync(tgzPath);
    if (stat.size > 32 * 1024 * 1024) {
        throw new Error(`${path.basename(tgzPath)} exceeds MGU Store 32 MiB limit (${stat.size} bytes)`);
    }
    const listing = execFileSync('tar', ['-tzf', tgzPath], { encoding: 'utf8' });
    const lines = listing.split(/\r?\n/).filter(Boolean);
    const sdkFiles = lines.filter((l) => l.includes('node_modules/oap-sdk'));
    if (sdkFiles.length > 0) {
        throw new Error(`${path.basename(tgzPath)} contains non-redistributable oap-sdk files: ${sdkFiles.join(', ')}`);
    }
    const pkgEntry = lines.includes('package/package.json')
        ? 'package/package.json'
        : (lines.includes('package.json') ? 'package.json' : null);
    if (!pkgEntry) {
        throw new Error(`${path.basename(tgzPath)} is missing package.json`);
    }
    const pkgRaw = execFileSync('tar', ['-xOzf', tgzPath, pkgEntry], { encoding: 'utf8' });
    const pkg = JSON.parse(pkgRaw);
    if (pkg.name !== expectedId) {
        throw new Error(`${path.basename(tgzPath)} package.json name=${JSON.stringify(pkg.name)} !== ${expectedId}`);
    }
    if (pkg.version !== expectedVersion) {
        throw new Error(`${path.basename(tgzPath)} package.json version=${JSON.stringify(pkg.version)} !== ${expectedVersion}`);
    }
    if (!pkg.main || typeof pkg.main !== 'string') {
        throw new Error(`${path.basename(tgzPath)} package.json is missing required "main" field (AppPackageJsonVerifier would reject install)`);
    }
    const prefix = pkgEntry.startsWith('package/') ? 'package/' : '';
    const mainEntry = prefix + pkg.main.replace(/^\.\//, '');
    if (!lines.includes(mainEntry)) {
        throw new Error(`${path.basename(tgzPath)} is missing main entry ${mainEntry}`);
    }
    if (pkg.private !== false) {
        throw new Error(`${path.basename(tgzPath)} package.json must set "private": false`);
    }
    if (!pkg.author || !pkg.license) {
        throw new Error(`${path.basename(tgzPath)} package.json must set "author" and "license"`);
    }
    if (!pkg.oapAppSettings || !pkg.oapAppSettings.someipManifest) {
        throw new Error(`${path.basename(tgzPath)} package.json is missing oapAppSettings.someipManifest`);
    }

    // Node 8.16.2 (ES2017) syntax & runtime-API gate across all bundled app JS files
    const jsEntries = lines.filter((l) => l.endsWith('.js') && !l.includes('node_modules/'));
    for (const entry of jsEntries) {
        const jsSrc = execFileSync('tar', ['-xOzf', tgzPath, entry], { encoding: 'utf8' });
        const errs = checkSource(jsSrc, `${path.basename(tgzPath)}:${entry}`);
        if (errs.length > 0) {
            throw new Error(`Node 8.16.2 (ES2017) check failed:\n  ${errs.join('\n  ')}`);
        }
    }
}

function verifyToolPackage(tgzPath, expectedId, expectedVersion) {
    const stat = fs.statSync(tgzPath);
    if (stat.size > 32 * 1024 * 1024) {
        throw new Error(`${path.basename(tgzPath)} exceeds MGU Store 32 MiB limit (${stat.size} bytes)`);
    }
    const listing = execFileSync('tar', ['-tzf', tgzPath], { encoding: 'utf8' });
    const lines = listing.split(/\r?\n/).filter(Boolean);
    if (!lines.includes('component.json')) {
        throw new Error(`${path.basename(tgzPath)} is missing component.json at root`);
    }
    const compRaw = execFileSync('tar', ['-xOzf', tgzPath, 'component.json'], { encoding: 'utf8' });
    const comp = JSON.parse(compRaw);
    if (comp.id !== expectedId) {
        throw new Error(`${path.basename(tgzPath)} component.json id=${JSON.stringify(comp.id)} !== ${expectedId}`);
    }
    if (comp.version !== expectedVersion) {
        throw new Error(`${path.basename(tgzPath)} component.json version=${JSON.stringify(comp.version)} !== ${expectedVersion}`);
    }
    if (comp.kind !== 'tool') {
        throw new Error(`${path.basename(tgzPath)} component.json kind=${JSON.stringify(comp.kind)} !== "tool"`);
    }
    for (const f of comp.files || []) {
        if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) {
            throw new Error(`${path.basename(tgzPath)} missing sha256 for files/${f.path}`);
        }
        if (!lines.includes(`files/${f.path}`)) {
            throw new Error(`${path.basename(tgzPath)} missing files/${f.path}`);
        }
    }
    for (const u of comp.units || []) {
        if (!lines.includes(`units/${u.name}`)) {
            throw new Error(`${path.basename(tgzPath)} missing units/${u.name}`);
        }
    }
}

function main() {
    const opts = parseArgs(process.argv);
    const repoDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
    if (repoDoc.schema !== 1 || !Array.isArray(repoDoc.components)) {
        throw new Error('mgu-repo.json must have schema: 1 and components[]');
    }

    const idriveDir = path.join(ROOT, 'idrive-apps');
    const idriveReleaseScript = path.join(idriveDir, 'release', 'release.js');
    const hasIdriveApps = fs.existsSync(idriveReleaseScript);

    const validTargets = new Set(repoDoc.components.map((rc) => rc.id));
    if (hasIdriveApps) {
        validTargets.add('idrive-apps');
        for (const id of IDRIVE_APP_IDS) validTargets.add(id);
    }
    if (opts.only) {
        const unknown = [...opts.only].filter((t) => !validTargets.has(t));
        if (unknown.length > 0) {
            throw new Error(`Unknown --only target(s): ${unknown.join(', ')} (valid: ${[...validTargets].join(', ')})`);
        }
    }

    const existing = opts.mergeCatalog ? loadExistingCatalog(opts.mergeCatalog) : null;

    fs.rmSync(opts.outDir, { recursive: true, force: true });
    fs.mkdirSync(opts.outDir, { recursive: true });

    let headCommit = null;
    try {
        headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch (_) {
        headCommit = null;
    }

    const catalogComponents = [];
    const handledIds = new Set();
    let builtCount = 0;
    let carriedCount = 0;

    for (const rc of repoDoc.components) {
        if (rc.kind !== 'app' && rc.kind !== 'tool') {
            throw new Error(`Unsupported component kind in build_catalog.js: ${rc.kind}`);
        }
        const id = rc.id;
        const explicitlySelected = !opts.only || opts.only.has(id);
        const missingFromMerge = Boolean(!opts.strictOnly && existing && !existing.byId.has(id));
        if (!explicitlySelected && !missingFromMerge) {
            if (existing && existing.byId.has(id)) {
                const prevEntry = existing.byId.get(id);
                catalogComponents.push(prevEntry);
                handledIds.add(id);
                carriedCount++;
                console.log(`Carried over ${id}@${prevEntry.version} from existing catalog`);
            }
            continue;
        }
        if (!explicitlySelected && missingFromMerge) {
            console.log(`Component ${id} missing from --merge-catalog; building it`);
        }

        const compDir = path.join(ROOT, rc.path);
        const defaultManifest = rc.kind === 'tool' ? 'component.json' : 'app.json';
        const manifestFile = path.join(compDir, rc.manifest || defaultManifest);
        if (!fs.existsSync(manifestFile)) {
            throw new Error(`Missing manifest ${manifestFile} (did you run 'git submodule update --init --recursive'?)`);
        }
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        const version = manifest.version;
        if (opts.expectedVersion && version !== opts.expectedVersion) {
            throw new Error(`${id}: manifest version ${version} !== expected version ${opts.expectedVersion}`);
        }
        const vars = { id, version, dir: rc.path };

        if (rc.kind === 'tool') {
            if (!rc.build || !rc.build.node) {
                throw new Error(`${id}: expected build.node in mgu-repo.json for tool component`);
            }
            const nodeScript = path.join(ROOT, rc.build.node);
            const nodeArgs = [nodeScript].concat((rc.build.args || []).map((a) => fill(a, vars)));
            execFileSync(process.execPath, nodeArgs, { cwd: ROOT, stdio: 'inherit' });

            const builtTgz = path.join(ROOT, fill(rc.build.output, vars));
            if (!fs.existsSync(builtTgz)) {
                throw new Error(`${id}: expected tool build output at ${builtTgz}`);
            }
            verifyToolPackage(builtTgz, id, version);

            const artifactName = `${id}@${version}.tgz`;
            const destTgz = path.join(opts.outDir, artifactName);
            fs.copyFileSync(builtTgz, destTgz);

            // Clean nested submodule dist/ and daemon/build/ so submodules stay clean
            fs.rmSync(path.dirname(builtTgz), { recursive: true, force: true });
            const daemonBuildDir = path.join(compDir, 'build');
            if (fs.existsSync(daemonBuildDir)) {
                fs.rmSync(daemonBuildDir, { recursive: true, force: true });
            }

            const size = fs.statSync(destTgz).size;
            const sha256 = sha256File(destTgz);
            const artifactUrl = opts.baseUrl ? `${opts.baseUrl}/${artifactName}` : artifactName;
            const entry = {
                id,
                kind: 'tool',
                title: rc.title || manifest.title || id,
                description: rc.description || manifest.description || '',
                author: opts.author,
                version,
                artifact: { name: artifactName, size, sha256, url: artifactUrl },
                optional: rc.optional !== undefined ? Boolean(rc.optional) : Boolean(manifest.optional),
                uninstallable: rc.uninstallable !== undefined ? Boolean(rc.uninstallable) : (manifest.uninstallable !== false),
                mguHmi: rc.mguHmi || manifest.mguHmi || ['ID7', 'ID8'],
            };
            const provides = rc.mguProvides || manifest.mguProvides;
            if (provides) entry.mguProvides = provides;
            const requires = rc.requires || manifest.requires;
            if (requires && Object.keys(requires).length > 0) entry.requires = requires;
            catalogComponents.push(entry);
            handledIds.add(id);
            builtCount++;
            continue;
        }

        if (!rc.build || !rc.build.python) {
            throw new Error(`${id}: expected build.python in mgu-repo.json`);
        }
        const appRepoRoot = path.resolve(compDir, '..', '..');
        if (fs.existsSync(path.join(appRepoRoot, 'package-lock.json')) && !fs.existsSync(path.join(appRepoRoot, 'node_modules'))) {
            execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: appRepoRoot, stdio: 'inherit' });
        }
        const pyScript = path.join(ROOT, rc.build.python);
        const pyArgs = [pyScript, '--omit-sdk'].concat((rc.build.args || []).map((a) => fill(a, vars)));
        execFileSync('python3', pyArgs, { cwd: ROOT, stdio: 'inherit' });

        const builtTgz = path.join(ROOT, fill(rc.build.output, vars));
        if (!fs.existsSync(builtTgz)) {
            throw new Error(`${id}: expected build output at ${builtTgz}`);
        }
        verifyPackage(builtTgz, id, version);

        const artifactName = `${id}@${version}.tgz`;
        const destTgz = path.join(opts.outDir, artifactName);
        fs.copyFileSync(builtTgz, destTgz);

        // Clean nested submodule dist/ so git status stays clean after catalog builds
        const subDistDir = path.dirname(builtTgz);
        fs.rmSync(subDistDir, { recursive: true, force: true });

        const size = fs.statSync(destTgz).size;
        const sha256 = sha256File(destTgz);
        const artifactUrl = opts.baseUrl ? `${opts.baseUrl}/${artifactName}` : artifactName;

        let iconName = null;
        let iconSha256 = null;
        const srcIcon = path.join(compDir, rc.icon || 'icon.png');
        if (fs.existsSync(srcIcon)) {
            const iconStat = fs.statSync(srcIcon);
            if (iconStat.size > 128 * 1024) {
                throw new Error(`${id}: icon ${srcIcon} exceeds 128 KiB Store limit`);
            }
            iconName = `${id}.png`;
            const destIcon = path.join(opts.outDir, iconName);
            fs.copyFileSync(srcIcon, destIcon);
            iconSha256 = sha256File(destIcon);
        }

        const title = rc.title || manifest.title || id;
        const description = rc.description || manifest.description || '';
        const mguHmi = rc.mguHmi || manifest.mguHmi || ['ID7'];
        const requires = rc.requires || manifest.requires || undefined;

        const entry = {
            id,
            kind: 'app',
            title,
            description,
            author: opts.author,
            version,
            artifact: {
                name: artifactName,
                size,
                sha256,
                url: artifactUrl,
            },
            uninstallable: rc.uninstallable !== false,
            mguHmi,
        };
        if (requires && Object.keys(requires).length > 0) {
            entry.requires = requires;
        }
        if (iconName) {
            entry.icon = iconName;
            entry.iconSha256 = iconSha256;
        }
        catalogComponents.push(entry);
        handledIds.add(id);
        builtCount++;
    }

    if (hasIdriveApps) {
        const idriveSelected = !opts.only || opts.only.has('idrive-apps') || IDRIVE_APP_IDS.some((id) => opts.only.has(id));
        const idriveMissingFromMerge = Boolean(!opts.strictOnly && existing && IDRIVE_APP_IDS.some((id) => !existing.byId.has(id)));
        if (idriveSelected || idriveMissingFromMerge) {
            if (!idriveSelected && idriveMissingFromMerge) {
                console.log('idrive-apps component(s) missing from --merge-catalog; building idrive-apps');
            }
            /* idrive-apps keeps upstream PR-ready versions (unchanged from base,
             * CHANGELOG under ## Unreleased, and "requires": "next"). Clone into a
             * temporary repo and run upstream's own `release.js stamp` there so the
             * submodule stays clean while catalog-develop gets stamped semver
             * versions and resolved requires. */
            const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-idrive-stamp-'));
            const tmpRepo = path.join(tmpRoot, 'repo');
            try {
                execFileSync('git', ['clone', '--no-hardlinks', idriveDir, tmpRepo], { stdio: 'inherit' });
                execFileSync('git', ['-C', tmpRepo, 'fetch', '--tags', idriveDir], { stdio: 'inherit' });
                execFileSync('git', ['-C', tmpRepo, 'config', 'user.name', 'github-actions[bot]'], { stdio: 'ignore' });
                execFileSync('git', ['-C', tmpRepo, 'config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'], { stdio: 'ignore' });
                execFileSync(process.execPath, ['release/release.js', 'stamp', 'waze-on-cluster', 'robertn_waze_cluster'], {
                    cwd: tmpRepo,
                    env: Object.assign({}, process.env, { MGU_RELEASE_LABELS: 'off' }),
                    stdio: 'inherit',
                });
                execFileSync(process.execPath, ['release/release.js', 'build', 'waze-on-cluster', 'robertn_waze_cluster'], {
                    cwd: tmpRepo,
                    stdio: 'inherit',
                });
                const idriveOut = path.join(tmpRepo, 'release', 'out');
                const idriveCatalog = JSON.parse(fs.readFileSync(path.join(idriveOut, 'catalog.json'), 'utf8'));
                for (const entry of idriveCatalog.components || []) {
                    const unresolved = Object.keys(entry.requires || {}).filter((k) => entry.requires[k] === 'next');
                    if (unresolved.length > 0) {
                        throw new Error(`${entry.id}@${entry.version} still has unresolved "next" requires: ${unresolved.join(', ')}`);
                    }
                    const artifactName = entry.artifact.name;
                    const srcTgz = path.join(idriveOut, artifactName);
                    const destTgz = path.join(opts.outDir, artifactName);
                    fs.copyFileSync(srcTgz, destTgz);

                    if (entry.icon) {
                        const srcIcon = path.join(idriveOut, entry.icon);
                        if (fs.existsSync(srcIcon)) {
                            fs.copyFileSync(srcIcon, path.join(opts.outDir, entry.icon));
                        }
                    }

                    const merged = Object.assign({}, entry, {
                        author: opts.author,
                        artifact: Object.assign({}, entry.artifact, {
                            url: opts.baseUrl ? `${opts.baseUrl}/${artifactName}` : artifactName,
                        }),
                    });
                    catalogComponents.push(merged);
                    handledIds.add(merged.id);
                    builtCount++;
                }
            } finally {
                fs.rmSync(tmpRoot, { recursive: true, force: true });
            }
        } else if (existing) {
            for (const id of IDRIVE_APP_IDS) {
                if (!existing.byId.has(id)) continue;
                const prevEntry = existing.byId.get(id);
                catalogComponents.push(prevEntry);
                handledIds.add(id);
                carriedCount++;
                console.log(`Carried over ${id}@${prevEntry.version} from existing catalog`);
            }
        }
    }

    // Carry over any additional entries from --merge-catalog not declared on this branch
    if (existing) {
        for (const prevEntry of existing.doc.components) {
            if (!prevEntry || !prevEntry.id || handledIds.has(prevEntry.id)) continue;
            catalogComponents.push(prevEntry);
            handledIds.add(prevEntry.id);
            carriedCount++;
            console.log(`Preserved external ${prevEntry.id}@${prevEntry.version} from existing catalog`);
        }
    }

    const storeApps = {};
    for (const entry of catalogComponents) {
        if (entry.kind !== 'app') continue;
        storeApps[entry.id] = {
            title: entry.title,
            description: entry.description,
            author: entry.author,
        };
        if (entry.icon) {
            storeApps[entry.id].icon = entry.icon;
            storeApps[entry.id].iconSha256 = entry.iconSha256;
        }
        if (entry.texts) {
            storeApps[entry.id].texts = entry.texts;
        }
    }

    const catalog = {
        schema: 2,
        ...(headCommit ? { commit: headCommit } : {}),
        components: catalogComponents,
    };
    fs.writeFileSync(path.join(opts.outDir, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
    fs.writeFileSync(path.join(opts.outDir, 'mgu-store.json'), JSON.stringify({ apps: storeApps }, null, 2) + '\n');

    console.log(
        `Built MGU Store catalog (${catalogComponents.length} component(s): ${builtCount} built, ${carriedCount} carried over) in ${path.relative(ROOT, opts.outDir) || '.'}`
    );
}

main();
