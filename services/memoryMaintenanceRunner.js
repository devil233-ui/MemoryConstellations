'use strict';

const readMode = require('./memoryReadMode');
const protocol = require('./memoryProtocol');

let active = null;

const REVIEW_STAGES = Object.freeze([
    'fragment_classification', 'node_review',
    'constellation_discovery', 'constellation_identity', 'constellation_admission',
    'episode_publish', 'profile_facts', 'correction_review',
    'possession_sync',
]);

function configuredBackend(options = {}, db = null) {
    if (options.maintenanceBackend) return options.maintenanceBackend;
    if (process.env.MEMORY_MAINTENANCE_BACKEND) {
        const mod = require(process.env.MEMORY_MAINTENANCE_BACKEND);
        if (typeof mod?.propose === 'function') return mod;
        if (typeof mod?.createAdapter === 'function') return mod.createAdapter(options);
    }
    if (process.env.ALLOW_MEMORY_CODEX_CLI === '1') {
        return require('./memoryCodexBackend').createCliAdapter({
            cwd: process.env.MEMORY_CODEX_ISOLATED_CWD,
            executable: process.env.MEMORY_CODEX_EXECUTABLE || 'codex',
        });
    }
    if (process.env.MEMORY_MAINTENANCE_ALLOW_DEFAULT_LLM !== '0') {
        const defaultLlm = require('./memoryDefaultLlmBackend');
        if (defaultLlm.hasDefaultLlmConfig(db)) {
            return defaultLlm.createDefaultLlmBackend(options);
        }
    }
    return null;
}

async function drainReviews(db, backend, limit, target = {}) {
    const result = {};
    const executor = require('./memoryCodexExecutor');
    const rawBackfill = process.env.MEMORY_MAINTENANCE_BACKFILL_LIMIT;
    const parsedBackfill = rawBackfill === undefined || rawBackfill === '' ? 2 : Number(rawBackfill);
    const backfillCap = Number.isFinite(parsedBackfill) ? Math.max(0, parsedBackfill) : 2;
    for (const stage of REVIEW_STAGES) {
        const rows = await executor.runLeased(db, stage, backend,
            { limit, priorityBand: 'current', ...target });
        if (rows.some(r => r.rate_limited === true)) {
            if (rows.length) result[stage] = rows;
            break;
        }
        // 2026-12-16：current 带领完还有余量就领 backfill 带（priority < LIVE_JOB_PRIORITY）。
        // 上游只领 current，而 constellation_admission 等阶段会排出 priority=-1 的 backfill 作业，
        // 这些作业原本永远没人领，导致新星座停在 identity_resolved、画像 projection 一直不 eligible。
        // 2026-12-24：收紧单阶段 backfill 上限（默认 2），并在遇到 429 时立即中止本轮。
        const remaining = Math.min(Math.max(0, limit - rows.length), backfillCap);
        const backfill = remaining > 0
            ? await executor.runLeased(db, stage, backend,
                { limit: remaining, priorityBand: 'backfill', ...target })
            : [];
        const merged = rows.concat(backfill);
        if (merged.length) result[stage] = merged;
        if (backfill.some(r => r.rate_limited === true)) break;
    }
    return result;
}

function backlog(db) {
    const cursor = require('./memoryScribe').lastCursor(db);
    const messages = db.prepare(`SELECT COUNT(*) count FROM messages WHERE status='sent' AND message_type!='image'
        AND (COALESCE(picked_up_at,timestamp)>? OR (COALESCE(picked_up_at,timestamp)=? AND id>?))`)
        .get(cursor.at, cursor.at, cursor.id).count;
    const currentJobs = db.prepare(`SELECT COUNT(*) count FROM memory_jobs
        WHERE status IN('queued','retry') AND priority>=?`).get(require('./memoryProtocol').LIVE_JOB_PRIORITY).count;
    const vectors = db.prepare(`SELECT COUNT(*) count FROM memory_vector_projection
        WHERE status IN('queued','retry') OR (status='running' AND (lease_until IS NULL OR lease_until<=?))`)
        .get(Date.now()).count;
    return { messages, current_jobs: currentJobs, vectors };
}

async function execute(db, options = {}) {
    const targeted = options.targetId != null;
    if (targeted && !options.targetType) protocol.fail('memory_target_type_required');
    if (readMode.semanticMode(db) !== 'running') return { outcome: 'paused', reason: 'maintenance_not_running' };
    const pending = backlog(db);
    const target = targeted ? { targetId: options.targetId, targetType: options.targetType } : {};
    const result = { outcome: 'no_change', backlog: pending, target: targeted ? target : null };
    const ensureForegroundIdle = () => {
        if (!options.childProcess) return;
        const state = require('./memoryForegroundGate').status(db);
        if (state.blocked) protocol.fail(state.reason);
    };
    ensureForegroundIdle();
    if (pending.messages && !targeted) result.scribe = await require('./memoryScribe').checkAndRun();
    const backend = configuredBackend(options, db);
    if (pending.current_jobs) {
        ensureForegroundIdle();
        result.pipeline = await require('./memoryPipeline').tick(db, target);
        if (backend) {
            ensureForegroundIdle();
            result.reviews = await drainReviews(db, backend, options.reviewLimit || Number(process.env.MEMORY_MAINTENANCE_REVIEW_LIMIT) || 10, target);
            ensureForegroundIdle();
            result.pipeline_after_reviews = await require('./memoryPipeline').tick(db, target);
        } else {
            const targetSql = targeted ? ' AND target_type=? AND target_id=?' : '';
            result.reviewer_required = db.prepare(`SELECT COUNT(*) count FROM memory_jobs
                WHERE status IN('queued','retry') AND priority>=? AND stage IN (${REVIEW_STAGES.map(() => '?').join(',')})${targetSql}`)
                .get(require('./memoryProtocol').LIVE_JOB_PRIORITY, ...REVIEW_STAGES,
                    ...(targeted ? [options.targetType, Number(options.targetId)] : [])).count;
        }
    }
    if (pending.vectors && !targeted) {
        ensureForegroundIdle();
        result.vectors = await require('./memoryVectorProjection').drain(db,
        { limit: options.vectorLimit || 16, ...(options.vectorOptions || {}) });
    }
    if (result.scribe || result.pipeline || result.reviews || result.vectors) result.outcome = 'done';
    return result;
}

function tick(db, options = {}) {
    if (active) return Promise.resolve({ outcome: 'skipped', reason: 'single_flight_active' });
    active = require('./memoryProtocol').tracked(db, 'maintenance_runner', () => execute(db, options))
        .finally(() => { active = null; });
    return active;
}

function status() {
    return { active: !!active };
}

module.exports = { REVIEW_STAGES, backlog, configuredBackend, drainReviews, execute, tick, status };
