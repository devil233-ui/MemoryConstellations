/**
 * spotCheckModel — 用户模型的事后抽查（零 LLM）
 *
 * 背景：`services/cognitiveModel.js` Phase 8 一直在 require 这个文件，但它从来没被提交过，
 * 于是每一轮 `[UserModel] autoSpotCheck error: Cannot find module` —— 抽查形同虚设。
 * 这个文件把它补上，且刻意**不调模型**：抽查要的是「证据还在不在」，不是再让模型评价一遍。
 *
 * 判定口径（按顺序，命中即停）：
 *   1. 条目没有证据 id（source_fragment_ids 空）→ evidence_missing，降置信度并打 needs_review
 *   2. 证据 id 一条都不在了（碎片被删/软删）→ evidence_lost，同上
 *   3. 证据存活率 < 50% → evidence_weak，只记一笔，不动置信度
 *   4. 否则 → verified
 *
 * 为什么只降不删：一条特质写错了是判断问题，但「证据没了」往往是数据侧事故（合并、删除、
 * 迁移）。降置信度 + 留下 evolution_history，等人或下一轮主动复核来裁决，比自动删除安全。
 *
 * 用法：`await autoSpotCheck()` 或 `await autoSpotCheck([{id}, {id}])` 指定要查的条目。
 * 返回 { checked, verified, flagged, details }。
 */

const { getDb } = require('../database');

const MAX_PER_RUN = 3;          // 每轮最多抽查 3 条，避免一次扫全表
const CONFIDENCE_PENALTY = 0.1; // 命中 1、2 时降多少
const MIN_CONFIDENCE = 0.3;

function _parseIds(raw) {
    if (Array.isArray(raw)) return raw.filter(v => Number.isInteger(v));
    if (typeof raw !== 'string' || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter(v => Number.isInteger(v)) : [];
    } catch (_) {
        return [];
    }
}

function _aliveFragments(db, ids) {
    if (ids.length === 0) return 0;
    const ph = ids.map(() => '?').join(', ');
    const row = db.prepare(
        `SELECT COUNT(*) AS c FROM memory_fragments
         WHERE id IN (${ph}) AND IFNULL(status, 'active') = 'active'`
    ).get(...ids);
    return row?.c || 0;
}

/**
 * @param {Array<{id:number}|number>} candidates 指定的条目；空则自动挑最近的推断型条目
 */
async function autoSpotCheck(candidates = []) {
    const db = getDb();
    const results = [];

    let entries;
    if (Array.isArray(candidates) && candidates.length > 0) {
        const ids = candidates
            .map(c => (typeof c === 'number' ? c : c && c.id))
            .filter(v => Number.isInteger(v));
        if (ids.length === 0) return { checked: 0, verified: 0, flagged: 0, details: [] };
        const ph = ids.map(() => '?').join(', ');
        entries = db.prepare(`SELECT * FROM user_model WHERE id IN (${ph})`).all(...ids);
    } else {
        // 自动抽样：只查「推断来的、还活着的」条目，直接陈述的不用抽查
        entries = db.prepare(`
            SELECT * FROM user_model
            WHERE status = 'active'
              AND IFNULL(source_quality, 'inferred') <> 'direct_statement'
            ORDER BY updated_at DESC
            LIMIT ?
        `).all(MAX_PER_RUN);
    }

    for (const entry of entries.slice(0, MAX_PER_RUN)) {
        const ids = _parseIds(entry.source_fragment_ids);
        const alive = _aliveFragments(db, ids);
        const ratio = ids.length === 0 ? 0 : alive / ids.length;

        let verdict;
        let verdictText;
        if (ids.length === 0) {
            // 2026-12-05: 关掉 bigram 自动锚定后，「没有证据 id」是常态而不是缺陷；
            // 再按缺陷扣分会把这些条目每轮往下压，所以单列一档、不扣分。
            verdict = 'no_evidence';
            verdictText = '条目没有来源碎片 id（自动锚定已停用，等模型显式引用后再补）';
        } else if (alive === 0) {
            verdict = 'evidence_lost';
            verdictText = `${ids.length} 条来源碎片全部不在了（删除或软删）`;
        } else if (ratio < 0.5) {
            verdict = 'evidence_weak';
            verdictText = `来源碎片只剩 ${alive}/${ids.length}，证据基础变薄`;
        } else {
            verdict = 'verified';
            verdictText = `来源碎片 ${alive}/${ids.length} 仍存活`;
        }

        const flagged = verdict === 'evidence_missing' || verdict === 'evidence_lost';
        if (flagged) {
            const nextConfidence = Math.max(MIN_CONFIDENCE,
                Math.round(((entry.confidence ?? 0.5) - CONFIDENCE_PENALTY) * 100) / 100);
            let tags = [];
            try { tags = JSON.parse(entry.tags || '[]'); } catch (_) { tags = []; }
            if (!Array.isArray(tags)) tags = [];
            if (!tags.includes('needs_review')) tags.push('needs_review');

            let history = [];
            try { history = JSON.parse(entry.evolution_history || '[]'); } catch (_) { history = []; }
            if (!Array.isArray(history)) history = [];
            history.push({
                action: 'spot_check',
                verdict,
                observation: verdictText,
                confidence_adjust: nextConfidence - (entry.confidence ?? 0.5),
                at: new Date().toISOString(),
            });

            db.prepare(`
                UPDATE user_model
                SET confidence = ?, tags = ?, evolution_history = ?, updated_at = datetime('now')
                WHERE id = ?
            `).run(nextConfidence, JSON.stringify(tags), JSON.stringify(history), entry.id);
        }

        results.push({ id: entry.id, type: entry.type, verdict, detail: verdictText });
    }

    const verified = results.filter(r => r.verdict === 'verified').length;
    const flaggedCount = results.filter(r => r.verdict === 'evidence_missing' || r.verdict === 'evidence_lost').length;
    if (results.length > 0) {
        console.log(`[SpotCheck] 抽查 ${results.length} 条：verified=${verified} 降级=${flaggedCount} `
            + results.map(r => `#${r.id}:${r.verdict}`).join(' '));
    }

    return { checked: results.length, verified, flagged: flaggedCount, details: results };
}

module.exports = { autoSpotCheck };
