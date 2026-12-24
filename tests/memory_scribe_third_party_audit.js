'use strict';

require('./test_env');
const assert = require('node:assert/strict');
const { auditEntries, extractWithAudit } = require('../services/memoryScribe');

async function main() {
    const messages = [
        { id: 1, chat_id: 1, sender: 'user', content: '我今天买了两本技术书准备周末读', timestamp: '2026-12-24 08:00:00' },
        { id: 2, chat_id: 1, sender: 'assistant', content: '你同事可能只是最近太忙没来得及回消息', timestamp: '2026-12-24 08:01:00' },
    ];
    const validEntry = {
        body: '用户今天买了两本技术书准备周末读',
        domain: 'user_statement',
        subject: 'user',
        evidence: [{ message_id: 1, quote: '我今天买了两本技术书准备周末读' }],
    };
    const badEntry = {
        body: '用户同事最近可能很忙所以没回消息',
        domain: 'third_party',
        subject: 'third_party',
        evidence: [{ message_id: 2, quote: '你同事可能只是最近太忙没来得及回消息' }],
    };

    const audit = auditEntries([validEntry, badEntry], messages);
    assert.deepEqual(audit.hard, [{ index: 1, reason: 'scribe_third_party_assistant_speculation_forbidden' }]);

    const feedbacks = [];
    const res = await extractWithAudit(messages, async (_msgs, { feedback }) => {
        feedbacks.push(feedback);
        return [validEntry, badEntry];
    });
    assert.equal(res.attempts, 2);
    assert.equal(res.rejected, 1);
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].body, validEntry.body);
    assert.match(feedbacks[1], /scribe_third_party_assistant_speculation_forbidden/);
    assert.match(feedbacks[1], /companion_opinion/);

    console.log('PASS: memory_scribe_third_party_audit');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
