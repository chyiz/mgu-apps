#!/usr/bin/env node
'use strict';
/**
 * Unit/integration tests for release/build_catalog.js incremental builds (--only, --merge-catalog).
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(__dirname, 'build_catalog.js');
const repoDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
const hasHybrid = repoDoc.components.some((c) => c.id === 'hybrid_capture');
const hasIdrive = fs.existsSync(path.join(ROOT, 'idrive-apps', 'release', 'release.js'));

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-build-catalog-test-'));
process.on('exit', () => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
});

function runBuild(args) {
    return spawnSync(process.execPath, [SCRIPT, ...args], {
        cwd: ROOT,
        encoding: 'utf8',
    });
}

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log(`ok   ${name}`);
}

test('--only cluster_metrics builds only cluster_metrics without merging', () => {
    const outDir = path.join(tmpRoot, 'only-cm');
    const res = runBuild(['--out', outDir, '--only', 'cluster_metrics', '--base-url', 'https://example.test/dl']);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);

    const files = fs.readdirSync(outDir).sort();
    assert(files.some((f) => /^cluster_metrics@.*\.tgz$/.test(f)), `expected cluster_metrics tgz in ${files}`);
    assert(files.includes('cluster_metrics.png'), `expected cluster_metrics.png in ${files}`);
    assert(!files.some((f) => f.startsWith('hybrid_capture')), `unexpected hybrid_capture artifact in ${files}`);
    assert(!files.some((f) => f.startsWith('waze-on-cluster') || f.startsWith('robertn_waze_cluster')), `unexpected idrive-apps artifact in ${files}`);

    const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
    assert.strictEqual(cat.schema, 2);
    assert.deepStrictEqual(cat.components.map((c) => c.id), ['cluster_metrics']);
    assert(cat.components[0].artifact.url.startsWith('https://example.test/dl/cluster_metrics@'));

    const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(store.apps), ['cluster_metrics']);
});

test('--only cluster_metrics --merge-catalog carries over untouched entries bit-for-bit', () => {
    const prevPath = path.join(tmpRoot, 'prev-catalog.json');
    const prevComponents = [
        {
            id: 'cluster_metrics',
            kind: 'app',
            title: 'Old Title',
            description: 'Old Desc',
            author: 'chyiz',
            version: '0.0.1',
            artifact: { name: 'cluster_metrics@0.0.1.tgz', size: 1, sha256: 'oldhash', url: 'https://old/cm.tgz' },
            uninstallable: true,
            mguHmi: ['ID7'],
        },
    ];
    if (hasHybrid) {
        prevComponents.push({
            id: 'hybrid_capture',
            kind: 'app',
            title: 'Hybrid Capture',
            description: 'Keep me',
            author: 'chyiz',
            version: '0.1.0',
            artifact: { name: 'hybrid_capture@0.1.0.tgz', size: 1234, sha256: 'keep-hybrid-sha', url: 'https://keep/hybrid.tgz' },
            uninstallable: true,
            mguHmi: ['ID7'],
            icon: 'hybrid_capture.png',
            iconSha256: 'keep-hybrid-icon-sha',
        });
    }
    if (hasIdrive) {
        prevComponents.push(
            {
                id: 'robertn_waze_cluster',
                kind: 'app',
                title: 'Maps on cluster',
                description: 'Keep waze app',
                author: 'chyiz',
                version: '0.6.13',
                artifact: { name: 'robertn_waze_cluster@0.6.13.tgz', size: 5678, sha256: 'keep-waze-app-sha', url: 'https://keep/waze-app.tgz' },
                uninstallable: true,
                mguHmi: ['ID7'],
                icon: 'robertn_waze_cluster.png',
                iconSha256: 'keep-waze-icon-sha',
                texts: { de: { title: 'Karten im Kombi' } },
            },
            {
                id: 'waze-on-cluster',
                kind: 'tool',
                title: 'waze-on-cluster',
                description: 'Keep waze tool',
                author: 'chyiz',
                version: '0.13.1',
                artifact: { name: 'waze-on-cluster@0.13.1.tgz', size: 9999, sha256: 'keep-waze-tool-sha', url: 'https://keep/waze-tool.tgz' },
            }
        );
    }
    fs.writeFileSync(prevPath, JSON.stringify({ schema: 2, commit: '0000000', components: prevComponents }, null, 2));

    const outDir = path.join(tmpRoot, 'merge-cm');
    const res = runBuild([
        '--out', outDir,
        '--only', 'cluster_metrics',
        '--merge-catalog', prevPath,
        '--base-url', 'https://example.test/dev',
    ]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);

    // Only cluster_metrics artifacts should be written to outDir
    const files = fs.readdirSync(outDir);
    assert(files.some((f) => /^cluster_metrics@.*\.tgz$/.test(f)));
    assert(!files.some((f) => f.startsWith('hybrid_capture')));
    assert(!files.some((f) => f.startsWith('waze-on-cluster') || f.startsWith('robertn_waze_cluster')));

    const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
    const byId = new Map(cat.components.map((c) => [c.id, c]));
    assert.notStrictEqual(byId.get('cluster_metrics').version, '0.0.1');
    assert(byId.get('cluster_metrics').artifact.url.startsWith('https://example.test/dev/cluster_metrics@'));

    const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
    if (hasHybrid) {
        assert.deepStrictEqual(byId.get('hybrid_capture'), prevComponents.find((c) => c.id === 'hybrid_capture'));
        assert.strictEqual(store.apps.hybrid_capture.iconSha256, 'keep-hybrid-icon-sha');
    }
    if (hasIdrive) {
        assert.deepStrictEqual(byId.get('robertn_waze_cluster'), prevComponents.find((c) => c.id === 'robertn_waze_cluster'));
        assert.deepStrictEqual(byId.get('waze-on-cluster'), prevComponents.find((c) => c.id === 'waze-on-cluster'));
        assert.deepStrictEqual(store.apps.robertn_waze_cluster.texts, { de: { title: 'Karten im Kombi' } });
        assert.strictEqual(store.apps['waze-on-cluster'], undefined, 'tool entries must not appear in mgu-store.json apps');
    }
});

if (hasHybrid) {
    test('component missing from --merge-catalog is built automatically', () => {
        const prevPath = path.join(tmpRoot, 'prev-missing-hybrid.json');
        const prevComponents = [];
        if (hasIdrive) {
            prevComponents.push(
                { id: 'robertn_waze_cluster', kind: 'app', title: 'Maps', description: 'd', author: 'chyiz', version: '0.6.13', artifact: { name: 'a.tgz', size: 1, sha256: 's', url: 'u' } },
                { id: 'waze-on-cluster', kind: 'tool', title: 'woc', description: 'd', author: 'chyiz', version: '0.13.1', artifact: { name: 'b.tgz', size: 1, sha256: 's', url: 'u' } }
            );
        }
        fs.writeFileSync(prevPath, JSON.stringify({ schema: 2, components: prevComponents }, null, 2));

        const outDir = path.join(tmpRoot, 'merge-missing');
        const res = runBuild(['--out', outDir, '--only', 'cluster_metrics', '--merge-catalog', prevPath]);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);

        const files = fs.readdirSync(outDir);
        assert(files.some((f) => /^cluster_metrics@.*\.tgz$/.test(f)));
        assert(files.some((f) => /^hybrid_capture@.*\.tgz$/.test(f)), `expected missing hybrid_capture to be built: ${files}`);
    });
}

test('rejects unknown --only target', () => {
    const outDir = path.join(tmpRoot, 'bad-only');
    const res = runBuild(['--out', outDir, '--only', 'nonexistent_app']);
    assert.notStrictEqual(res.status, 0);
    assert(/Unknown --only target/.test(res.stderr), res.stderr);
});

test('rejects missing --merge-catalog path', () => {
    const outDir = path.join(tmpRoot, 'bad-merge');
    const res = runBuild(['--out', outDir, '--only', 'cluster_metrics', '--merge-catalog', path.join(tmpRoot, 'does-not-exist.json')]);
    assert.notStrictEqual(res.status, 0);
    assert(/--merge-catalog file not found/.test(res.stderr), res.stderr);
});

// Verify submodules remain clean after builds
const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
assert(!gitStatus.includes('m idrive7-'), `submodules left dirty:\n${gitStatus}`);

console.log(`${passed}/${passed} passed`);
