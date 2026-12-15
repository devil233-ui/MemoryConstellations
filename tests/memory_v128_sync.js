'use strict';

require('./test_env');

const assert = require('node:assert/strict');
const { initDatabase } = require('../database');

async function main() {
    const db = initDatabase();
    const protocol = require('../services/memoryProtocol');
    const scribe = require('../services/memoryScribe');
    const classification = require('../services/memoryClassification');
    const nodeReview = require('../services/memoryNodeReview');
    const evidence = require('../services/memoryEvidenceResolution');
    const eventOrg = require('../services/memoryEventOrganization');
    const storyOrg = require('../services/memoryStoryOrganization');
    const constellation = require('../services/memoryConstellation');
    const discovery = require('../services/memoryConstellationDiscovery');
    const profileProj = require('../services/memoryProfileProjection');
    const profileFields = require('../services/memoryProfileFields');
    const statusSvc = require('../services/memoryConstellationStatus');
    const correction = require('../services/memoryCorrection');
    const possessions = require('../services/memoryPossessions');
    const continuity = require('../services/memoryContinuity');
    const search = require('../services/memorySearchProjection');
    const runner = require('../services/memoryMaintenanceRunner');
    const stateTool = require('../services/tools/manageUserState');
    const collectionTools = require('../services/tools/collectionTools');
    const { USER } = require('../services/memoryConfig');

    assert.equal(db.prepare('SELECT MAX(version) version FROM schema_version').get().version, 128);

    // 1. Default executor blank / pluggable
    assert.equal(runner.configuredBackend({}), null);
    const customBackend = { propose: async () => ({ outcome: 'noop' }) };
    assert.equal(runner.configuredBackend({ maintenanceBackend: customBackend }), customBackend);

    // 2. Protocol 5-attempt circuit breaker & lease renewal
    protocol.enqueueJob(db, {
        stage: 'node_review', targetType: 'claim', targetId: 9001,
        inputRevision: 1, inputHash: 'circuit-test', priority: 100,
    });
    for (let i = 1; i <= 5; i++) {
        db.prepare("UPDATE memory_jobs SET next_attempt_at=0 WHERE stage='node_review' AND target_id=9001").run();
        const leased = protocol.leaseJobs(db, 'node_review', { targetType: 'claim', targetId: 9001 });
        assert.equal(leased.length, 1);
        const renewed = protocol.renewJobLease(db, leased[0], { leaseMs: 60000 });
        assert.ok(renewed.lease_until > Date.now());
        const fin = protocol.finishJob(db, renewed, 'retry', 'transient_err');
        if (i < 5) assert.equal(fin.status, 'retry');
        else assert.equal(fin.status, 'needs_review');
    }

    // 3. Scribe quality guards & projections
    assert.equal(scribe.truncatedContentReason('River 去了陶瓷工坊，而且'), 'scribe_truncated_tail');
    assert.equal(scribe.truncatedContentReason('River read 《Unclosed'), 'scribe_unclosed_delimiter');
    assert.equal(scribe.stripFabricatedTitles('River liked 《Ghost Book》.', 'River liked tea.').brokenSyntax, false);
    assert.equal(scribe.stripFabricatedTitles('River 看了《Ghost Book》。', 'River drank tea.').brokenSyntax, true);

    db.prepare("INSERT OR IGNORE INTO chats(id,name) VALUES(1,'Sync Verification Chat')").run();
    const addMsg = (sender, content, ts) => Number(db.prepare(`INSERT INTO messages(
        chat_id,sender,content,timestamp,is_encrypted,message_type,status,picked_up_at)
        VALUES(1,?,?,?,0,'text','sent',?)`).run(sender, content, ts, ts).lastInsertRowid);

    const recentTs = daysAgo => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 19).replace('T', ' ');
    const m1 = addMsg('user', 'River bought ceramic mug No.3 for the shelf.', recentTs(5));
    const m2 = addMsg('user', 'River finished the kiln glazing workshop.', recentTs(4));
    const m3 = addMsg('user', 'River sketched another teacup pattern today.', recentTs(3));
    const m4 = addMsg('assistant', 'I admire how steady River stays in the studio.', recentTs(2));
    const m5 = addMsg('user', 'River prefers matte stoneware glazes at Pottery Studio.', recentTs(1));

    const batchRes = await scribe.runBatch(db.prepare('SELECT * FROM messages WHERE id IN (?,?,?,?,?) ORDER BY id').all(m1, m2, m3, m4, m5),
        { at: '2020-01-01 00:00:00', id: 0 }, {
            extractEntries: async () => ({
                entries: [
                    { body: 'River bought ceramic mug No.3.', memory_type: 'event', subject: 'user',
                        domain: 'user_statement', temporal_state: 'completed',
                        evidence: [{ message_id: m1, quote: 'bought ceramic mug No.3' }] },
                    { body: 'River finished the kiln glazing workshop.', memory_type: 'event', subject: 'user',
                        domain: 'user_statement', temporal_state: 'completed',
                        evidence: [{ message_id: m2, quote: 'finished the kiln glazing workshop' }] },
                    { body: 'River sketched another teacup pattern.', memory_type: 'event', subject: 'user',
                        domain: 'user_statement', temporal_state: 'completed',
                        evidence: [{ message_id: m3, quote: 'sketched another teacup pattern' }] },
                    { body: 'The assistant admires River’s steadiness in the studio.', memory_type: 'reflection', subject: 'assistant',
                        domain: 'companion_opinion', temporal_state: 'unknown',
                        evidence: [{ message_id: m4, quote: 'how steady River stays in the studio' }] },
                    { body: 'River prefers matte stoneware glazes at Pottery Studio.', memory_type: 'fact', subject: 'user',
                        domain: 'user_statement', temporal_state: 'unknown',
                        evidence: [{ message_id: m5, quote: 'prefers matte stoneware glazes' }] },
                ],
                projections: [
                    { kind: 'collection_profile', name: 'Studio Ceramics', collection_kind: 'physical_item',
                        coverage_state: 'partial', reported_scale: 'dozens of pieces' },
                    { kind: 'collection_membership', collection_name: 'Studio Ceramics',
                        work_title: 'Ceramic Mug No.3', creator: 'Local Kiln', state: 'ordered' },
                    { kind: 'collection_membership', collection_name: 'Studio Ceramics',
                        work_title: 'Ceramic Mug No.3', state: 'owned', notes: 'Placed on top shelf' },
                    { kind: 'working_item', owner: 'shared', item_kind: 'plan',
                        summary: 'Document next firing batch photos', status: 'open', due_at: '2026-09-01' },
                ],
            }),
        });
    assert.equal(batchRes.observations_written, 5);
    assert.equal(batchRes.projections_applied, 4);

    // 4. Collection Vault, State Events, Tools & Recall Context
    const cols = continuity.listCollectionsForApi(db);
    assert.equal(cols.length, 1);
    const colDetail = continuity.getCollectionDetail(db, cols[0].id);
    assert.equal(colDetail.members.length, 1);
    assert.equal(colDetail.members[0].state, 'owned');
    assert.equal(colDetail.members[0].events.length, 2); // ordered -> owned
    const recall = continuity.recallContext(db, 'Studio Ceramics', { tokenBudget: 520 });
    assert.match(recall.text, /Studio Ceramics/);
    assert.match(recall.text, /Document next firing batch photos/);
    const browseRes = await collectionTools[1].handler({ collection_id: cols[0].id });
    assert.equal(browseRes.success, true);
    assert.equal(browseRes.collection.name, 'Studio Ceramics');

    // 5. Constellation Seed Graduation & Discovery Stem
    const seedId = Number(db.prepare(`INSERT INTO entity_profiles(name,category,status,aliases,memory_scope)
        VALUES('Pottery Studio','place','seed','[]','default')`).run().lastInsertRowid);
    db.prepare('UPDATE memory_collections SET entity_id=? WHERE id=?').run(seedId, cols[0].id);

    const claims = db.prepare('SELECT id FROM memory_fragments ORDER BY id').all()
        .map(r => protocol.readClaim(db, require('../services/memoryFragmentEvidence').syntheticId(r.id)));
    for (const c of claims) {
        classification.commit(db, { claimId: c.id, expectedRevision: c.revision, inputHash: c.input_hash,
            outcome: 'linked', links: [{ entity_id: seedId, role: 'subject' }], topics: ['ceramics'], reviewer: 'test' });
        nodeReview.commit(db, { claimId: c.id, entityId: seedId, role: 'subject', expectedRevision: c.revision,
            inputHash: c.input_hash, verdict: 'supported', quote: c.sources[0].quote, reviewer: 'test' });
        assert.equal(evidence.reconcile(db, c.id).state, 'grounded');
    }
    const graduating = constellation.collectGraduatingSeedIds(db);
    assert.ok(graduating.includes(seedId));
    const graduated = constellation.graduateSeeds(db);
    assert.ok(graduated.includes(seedId));
    assert.equal(db.prepare('SELECT status FROM entity_profiles WHERE id=?').get(seedId).status, 'active');
    assert.equal(discovery.coreStemName('《Studio Ceramics》系列'), 'studioceramics');

    // 6. Episode Event Organization (temporal check, 1-hop expand, canonical append_to & merge)
    assert.equal(eventOrg.temporalCompatible(['in_progress', 'completed']), true);
    assert.equal(eventOrg.temporalCompatible(['historical', 'in_progress']), false);
    assert.equal(eventOrg.temporalCompatible(['completed', 'cancelled']), false);

    const cand1 = require('../services/memoryEpisodeCandidates').create(db, [claims[0].id, claims[1].id]);
    const snap1 = require('../services/memoryEpisodeProjection').snapshot(db, cand1.id);
    const ep1 = eventOrg.appendOrMerge(db, cand1.id, {
        input_hash: snap1.input_hash,
        title: 'Studio mug and glazing',
        content: 'River acquired mug No.3 and finished the glazing workshop.',
        claim_ids: [claims[0].id, claims[1].id],
        tags: ['ceramics'],
    }, { producer: 'structured_reviewer', reviewer: 'test' });

    const cand2 = require('../services/memoryEpisodeCandidates').create(db, [claims[2].id]);
    const snap2 = require('../services/memoryEpisodeProjection').snapshot(db, cand2.id);
    const ep2 = eventOrg.appendOrMerge(db, cand2.id, {
        input_hash: snap2.input_hash,
        title: 'Studio ceramic week',
        content: 'River added mug No.3, finished glazing, and sketched teacup patterns.',
        claim_ids: [claims[2].id],
        tags: ['ceramics'],
        append_to: ep1.memory_id,
    }, { producer: 'structured_reviewer', reviewer: 'test' });
    assert.equal(ep2.memory_id, ep1.memory_id);
    assert.equal(ep2.appended, true);

    // 7. Story Organization excluding Core Identities
    const coreId = Number(db.prepare(`INSERT INTO entity_profiles(name,category,status,aliases,memory_scope)
        VALUES(?,'person','active','[]','default')`).run(USER.name).lastInsertRowid);
    assert.equal(storyOrg.isCoreIdentityEntity({ name: USER.name }), true);
    assert.equal(storyOrg.isCoreIdentityEntity({ name: 'Pottery Studio' }), false);

    // 8. Deterministic Status Recompute & Facts Merge + Judgment Queuing
    const stRes = statusSvc.recompute(db, seedId);
    assert.equal(stRes.outcome, 'published');
    assert.ok(stRes.lines >= 1 && stRes.lines <= 3);

    const pSnap = profileProj.snapshot(db, seedId, 'facts');
    const longBaseline = 'Durable studio note. '.repeat(45); // >= 800 chars
    profileFields.publish(db, seedId, 'facts', {
        input_hash: pSnap.input_hash, expected_revision: 0,
        claim_ids: [claims[4].id], value: longBaseline,
    }, { producer: 'structured_reviewer', modelRole: 'objective_reviewer' });
    const baseline = profileProj.extractCurrentFactsBaseline(db, pSnap);
    assert.throws(() => profileProj.validateMergedFacts(
        { value: 'Too short.', claim_ids: [claims[4].id] },
        { input: pSnap, baseline },
    ), /facts_merge_excessive_shrink/);
    const gate = profileProj.shouldRunFactsMerge(pSnap, {
        baseline,
        deltaFragments: [{ claim_id: claims[4].id }],
        forceRefine: true,
    });
    assert.equal(gate.action, 'run');
    const jq = profileFields.maybeQueueJudgmentForEntity(db, seedId, { newFragmentIds: [claims[3].fragment_id] });
    assert.equal(jq.outcome, 'queued');

    // 9. State Tool in modern mode (set w/ 48h fallback + match_text update/delete + queued overview)
    const s1 = await stateTool.handler({ action: 'set', content: 'Testing ceramics kiln schedule' });
    assert.equal(s1.success, true);
    const s2 = await stateTool.handler({ action: 'update', match_text: 'ceramics kiln', content: 'Kiln cooled down safely', schedule: 'daily' });
    assert.equal(s2.success, true);
    const s3 = await stateTool.handler({ action: 'update_overview', entity: 'Pottery Studio', overview: 'Visited this week' });
    assert.equal(s3.success, true);
    assert.equal(s3.queued, true);
    const s4 = await stateTool.handler({ action: 'delete', match_text: 'Kiln cooled' });
    assert.equal(s4.success, true);

    // 10. Fragment-first Correction & Possessions UI list & Search SQL kinds pushdown
    const wRes = correction.withdrawFragment(db, claims[2].fragment_id, { reason: 'superseded_by_test' });
    assert.equal(wRes.withdrawn, true);
    assert.equal(db.prepare('SELECT status FROM memory_fragments WHERE id=?').get(claims[2].fragment_id).status, 'superseded');
    assert.equal(possessions.listForUi(db).active.length, 0);
    search.refreshCollection(db, cols[0].id);
    const colHits = search.search(db, 'Studio Ceramics', 5, { kinds: ['collection'] });
    assert.equal(colHits.length, 1);
    assert.equal(colHits[0].target_type, 'collection');

    console.log(JSON.stringify({ ok: true, schema: 128, v128_sync_verified: true }));
}

main().catch(err => {
    console.error(err.stack || err);
    process.exitCode = 1;
});
