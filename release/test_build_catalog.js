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
const hasClusterPlusd = repoDoc.components.some((c) => c.id === 'cluster-plusd');
const hasHybrid = repoDoc.components.some((c) => c.id === 'hybrid_capture');
const hasLocalSend = repoDoc.components.some((c) => c.id === 'mgu-localsend') && repoDoc.components.some((c) => c.id === 'localsend');
const hasDashcamSender = repoDoc.components.some((c) => c.id === 'dashcam_sender');
const hasPictureFrame = repoDoc.components.some((c) => c.id === 'picture_frame');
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
    if (hasClusterPlusd) {
        prevComponents.push({
            id: 'cluster-plusd',
            kind: 'tool',
            title: 'Cluster+ Background Service',
            description: 'Keep cluster-plusd tool',
            author: 'chyiz',
            version: '0.10.9',
            artifact: { name: 'cluster-plusd@0.10.9.tgz', size: 123456, sha256: 'keep-cp-tool-sha', url: 'https://keep/cp-tool.tgz' },
            optional: false,
            uninstallable: true,
            mguHmi: ['ID7'],
        });
    }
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
    if (hasLocalSend) {
        prevComponents.push(
            {
                id: 'mgu-localsend',
                kind: 'tool',
                title: 'LocalSend Service',
                description: 'Keep localsend tool',
                author: 'chyiz',
                version: '0.1.0',
                artifact: { name: 'mgu-localsend@0.1.0.tgz', size: 3333, sha256: 'keep-ls-tool-sha', url: 'https://keep/ls-tool.tgz' },
                optional: true,
                uninstallable: true,
                mguHmi: ['ID7', 'ID8'],
                mguProvides: 'localsend',
            },
            {
                id: 'localsend',
                kind: 'app',
                title: 'LocalSend',
                description: 'Keep localsend app',
                author: 'chyiz',
                version: '0.1.0',
                artifact: { name: 'localsend@0.1.0.tgz', size: 2222, sha256: 'keep-ls-app-sha', url: 'https://keep/ls-app.tgz' },
                requires: { 'mgu-localsend': '0.1.0' },
                uninstallable: true,
                mguHmi: ['ID7'],
                icon: 'localsend.png',
                iconSha256: 'keep-ls-icon-sha',
            }
        );
    }
    if (hasDashcamSender) {
        prevComponents.push({
            id: 'dashcam_sender',
            kind: 'app',
            title: 'Dashcam Sender',
            description: 'Keep dashcam sender',
            author: 'chyiz',
            version: '0.1.0',
            artifact: { name: 'dashcam_sender@0.1.0.tgz', size: 4444, sha256: 'keep-ds-sha', url: 'https://keep/ds.tgz' },
            uninstallable: true,
            mguHmi: ['ID7'],
            icon: 'dashcam_sender.png',
            iconSha256: 'keep-ds-icon-sha',
        });
    }
    if (hasPictureFrame) {
        prevComponents.push({
            id: 'picture_frame',
            kind: 'app',
            title: 'Picture Frame',
            description: 'Keep picture frame',
            author: 'chyiz',
            version: '0.1.0',
            artifact: { name: 'picture_frame@0.1.0.tgz', size: 5555, sha256: 'keep-pf-sha', url: 'https://keep/pf.tgz' },
            uninstallable: true,
            mguHmi: ['ID7'],
            icon: 'picture_frame.png',
            iconSha256: 'keep-pf-icon-sha',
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
    if (hasClusterPlusd) {
        assert.deepStrictEqual(byId.get('cluster-plusd'), prevComponents.find((c) => c.id === 'cluster-plusd'));
        assert.strictEqual(store.apps['cluster-plusd'], undefined, 'tool entries must not appear in mgu-store.json apps');
    }
    if (hasHybrid) {
        assert.deepStrictEqual(byId.get('hybrid_capture'), prevComponents.find((c) => c.id === 'hybrid_capture'));
        assert.strictEqual(store.apps.hybrid_capture.iconSha256, 'keep-hybrid-icon-sha');
    }
    if (hasLocalSend) {
        assert.deepStrictEqual(byId.get('mgu-localsend'), prevComponents.find((c) => c.id === 'mgu-localsend'));
        assert.deepStrictEqual(byId.get('localsend'), prevComponents.find((c) => c.id === 'localsend'));
        assert.strictEqual(store.apps['mgu-localsend'], undefined, 'tool entries must not appear in mgu-store.json apps');
        assert.strictEqual(store.apps.localsend.iconSha256, 'keep-ls-icon-sha');
    }
    if (hasDashcamSender) {
        assert.deepStrictEqual(byId.get('dashcam_sender'), prevComponents.find((c) => c.id === 'dashcam_sender'));
        assert.strictEqual(store.apps.dashcam_sender.iconSha256, 'keep-ds-icon-sha');
    }
    if (hasPictureFrame) {
        assert.deepStrictEqual(byId.get('picture_frame'), prevComponents.find((c) => c.id === 'picture_frame'));
        assert.strictEqual(store.apps.picture_frame.iconSha256, 'keep-pf-icon-sha');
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
        if (hasClusterPlusd) {
            prevComponents.push(
                { id: 'cluster-plusd', kind: 'tool', title: 'Cluster+ Background Service', description: 'd', author: 'chyiz', version: '0.10.9', artifact: { name: 'cp-tool.tgz', size: 1, sha256: 's', url: 'u' } }
            );
        }
        if (hasLocalSend) {
            prevComponents.push(
                { id: 'mgu-localsend', kind: 'tool', title: 'LocalSend Service', description: 'd', author: 'chyiz', version: '0.1.0', artifact: { name: 'ls-tool.tgz', size: 1, sha256: 's', url: 'u' } },
                { id: 'localsend', kind: 'app', title: 'LocalSend', description: 'd', author: 'chyiz', version: '0.1.0', artifact: { name: 'ls-app.tgz', size: 1, sha256: 's', url: 'u' } }
            );
        }
        if (hasDashcamSender) {
            prevComponents.push(
                { id: 'dashcam_sender', kind: 'app', title: 'Dashcam Sender', description: 'd', author: 'chyiz', version: '0.1.0', artifact: { name: 'ds.tgz', size: 1, sha256: 's', url: 'u' } }
            );
        }
        if (hasPictureFrame) {
            prevComponents.push(
                { id: 'picture_frame', kind: 'app', title: 'Picture Frame', description: 'd', author: 'chyiz', version: '0.1.0', artifact: { name: 'pf.tgz', size: 1, sha256: 's', url: 'u' } }
            );
        }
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

if (hasClusterPlusd) {
    test('--only cluster-plusd,cluster_metrics builds tool + app and keeps submodule clean', () => {
        const outDir = path.join(tmpRoot, 'only-cp');
        const res = runBuild(['--out', outDir, '--only', 'cluster-plusd,cluster_metrics', '--base-url', 'https://example.test/dev']);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);

        const files = fs.readdirSync(outDir).sort();
        assert(files.some((f) => /^cluster-plusd@.*\.tgz$/.test(f)), `expected cluster-plusd tgz in ${files}`);
        assert(files.some((f) => /^cluster_metrics@.*\.tgz$/.test(f)), `expected cluster_metrics tgz in ${files}`);
        assert(files.includes('cluster_metrics.png'), `expected cluster_metrics.png in ${files}`);

        const cmManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'idrive7-cluster-plus', 'apps', 'cluster_metrics', 'app.json'), 'utf8'));
        const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
        assert.deepStrictEqual(cat.components.map((c) => c.id), ['cluster-plusd', 'cluster_metrics']);
        const tool = cat.components[0];
        const app = cat.components[1];
        assert.strictEqual(tool.kind, 'tool');
        assert.strictEqual(tool.optional, false);
        assert.deepStrictEqual(tool.mguHmi, ['ID7']);
        assert.strictEqual(app.kind, 'app');
        assert.deepStrictEqual(app.requires, cmManifest.requires);

        const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
        assert.deepStrictEqual(Object.keys(store.apps), ['cluster_metrics']);
    });
}

