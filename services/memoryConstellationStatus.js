'use strict';

// Zero-LLM deterministic Status recompute for Constellations.
// Summarizes recent state within a 14-day window (max 3 concise lines) from published Episodes
// or active fragment evidence, falling back to latest Episode/Saga when idle.
const protocol = require('./memoryProtocol');
const profileProjection = require('./memoryProfileProjection');
const profileFields = require('./memoryProfileFields');
const { formatUtcInAppTimeZone } = require('../utils/time');

const STATUS_WINDOW_DAYS = 14;
const MAX_STATUS_LINES = 3;

function formatDateTag(rawTime) {
    if (!rawTime) return '';
    try {
        const formatted = formatUtcInAppTimeZone(rawTime, 'en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
        return formatted ? formatted.slice(0, 10) : '';
    } catch {
        const str = String(rawTime || '');
        return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : '';
    }
}

function decryptContent(raw) {
    const text = String(raw || '');
    return text.startsWith('enc:') ? protocol.decrypt(text) : text;
}

function collectRecentEpisodesForEntity(db, entityId, { now = Date.now() } = {}) {
    const rows = db.prepare(`SELECT m.id,m.title,m.content,m.entity_id,m.created_at,
        p.published_at,c.claim_ids_json,c.entity_ids_json
        FROM memory_episode_publications p
        JOIN memories m ON m.id=p.memory_id
        JOIN memory_episode_candidates c ON c.id=p.candidate_id
        WHERE m.layer='episode' AND m.status IN('permanent','ongoing','completed','mature')
        ORDER BY p.published_at DESC LIMIT 80`).all();

    const matched = [];
    for (const row of rows) {
        let eIds = [];
        try { eIds = JSON.parse(row.entity_ids_json || '[]').map(Number); } catch {}
        if (Number(row.entity_id) !== Number(entityId) && !eIds.includes(Number(entityId))) continue;
        let claimIds = [];
        try { claimIds = JSON.parse(row.claim_ids_json || '[]').map(Number).filter(n => n > 0); } catch {}
        matched.push({
            memory_id: row.id,
            title: row.title || '',
            content: decryptContent(row.content).trim(),
            published_at: Number(row.published_at || 0),
            created_at: row.created_at,
            claim_ids: claimIds,
        });
    }
    return matched;
}

function statusEligibleClaim(claim, now = Date.now()) {
    if (!claim) return false;
    const duty = claim.duty?.duty ?? claim.duty;
    if (!['current_state', 'event'].includes(duty)) return false;
    if (['historical', 'cancelled'].includes(claim.temporal_state)) return false;
    if (claim.temporal_state === 'completed') {
        const latest = (claim.sources || []).map(s => Date.parse(s.source_time)).filter(Number.isFinite).sort((a, b) => b - a)[0];
        if (!latest || now - latest > 120 * 24 * 60 * 60 * 1000) return false;
    }
    return true;
}

function collectFallbackStatusClaims(db, input, now = Date.now()) {
    const claims = (Array.isArray(input?.claims) ? input.claims : []).filter(c => statusEligibleClaim(c, now));
    return [...claims].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, MAX_STATUS_LINES);
}

function buildStatusLines(db, entityId, input, { now = Date.now() } = {}) {
    const cutoff = now - STATUS_WINDOW_DAYS * 86400 * 1000;
    const episodes = collectRecentEpisodesForEntity(db, entityId, { now });
    const recentEpisodes = episodes.filter(ep => ep.published_at >= cutoff);
    const claimIds = new Set();
    const lines = [];

    const sourceEpisodes = recentEpisodes.length ? recentEpisodes : episodes.slice(0, 1);
    for (const ep of sourceEpisodes.slice(0, MAX_STATUS_LINES)) {
        const tag = formatDateTag(ep.published_at || ep.created_at);
        const headline = ep.title ? `${ep.title}：${ep.content}` : ep.content;
        const clean = headline.replace(/\s+/g, ' ').trim().slice(0, 130);
        if (clean) lines.push(tag ? `[${tag}] ${clean}` : clean);
        for (const cid of ep.claim_ids) claimIds.add(cid);
    }

    if (lines.length < MAX_STATUS_LINES) {
        const fallbackClaims = collectFallbackStatusClaims(db, input, now);
        for (const claim of fallbackClaims) {
            if (lines.length >= MAX_STATUS_LINES) break;
            const text = String(claim.body || '').replace(/\s+/g, ' ').trim().slice(0, 120);
            if (!text || lines.some(existing => existing.includes(text.slice(0, 24)))) continue;
            const latestDate = (claim.sources || []).map(s => s.source_time).filter(Boolean).sort().at(-1);
            const tag = formatDateTag(latestDate);
            lines.push(tag ? `[${tag}] ${text}` : text);
            claimIds.add(claim.id);
        }
    }

    const eligibleMap = new Map(
        (input?.claims || []).filter(c => statusEligibleClaim(c, now)).map(c => [Number(c.id), c]),
    );
    const groundedClaimIds = [...claimIds].filter(id => eligibleMap.has(id));
    if (!groundedClaimIds.length && eligibleMap.size) {
        groundedClaimIds.push([...eligibleMap.keys()][0]);
    }

    return {
        lines: lines.slice(0, MAX_STATUS_LINES),
        claim_ids: groundedClaimIds,
    };
}

function recompute(db, entityId, { now = Date.now(), force = false } = {}) {
    const id = Number(entityId);
    if (!Number.isSafeInteger(id) || id < 1) return { outcome: 'skipped', reason: 'invalid_entity' };
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_profile_field_publications'").get()) {
        return { outcome: 'skipped', reason: 'profile_fields_not_ready' };
    }

    let input;
    try {
        input = profileProjection.snapshot(db, id, 'status');
    } catch (error) {
        return { outcome: 'skipped', reason: error.code || 'snapshot_unavailable' };
    }
    if (!input?.entity) return { outcome: 'skipped', reason: 'entity_missing' };

    const currentField = profileFields.readField(db, id, 'status');
    const built = buildStatusLines(db, id, input, { now });
    if (!built.lines.length || !built.claim_ids.length) {
        return { outcome: 'no_change', reason: 'no_status_material', entity_id: id };
    }

    const value = built.lines.join('\n');
    const currentValue = String(currentField?.value || '').trim();
    if (!force && currentValue === value && currentField?.input_hash === input.input_hash) {
        return { outcome: 'no_change', reason: 'unchanged', entity_id: id, value };
    }

    const published = profileFields.publish(db, id, 'status', {
        input_hash: input.input_hash,
        expected_revision: Number(currentField?.revision || 0),
        claim_ids: built.claim_ids,
        value,
    }, {
        producer: 'deterministic_rule',
        modelRole: 'deterministic_status_v1',
    });

    return {
        outcome: 'published',
        entity_id: id,
        revision: published.revision,
        lines: built.lines.length,
        value,
    };
}

module.exports = { STATUS_WINDOW_DAYS, MAX_STATUS_LINES, buildStatusLines, recompute };
