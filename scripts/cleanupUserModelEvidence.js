/**
 * cleanupUserModelEvidence — 清掉被「关键词/bigram 自动锚定」灌进来的假证据
 *
 * 背景：`services/cognitiveModel.js` 关掉了 EVIDENCE_AUTO_MATCH（2026-12-05），但银行里
 * 已经躺着一批脏数据：实测 6 条 stable_trait 各挂 50 条证据，抽样全是无关碎片（游戏推送、
 * B站凭据、画师更新…）；evidence_count 又被拿去做 confidence 的乘数，#3/#10 因此挂到 0.99。
 *
 * 清理口径（保守）：
 *   - 保留：`immutable_fact` 且来自 harvestFacts（LLM 逐条验证过碎片）或带 llm_verified/auto_harvested 标签
 *   - 其余：source_fragment_ids 清空、evidence_count / source_diversity 归零、
 *           confidence 上限压到 0.6、打 `needs_review` 与 `evidence_purged` 标签、留 evolution_history
 *   - 不删条目：判断本身可能还对，只是「证据」这一栏是假的，清掉比删掉诚实
 *
 * 用法：
 *   node scripts/cleanupUserModelEvidence.js            # 只看，不写
 *   node scripts/cleanupUserModelEvidence.js --apply    # 执行（先自动备份到 /root/Backup/）
 */

const path = require('path');
const fs = require('fs');

const BASE = path.resolve(__dirname, '..');
require(path.join(BASE, 'node_modules/dotenv')).config({ path: path.join(BASE, '.env') });

const APPLY = process.argv.includes('--apply');
const CONF_CAP = 0.6;

function safeJson(raw, fallback) {
    try {
        const v = JSON.parse(raw);
        return v === null || v === undefined ? fallback : v;
    } catch (_) {
        return fallback;
    }
}

function isKept(entry) {
    const tags = safeJson(entry.tags, []);
    const tagHit = Array.isArray(tags) && tags.some(t => t === 'llm_verified' || t === 'auto_harvested');
    const fromHarvest = String(entry.migration_source || '').startsWith('harvestFacts');
    return entry.type === 'immutable_fact' && (tagHit || fromHarvest);
}

async function main() {
    const Database = require(path.join(BASE, 'node_modules/better-sqlite3'));
    // 允许指向副本做预演：CLEANUP_DB=/tmp/x.db node scripts/cleanupUserModelEvidence.js --apply
    const dbPath = process.env.CLEANUP_DB || path.join(BASE, 'sanctuary.db');

    if (APPLY) {
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const backupPath = `/root/Backup/sanctuary.db.pre-evidencepurge-${stamp}.db`;
        const src = new Database(dbPath, { readonly: true });
        await src.backup(backupPath);
        src.close();
        console.log(`已备份 → ${backupPath}`);
    }

    process.env.DB_PATH = dbPath;
    const database = require(path.join(BASE, 'database.js'));
    database.initDatabase();
    const db = database.getDb();

    const entries = db.prepare(`
        SELECT id, type, confidence, evidence_count, source_diversity,
               source_fragment_ids, source_quality, tags, migration_source, content
        FROM user_model
        WHERE status = 'active'
        ORDER BY id
    `).all();

    const plan = [];
    for (const e of entries) {
        const ids = safeJson(e.source_fragment_ids, []);
        const hasEvidence = Array.isArray(ids) && ids.length > 0;
        if (!hasEvidence) continue;               // 本来就没证据，不用动
        if (isKept(e)) continue;                  // LLM 验证过的真证据，保留

        plan.push({
            id: e.id,
            type: e.type,
            removed: ids.length,
            confidence: e.confidence,
            nextConfidence: Math.min(CONF_CAP, Math.round((e.confidence ?? 0.5) * 100) / 100),
            content: String(e.content || '').slice(0, 44),
        });
    }

    console.log(`\n活跃条目 ${entries.length} 条，其中需要清理证据的 ${plan.length} 条：`);
    console.log('  id  类型               证据条数  confidence → 新值   内容');
    for (const p of plan) {
        console.log(`  #${String(p.id).padEnd(3)} ${String(p.type).padEnd(18)} ${String(p.removed).padStart(4)}     ${String(p.confidence).padStart(4)} → ${String(p.nextConfidence).padEnd(4)}   ${p.content}`);
    }
    const kept = entries.filter(e => {
        const ids = safeJson(e.source_fragment_ids, []);
        return Array.isArray(ids) && ids.length > 0 && isKept(e);
    });
    console.log(`\n保留（harvestFacts 真证据）：${kept.length} 条${kept.length ? ' → ' + kept.map(k => `#${k.id}(${safeJson(k.source_fragment_ids, []).length})`).join(' ') : ''}`);

    if (!APPLY) {
        console.log('\n干跑结束，未写库。加 --apply 执行。');
        return;
    }

    const tx = db.transaction((items) => {
        for (const p of items) {
            const row = db.prepare('SELECT tags, evolution_history, confidence FROM user_model WHERE id = ?').get(p.id);
            let tags = safeJson(row.tags, []);
            if (!Array.isArray(tags)) tags = [];
            for (const t of ['needs_review', 'evidence_purged']) if (!tags.includes(t)) tags.push(t);
            let history = safeJson(row.evolution_history, []);
            if (!Array.isArray(history)) history = [];
            history.push({
                action: 'evidence_purge',
                reason: 'bigram/keyword anchoring retired (EVIDENCE_AUTO_MATCH=false)',
                removed_evidence: p.removed,
                confidence_before: row.confidence,
                at: new Date().toISOString(),
            });
            db.prepare(`
                UPDATE user_model
                SET source_fragment_ids = '[]', evidence_count = 0, source_diversity = 0,
                    confidence = ?, tags = ?, evolution_history = ?, updated_at = datetime('now')
                WHERE id = ?
            `).run(p.nextConfidence, JSON.stringify(tags), JSON.stringify(history), p.id);
        }
    });
    tx(plan);
    console.log(`\n已清理 ${plan.length} 条条目的假证据。`);
}

main().catch(e => {
    console.error('失败:', e.message);
    process.exit(1);
});