if (hasLocalSend) {
    test('--only mgu-localsend,localsend builds tool + app and keeps submodule clean', () => {
        const outDir = path.join(tmpRoot, 'only-ls');
        const res = runBuild(['--out', outDir, '--only', 'mgu-localsend,localsend', '--base-url', 'https://example.test/dev']);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);

        const files = fs.readdirSync(outDir).sort();
        assert(files.some((f) => /^mgu-localsend@.*\.tgz$/.test(f)), `expected mgu-localsend tgz in ${files}`);
        assert(files.some((f) => /^localsend@.*\.tgz$/.test(f)), `expected localsend tgz in ${files}`);
        assert(files.includes('localsend.png'), `expected localsend.png in ${files}`);

        const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
        assert.deepStrictEqual(cat.components.map((c) => c.id), ['mgu-localsend', 'localsend']);
        const tool = cat.components[0];
        const app = cat.components[1];
        assert.strictEqual(tool.kind, 'tool');
        assert.strictEqual(tool.mguProvides, 'localsend');
        assert.strictEqual(tool.optional, true);
        assert.strictEqual(app.kind, 'app');
        assert.deepStrictEqual(app.requires, { 'mgu-localsend': tool.version });

        const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
        assert.deepStrictEqual(Object.keys(store.apps), ['localsend']);
    });
}

