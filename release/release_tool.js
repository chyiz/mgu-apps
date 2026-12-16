#!/usr/bin/env node
'use strict';
/**
 * Metadata-driven CI & release orchestration helper for chyiz/mgu-apps.
 *
 * Reads mgu-repo.json so GitHub Actions workflows stay declarative and never
 * hardcode component/submodule lists in shell scripts.
 *
 * Subcommands:
 *   detect-changes --mode <test|release> [--event <name>] [--ref <ref>] [--all] [--files-file <path>] [--github-output <path>]
 *   resolve-component --component <id> --channel <develop|release> [--source-ref <ref>] [--github-output <path>]
 *   bump-version --component <id> --bump <patch|minor|major|none> [--version <x.y.z>] [--repo-dir <dir>] [--github-output <path>]
 *   list-kit-repos [--targets <all|csv>] [--channel <develop|release>] [--github-output <path>]
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseArgs(argv) {
    const cmd = argv[2];
    const flags = {};
    for (let i = 3; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) continue;
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
            flags[key] = true;
        } else {
            flags[key] = next;
            i++;
        }
    }
    return { cmd, flags };
}

function loadRepoDoc(rootDir) {
    const fp = path.join(rootDir || ROOT, 'mgu-repo.json');
    const doc = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (doc.schema !== 1 || !Array.isArray(doc.components)) {
        throw new Error(`Invalid mgu-repo.json at ${fp}`);
    }
    return doc;
}

function writeOutputs(obj, outputPath) {
    if (outputPath) {
        const lines = [];
        for (const [k, v] of Object.entries(obj)) {
            const str = typeof v === 'string' ? v : JSON.stringify(v);
            if (str.includes('\n')) {
                const delim = `EOF_${k}_${Date.now()}`;
                lines.push(`${k}<<${delim}\n${str}\n${delim}`);
            } else {
                lines.push(`${k}=${str}`);
            }
        }
        fs.appendFileSync(outputPath, lines.join('\n') + '\n');
    }
    console.log(JSON.stringify(obj, null, 2));
}

function parseSemver(v) {
    const m = SEMVER_RE.exec(String(v || '').trim());
    if (!m) throw new Error(`Invalid strict X.Y.Z semver: ${JSON.stringify(v)}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function bumpSemver(current, bump, explicit) {
    if (explicit) {
        parseSemver(explicit);
        return explicit.trim();
    }
    const [maj, min, pat] = parseSemver(current);
    switch (bump) {
        case 'none': return `${maj}.${min}.${pat}`;
        case 'patch': return `${maj}.${min}.${pat + 1}`;
        case 'minor': return `${maj}.${min + 1}.0`;
        case 'major': return `${maj + 1}.0.0`;
        default:
            throw new Error(`Invalid bump kind ${JSON.stringify(bump)} (expected patch, minor, major, or none)`);
    }
}

function repoEntriesFromDoc(doc, rootDir) {
    const repos = doc.repos || {};
    const entries = {};
    for (const [key, cfg] of Object.entries(repos)) {
        const present = fs.existsSync(path.join(rootDir, key));
        entries[key] = Object.assign({ key, present }, cfg);
    }
    return entries;
}

function findComponent(doc, componentId) {
    const comp = doc.components.find((c) => c.id === componentId);
    if (comp) {
        const repoKey = comp.repo || comp.path.split('/')[0];
        return { comp, repoKey };
    }
    if (doc.repos && doc.repos[componentId]) {
        return { comp: null, repoKey: componentId };
    }
    return null;
}

function cmdDetectChanges(flags) {
    const rootDir = flags.root ? path.resolve(flags.root) : ROOT;
    const mode = flags.mode || 'test';
    const doc = loadRepoDoc(rootDir);
    const repos = repoEntriesFromDoc(doc, rootDir);
    const repoKeys = Object.keys(repos);

    let forceAll = Boolean(flags.all && flags.all !== 'false');
    let files = [];
    if (flags['files-file'] && fs.existsSync(flags['files-file'])) {
        files = fs.readFileSync(flags['files-file'], 'utf8')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
    } else if (typeof flags.files === 'string' && flags.files.trim()) {
        files = flags.files.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
    }

    const eventName = flags.event || '';
    const ref = flags.ref || '';
    if (eventName === 'workflow_dispatch' || ref.startsWith('refs/tags/')) {
        forceAll = true;
    }

    const touchedRepos = new Set();
    let releaseTools = false;
    let allTests = forceAll;

    if (!forceAll && files.length > 0) {
        for (const f of files) {
            if (f === 'README.md' || f === 'LICENSE' || f === '.gitignore' || f.startsWith('docs/')) {
                continue;
            }
            if (mode === 'release' && (f === '.github/workflows/test.yml' || /^release\/test_.*\.js$/.test(f))) {
                continue;
            }
            if (mode === 'test' && /^release\/test_.*\.js$/.test(f)) {
                releaseTools = true;
                continue;
            }
            const matchedKey = repoKeys.find((k) => f === k || f.startsWith(k + '/'));
            if (matchedKey) {
                touchedRepos.add(matchedKey);
                continue;
            }
            if (f === '.github/workflows/publish.yml' || f === '.github/workflows/release.yml' || f === '.github/workflows/test.yml') {
                forceAll = true;
                allTests = true;
                releaseTools = true;
                continue;
            }
            if (f.startsWith('release/') || f === 'mgu-repo.json' || f === '.gitmodules' || f.startsWith('.github/workflows/')) {
                forceAll = true;
                releaseTools = true;
                continue;
            }
            forceAll = true;
            releaseTools = true;
        }
    }

    const selectedRepos = [];
    for (const k of repoKeys) {
        const entry = repos[k];
        if (!entry.present) continue;
        if (forceAll || touchedRepos.has(k)) {
            selectedRepos.push(entry);
        }
    }
    if (forceAll) {
        releaseTools = true;
    }

    const matrix = selectedRepos.map((r) => ({
        repoKey: r.key,
        repo: r.repo || '',
        components: r.components || [],
        only: r.externalStamp ? r.key : (r.components || []).join(','),
        testCommand: r.test || '',
        goVersionFile: r.goVersionFile || '',
        externalStamp: Boolean(r.externalStamp),
        usesKit: Boolean(r.usesKit),
    }));

    const onlyTargets = [];
    if (!forceAll) {
        for (const r of selectedRepos) {
            if (r.externalStamp) {
                onlyTargets.push(r.key);
            } else {
                for (const cid of r.components || []) onlyTargets.push(cid);
            }
        }
    }

    const idriveSelected = selectedRepos.some((r) => r.key === 'idrive-apps');
    const idriveAppsTest = Boolean(
        repos['idrive-apps'] && repos['idrive-apps'].present && (allTests || touchedRepos.has('idrive-apps'))
    );

    const out = {
        all: String(forceAll),
        any_app: String(selectedRepos.length > 0 || forceAll),
        release_tools: String(releaseTools),
        idrive_apps: String(idriveSelected),
        idrive_apps_test: String(idriveAppsTest),
        only: onlyTargets.join(','),
        matrix: JSON.stringify(matrix),
        has_matrix: String(matrix.length > 0),
    };
    writeOutputs(out, flags['github-output']);
}

function cmdResolveComponent(flags) {
    const rootDir = flags.root ? path.resolve(flags.root) : ROOT;
    const componentId = flags.component;
    const channel = flags.channel || 'develop';
    if (!componentId) throw new Error('--component is required');
    if (channel !== 'develop' && channel !== 'release') {
        throw new Error(`Invalid --channel ${JSON.stringify(channel)} (expected develop or release)`);
    }

    const doc = loadRepoDoc(rootDir);
    const found = findComponent(doc, componentId);
    if (!found) {
        const available = [
            ...doc.components.map((c) => c.id),
            ...Object.keys(doc.repos || {}).filter((k) => doc.repos[k].externalStamp),
        ];
        throw new Error(
            `Component "${componentId}" is not configured on the "${channel}" channel branch ` +
            `(available here: ${available.join(', ') || 'none'}).`
        );
    }

    const { comp, repoKey } = found;
    const repoCfg = (doc.repos && doc.repos[repoKey]) || {};
    const repoPath = path.join(rootDir, repoKey);
    if (!fs.existsSync(repoPath)) {
        throw new Error(`Submodule directory "${repoKey}" does not exist on the "${channel}" branch.`);
    }

    const defaultBranch = (repoCfg.defaultBranch && repoCfg.defaultBranch[channel]) || (channel === 'release' ? 'main' : 'develop');
    const sourceRef = (typeof flags['source-ref'] === 'string' && flags['source-ref'].trim())
        ? flags['source-ref'].trim()
        : defaultBranch;

    let manifestRel = '';
    let currentVersion = '';
    let versionFiles = [];
    let kind = 'external';
    if (comp) {
        kind = comp.kind || 'app';
        const defaultManifest = kind === 'tool' ? 'component.json' : 'app.json';
        const fullManifest = path.join(rootDir, comp.path, comp.manifest || defaultManifest);
        manifestRel = path.relative(repoPath, fullManifest).split(path.sep).join('/');
        if (fs.existsSync(fullManifest)) {
            currentVersion = JSON.parse(fs.readFileSync(fullManifest, 'utf8')).version || '';
        }
        versionFiles = Array.isArray(comp.versionFiles) && comp.versionFiles.length > 0
            ? comp.versionFiles
            : [manifestRel];
    }

    const onlyArg = repoCfg.externalStamp ? repoKey : componentId;

    const out = {
        component_id: componentId,
        channel,
        kind,
        repo_key: repoKey,
        github_repo: repoCfg.repo || '',
        source_ref: sourceRef,
        test_command: repoCfg.test || '',
        go_version_file: repoCfg.goVersionFile || '',
        external_stamp: String(Boolean(repoCfg.externalStamp)),
        uses_kit: String(Boolean(repoCfg.usesKit)),
        only_arg: onlyArg,
        manifest_rel: manifestRel,
        current_version: currentVersion,
        version_files_json: JSON.stringify(versionFiles),
    };
    writeOutputs(out, flags['github-output']);
}

function updateJsonVersion(filePath, newVersion) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const obj = JSON.parse(raw);
    if (obj.version === newVersion) return false;
    // Prefer minimal surgical replacement of top-level "version" field to keep formatting intact
    const re = /^([ \t]*"version"\s*:\s*)"[^"]*"/m;
    if (re.test(raw)) {
        const updated = raw.replace(re, `$1"${newVersion}"`);
        const parsed = JSON.parse(updated);
        if (parsed.version === newVersion) {
            fs.writeFileSync(filePath, updated, 'utf8');
            return true;
        }
    }
    obj.version = newVersion;
    fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    return true;
}

function cmdBumpVersion(flags) {
    const rootDir = flags.root ? path.resolve(flags.root) : ROOT;
    const componentId = flags.component;
    const bump = flags.bump || 'patch';
    const explicit = typeof flags.version === 'string' && flags.version.trim() ? flags.version.trim() : '';
    if (!componentId) throw new Error('--component is required');

    const doc = loadRepoDoc(rootDir);
    const found = findComponent(doc, componentId);
    if (!found || !found.comp) {
        throw new Error(`Cannot bump version for component "${componentId}" (not found in mgu-repo.json components[])`);
    }
    const { comp, repoKey } = found;
    const repoDir = flags['repo-dir'] ? path.resolve(flags['repo-dir']) : path.join(rootDir, repoKey);
    const defaultManifest = comp.kind === 'tool' ? 'component.json' : 'app.json';
    const manifestRel = path.relative(path.join(rootDir, repoKey), path.join(rootDir, comp.path, comp.manifest || defaultManifest))
        .split(path.sep).join('/');
    const manifestPath = path.join(repoDir, manifestRel);
    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Manifest not found: ${manifestPath}`);
    }

    const oldVersion = JSON.parse(fs.readFileSync(manifestPath, 'utf8')).version;
    const newVersion = bumpSemver(oldVersion, bump, explicit);
    const versionFiles = Array.isArray(comp.versionFiles) && comp.versionFiles.length > 0
        ? comp.versionFiles
        : [manifestRel];

    const changedFiles = [];
    for (const rel of versionFiles) {
        const abs = path.join(repoDir, rel);
        if (!fs.existsSync(abs)) {
            throw new Error(`Declared version file missing: ${abs}`);
        }
        if (updateJsonVersion(abs, newVersion)) {
            changedFiles.push(rel);
        }
    }

    const out = {
        component_id: componentId,
        old_version: oldVersion,
        new_version: newVersion,
        changed: String(changedFiles.length > 0),
        changed_files: JSON.stringify(changedFiles),
    };
    writeOutputs(out, flags['github-output']);
}

function cmdListKitRepos(flags) {
    const rootDir = flags.root ? path.resolve(flags.root) : ROOT;
    const channel = flags.channel || 'develop';
    const rawTargets = typeof flags.targets === 'string' ? flags.targets.trim() : 'all';
    const doc = loadRepoDoc(rootDir);
    const repos = repoEntriesFromDoc(doc, rootDir);

    let filterSet = null;
    if (rawTargets && rawTargets !== 'all') {
        filterSet = new Set(rawTargets.split(',').map((s) => s.trim()).filter(Boolean));
    }

    const selected = [];
    for (const r of Object.values(repos)) {
        if (!r.present || !r.usesKit) continue;
        const comps = r.components || [];
        if (filterSet) {
            const hit = filterSet.has(r.key) || comps.some((c) => filterSet.has(c));
            if (!hit) continue;
        }
        // Pick the primary app component to bump on kit rollout (or all app components in this repo)
        const appComps = comps.filter((cid) => {
            const c = doc.components.find((x) => x.id === cid);
            return c && c.kind === 'app';
        });
        selected.push({
            repoKey: r.key,
            repo: r.repo || '',
            kitPath: r.kitPath || 'vendor/mgu-kit',
            branch: (r.defaultBranch && r.defaultBranch[channel]) || 'main',
            testCommand: r.test || '',
            goVersionFile: r.goVersionFile || '',
            components: comps,
            bumpComponents: appComps.length > 0 ? appComps : comps,
            only: comps.join(','),
        });
    }

    const out = {
        matrix: JSON.stringify(selected),
        count: String(selected.length),
    };
    writeOutputs(out, flags['github-output']);
}

function main() {
    const { cmd, flags } = parseArgs(process.argv);
    switch (cmd) {
        case 'detect-changes': return cmdDetectChanges(flags);
        case 'resolve-component': return cmdResolveComponent(flags);
        case 'bump-version': return cmdBumpVersion(flags);
        case 'list-kit-repos': return cmdListKitRepos(flags);
        default:
            throw new Error(`Unknown subcommand: ${cmd || '(none)'}`);
    }
}

try {
    main();
} catch (err) {
    console.error(`release_tool.js error: ${err.message}`);
    process.exit(1);
}