if (hasDashcamSender) {
    test('--only dashcam_sender builds app, preserves manifest requires, and keeps submodule clean', () => {
        const outDir = path.join(tmpRoot, 'only-ds');
        const res = runBuild(['--out', outDir, '--only', 'dashcam_sender', '--base-url', 'https://example.test/dev']);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);

        const files = fs.readdirSync(outDir).sort();
        assert(files.some((f) => /^dashcam_sender@.*\.tgz$/.test(f)), `expected dashcam_sender tgz in ${files}`);
        assert(files.includes('dashcam_sender.png'), `expected dashcam_sender.png in ${files}`);

        const dsManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'idrive7-dashcam-sender', 'apps', 'dashcam_sender', 'app.json'), 'utf8'));
        const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
        assert.deepStrictEqual(cat.components.map((c) => c.id), ['dashcam_sender']);
        const app = cat.components[0];
        assert.strictEqual(app.kind, 'app');
        assert.deepStrictEqual(app.requires, dsManifest.requires);
        assert.deepStrictEqual(app.mguHmi, ['ID7']);

        const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
        assert.deepStrictEqual(Object.keys(store.apps), ['dashcam_sender']);
    });
}

if (hasPictureFrame) {
    test('--only picture_frame builds standalone app with optional LocalSend and keeps submodule clean', () => {
        const outDir = path.join(tmpRoot, 'only-pf');
        const res = runBuild(['--out', outDir, '--only', 'picture_frame', '--base-url', 'https://example.test/dev']);
        assert.strictEqual(res.status, 0, res.stderr || res.stdout);

        const files = fs.readdirSync(outDir).sort();
        assert(files.some((f) => /^picture_frame@.*\.tgz$/.test(f)), `expected picture_frame tgz in ${files}`);
        assert(files.includes('picture_frame.png'), `expected picture_frame.png in ${files}`);

        const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
        assert.deepStrictEqual(cat.components.map((c) => c.id), ['picture_frame']);
        const app = cat.components[0];
        assert.strictEqual(app.kind, 'app');
        assert.strictEqual(app.requires, undefined, 'mgu-localsend should remain optional for picture_frame');
        assert.deepStrictEqual(app.mguHmi, ['ID7']);

        const store = JSON.parse(fs.readFileSync(path.join(outDir, 'mgu-store.json'), 'utf8'));
        assert.deepStrictEqual(Object.keys(store.apps), ['picture_frame']);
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

test('--expected-version accepts exact manifest version and rejects mismatch', () => {
    const cmVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'idrive7-cluster-plus', 'apps', 'cluster_metrics', 'app.json'), 'utf8')).version;
    const outOk = path.join(tmpRoot, 'exp-ver-ok');
    const okRes = runBuild(['--out', outOk, '--only', 'cluster_metrics', '--expected-version', cmVer]);
    assert.strictEqual(okRes.status, 0, okRes.stderr || okRes.stdout);

    const outBad = path.join(tmpRoot, 'exp-ver-bad');
    const badRes = runBuild(['--out', outBad, '--only', 'cluster_metrics', '--expected-version', '99.99.99']);
    assert.notStrictEqual(badRes.status, 0);
    assert(/manifest version .* !== expected version 99\.99\.99/.test(badRes.stderr), badRes.stderr);
});

test('--strict-only --merge-catalog builds only requested component and preserves external entries', () => {
    const prevPath = path.join(tmpRoot, 'prev-strict.json');
    const externalEntry = {
        id: 'external_demo',
        kind: 'app',
        title: 'External Demo',
        description: 'Preserved from another release',
        author: 'chyiz',
        version: '1.2.3',
        artifact: { name: 'external_demo@1.2.3.tgz', size: 42, sha256: 'deadbeef', url: 'https://example.test/ext.tgz' },
    };
    fs.writeFileSync(prevPath, JSON.stringify({ schema: 2, components: [externalEntry] }, null, 2));

    const outDir = path.join(tmpRoot, 'strict-only');
    const res = runBuild([
        '--out', outDir,
        '--only', 'cluster_metrics',
        '--strict-only',
        '--merge-catalog', prevPath,
        '--base-url', 'https://example.test/rel',
    ]);
    assert.strictEqual(res.status, 0, res.stderr || res.stdout);

    const files = fs.readdirSync(outDir);
    assert(files.some((f) => /^cluster_metrics@.*\.tgz$/.test(f)));
    assert(!files.some((f) => f.startsWith('hybrid_capture') || f.startsWith('localsend') || f.startsWith('dashcam_sender') || f.startsWith('picture_frame')));

    const cat = JSON.parse(fs.readFileSync(path.join(outDir, 'catalog.json'), 'utf8'));
    assert.deepStrictEqual(cat.components.map((c) => c.id), ['cluster_metrics', 'external_demo']);
    assert.deepStrictEqual(cat.components[1], externalEntry);
});

test('check_es2017 rejects ES2018+/Node 10+ syntax and ignores strings, comments, and regexes', () => {
    const { checkSource } = require('./check_es2017');
    assert.deepStrictEqual(
        checkSource(`
            'use strict';
            // a?.b ?? c  catch {}
            const s = "x?.y ?? 1_000";
            const t = \`hello \${1 + 2} ?. ??\`;
            const re = /(foo)?.bar\\?\\?/g;
            async function ok(a) { try { return await a; } catch (e) { return null; } }
        `, 'good.js'),
        []
    );
    assert(checkSource('const x = a?.b;', 'optchain.js').length > 0);
    assert(checkSource('const x = a ?? b;', 'nullish.js').length > 0);
    assert(checkSource('try { foo(); } catch { bar(); }', 'catch.js').length > 0);
    assert(checkSource('const n = 1_000;', 'numsep.js').length > 0);
    assert(checkSource('Promise.resolve().finally(() => {});', 'finally.js').length > 0);
    assert(checkSource('const r = /\\p{L}+/u;', 'unicode.js').length > 0);
});

test('release_tool.js detect-changes, resolve-component, bump-version, and list-kit-repos work', () => {
    const tool = path.join(__dirname, 'release_tool.js');
    const runTool = (args) => {
        const r = spawnSync(process.execPath, [tool, ...args], { cwd: ROOT, encoding: 'utf8' });
        assert.strictEqual(r.status, 0, r.stderr || r.stdout);
        return JSON.parse(r.stdout);
    };

    // 1. detect-changes on single submodule
    const chg = runTool(['detect-changes', '--mode', 'test', '--files', 'idrive7-cluster-plus']);
    assert.strictEqual(chg.all, 'false');
    assert.strictEqual(chg.only, hasClusterPlusd ? 'cluster-plusd,cluster_metrics' : 'cluster_metrics');
    assert.strictEqual(chg.release_tools, 'false');
    const mat = JSON.parse(chg.matrix);
    assert.deepStrictEqual(mat.map((m) => m.repoKey), ['idrive7-cluster-plus']);

    // 2. detect-changes ignores README-only edits
    const docChg = runTool(['detect-changes', '--mode', 'release', '--files', 'README.md']);
    assert.strictEqual(docChg.any_app, 'false');

    // 3. resolve-component
    const resCm = runTool(['resolve-component', '--component', 'cluster_metrics', '--channel', 'develop']);
    assert.strictEqual(resCm.repo_key, 'idrive7-cluster-plus');
    assert.strictEqual(resCm.source_ref, 'develop');
    const resRel = runTool(['resolve-component', '--component', 'cluster_metrics', '--channel', 'release']);
    assert.strictEqual(resRel.source_ref, 'main');

    // 4. bump-version in isolated temp repo dir
    const fakeRepo = path.join(tmpRoot, 'fake-cm');
    fs.mkdirSync(path.join(fakeRepo, 'apps', 'cluster_metrics'), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'apps', 'cluster_metrics', 'app.json'), '{\n  "id": "cluster_metrics",\n  "version": "0.9.29"\n}\n');
    fs.writeFileSync(path.join(fakeRepo, 'package.json'), '{\n  "name": "idrive7-cluster-plus",\n  "version": "0.9.29"\n}\n');
    const bumped = runTool(['bump-version', '--component', 'cluster_metrics', '--bump', 'patch', '--repo-dir', fakeRepo]);
    assert.strictEqual(bumped.old_version, '0.9.29');
    assert.strictEqual(bumped.new_version, '0.9.30');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fakeRepo, 'apps', 'cluster_metrics', 'app.json'), 'utf8')).version, '0.9.30');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(fakeRepo, 'package.json'), 'utf8')).version, '0.9.30');

    // 5. list-kit-repos runs cleanly
    const kitList = runTool(['list-kit-repos', '--targets', 'all', '--channel', 'develop']);
    assert(Array.isArray(JSON.parse(kitList.matrix)));
});

// Verify submodules remain clean after builds
const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
assert(!gitStatus.includes('m idrive7-') && !gitStatus.includes('m mgu-localsend'), `submodules left dirty:\n${gitStatus}`);

console.log(`${passed}/${passed} passed`);
