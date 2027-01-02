import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign, createHash } from 'node:crypto';
import worker, { parseFrontmatter, validateSkill, refreshCurrent, normalizeGithubRepo, ReleaseCoordinator } from '../src/worker.mjs';

const FIRST = 'f'.repeat(40);
const SECOND = 'e'.repeat(40);
const TOKEN = 'test-client-token-abcdefghijklmnopqrstuvwxyz';
const ADMIN = 'test-admin-token-abcdefghijklmnopqrstuvwxyz';
const WEBHOOK = 'test-github-webhook-signing-key';

const kernel = `---
name: juss-os
description: Juss operating system kernel.
metadata:
  version: v3.1.1
  status: MERGE-APPROVED EXPORT; CANONICALIZATION UNKNOWN pending exact FOUNDER ACCEPT
---
# Juss OS
Current kernel must not silently promote approval into acceptance.`;
const KERNEL_BLOB = gitBlobSha(kernel);
const af = `---
name: juss-af-skills-pack
status: canonical-first-party
version: 1.0.1
description: >
  Creative production pack with an authority boundary.
triggers:
  - /afvideo
  - /makevideo
  - /MAKEVIDEO
  - /makeimage
  - /MAKEIMAGE
  - /advertise
  - /campaign
---
This pack is a subordinate module under \`juss-os\` and cannot override \`juss-os\` authority, phase, evidence, state, receipt, merge/deploy, or verification gates.`;
const truthmode = `---
name: truthmode
description: Evidence-bound truth mode.
metadata:
  version: v1
  parent: juss-os
---
# Truthmode`;
const refNames = ['os.md', 'runtime-first-class.md', 'acceptance.md', 'operator-addendum.md', 'public-technical-reply-evidence-gate.md'];
const originalAcceptance = '# Acceptance state\n- PR #1 was merged into `main` as c77c4b8815cffed8621ead988b61a1717a9c4ce9.\n**Merge approval is VERIFIED**. Founder acceptance has not happened.';

class KV {
  constructor() { this.records = new Map(); }
  async get(key, type) { const v = this.records.get(key); return v === undefined ? null : type === 'json' ? JSON.parse(v) : v; }
  async put(key, value) { this.records.set(key, value); }
  async delete(key) { this.records.delete(key); }
  async list({ prefix }) { return { keys: [...this.records.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
}

function gitBlobSha(content) {
  const bytes = Buffer.from(content, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

function makeFixture() {
  const files = new Map();
  function setFile(path, content, overrideSha = null) {
    const sha = overrideSha || gitBlobSha(content);
    files.set(path, { path, sha, type: 'blob', content });
  }
  setFile('.claude/skills/juss-os/SKILL.md', kernel, KERNEL_BLOB);
  setFile('.claude/skills/juss-af-skills-pack/SKILL.md', af);
  setFile('.claude/skills/truthmode/SKILL.md', truthmode);
  for (const name of refNames) setFile(`.claude/skills/juss-os/references/${name}`, name === 'acceptance.md' ? originalAcceptance : `# ${name}\nRequired reference for the kernel.`);
  return { files, head: FIRST, originalAcceptance };
}

function signFounderFixture(fixture, env) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  env.FOUNDER_ACCEPTANCE_PUBLIC_JWK = JSON.stringify(publicKey.export({ format: 'jwk' }));
  const refs = Object.fromEntries(refNames.filter(name => name !== 'acceptance.md').sort().map(name => [name, fixture.files.get('.claude/skills/juss-os/references/' + name).content]));
  const packageDigest = createHash('sha256').update(JSON.stringify({ skill_md: fixture.files.get('.claude/skills/juss-os/SKILL.md').content, references: refs })).digest('hex');
  const timestamp = '2026-11-17T12:00:00Z';
  const message = JSON.stringify(['juss-founder-acceptance-v1', 'jussray/ultrathink-', 'juss-os', '3.1.1', KERNEL_BLOB, packageDigest, timestamp]);
  const signature = sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const file = fixture.files.get('.claude/skills/juss-os/references/acceptance.md');
  file.content += '\nFounder-Canonicalized: ' + timestamp + ' | v3.1.1 @ ' + KERNEL_BLOB + '\nFounder-Signature: ' + signature;
  file.sha = gitBlobSha(file.content);
}
function gitFetchFor(fixture) {
  fixture.unauthenticatedApiRequests = 0;
  return async function (input, init = {}) {
    const url = new URL(String(input));
    const authorization = init.headers?.Authorization || init.headers?.authorization;
    if (!authorization) fixture.unauthenticatedApiRequests += 1;
    if (authorization && fixture.rejectToken) return Response.json({ message: 'Bad credentials' }, { status: 401 });
    const route = url.pathname.replace('/repos/jussray/ULTRATHINK-/', '');
    if (route.startsWith('commits/')) {
      const ref = route.slice('commits/'.length);
      if (ref === 'main' || ref === fixture.head || ref === FIRST || ref === SECOND) {
        return Response.json({ sha: ref === 'main' ? fixture.head : ref, commit: { tree: { sha: 'b'.repeat(40) } } });
      }
    }
    if (route.startsWith('git/trees/')) return Response.json({ tree: [...fixture.files.values()].map(({ path, sha, type }) => ({ path, sha, type })), truncated: false });
    if (route.startsWith('git/blobs/')) {
      const blob = [...fixture.files.values()].find(x => x.sha === route.slice('git/blobs/'.length));
      if (blob) return Response.json({ sha: blob.sha, encoding: 'base64', content: Buffer.from(blob.content).toString('base64'), size: Buffer.byteLength(blob.content) });
    }
    return Response.json({ message: 'Not found' }, { status: 404 });
  };
}

function makeEnv() {
  const env = { SKILL_CACHE: new KV(), GITHUB_REPO: 'jussray/ULTRATHINK-', GITHUB_REF: 'main', GITHUB_TOKEN: 'SECRET_GITHUB_AUTH',
    COUNCIL_API_TOKENS_JSON: JSON.stringify({ chatgpt: TOKEN }), ADMIN_API_TOKEN: ADMIN,
    GITHUB_WEBHOOK_SECRET: WEBHOOK, RATE_LIMITER: { async limit() { return { success: true }; } }, ALLOWED_ORIGINS: 'https://council.example.test' };
  const receipts = new Map();
  const state = { storage: {
    async get(k) { return structuredClone(receipts.get(k)); },
    async put(k, v) { receipts.set(k, structuredClone(v)); },
    kv: { put(k, v) { receipts.set(k, structuredClone(v)); } },
    transactionSync(callback) {
      const before = new Map(receipts);
      try {
        const result = callback();
        if (env.failPublicationTransaction) throw new Error('injected transaction failure');
        return result;
      } catch (error) {
        receipts.clear();
        for (const [k, v] of before) receipts.set(k, v);
        throw error;
      }
    }
  } };
  let coordinator = new ReleaseCoordinator(state, env);
  env.RELEASE_COORDINATOR = { idFromName(name) { return name; }, get() { return { fetch(request) { return coordinator.fetch(request); } }; } };
  env.restartCoordinator = () => { coordinator = new ReleaseCoordinator(state, env); };
  return env;
}
function req(path, { method = 'GET', token = TOKEN, body, headers = {} } = {}) {
  return new Request(`https://distribution.juss.dev${path}`, { method, headers: {
    ...(token ? { Authorization: `Bearer ${token}` } : {}), 'CF-Connecting-IP': '192.0.2.30',
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers
  }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function call(env, path, options) {
  const response = await worker.fetch(req(path, options), env);
  const json = response.status === 204 ? null : await response.json();
  return { response, json };
}
function pushRequest(sha, { tamper = false, event = 'push' } = {}) {
  const body = JSON.stringify({ ref: 'refs/heads/main', after: sha, repository: { full_name: 'jussray/ULTRATHINK-' } });
  const signature = createHmac('sha256', WEBHOOK).update(tamper ? 'different body' : body).digest('hex');
  return new Request('https://distribution.juss.dev/api/v1/webhooks/github', {
    method: 'POST', headers: { 'X-GitHub-Event': event, 'X-Hub-Signature-256': `sha256=${signature}`, 'CF-Connecting-IP': '192.0.2.30' }, body
  });
}

// Run sequentially because global fetch is injected per test.
test('restricted YAML frontmatter validates the existing nested kernel metadata shape', () => {
  const f = parseFrontmatter(kernel);
  assert.equal(f.metadata.version, 'v3.1.1');
  assert.equal(f.metadata.status.startsWith('MERGE-APPROVED'), true);
  assert.deepEqual(parseFrontmatter(af).triggers, ['/afvideo', '/makevideo', '/MAKEVIDEO', '/makeimage', '/MAKEIMAGE', '/advertise', '/campaign']);
  assert.throws(() => parseFrontmatter('name: invalid'), /frontmatter_missing/);
  assert.throws(() => parseFrontmatter('---\nname: foo\nname: bar\n---'), /duplicate_yaml_key/);
  assert.throws(() => parseFrontmatter('---\nname: *alias\n---'), /unsupported_yaml_syntax/);
});

test('version and founder acceptance are independent of merge approval', () => {
  const refs = Object.fromEntries(refNames.map(x => [x, x === 'acceptance.md' ? originalAcceptance : '# ref']));
  const skill = validateSkill('juss-os', kernel, refs, KERNEL_BLOB, originalAcceptance);
  assert.equal(skill.version, '3.1.1');
  assert.equal(skill.status, 'draft');
  assert.equal(skill.canonical_by, null);
  const accepted = validateSkill('juss-os', kernel, refs, KERNEL_BLOB, `${originalAcceptance}\nFounder-Canonicalized: 2026-11-17T12:00:00Z | v3.1.1 @ ${KERNEL_BLOB}`);
  assert.equal(accepted.status, 'draft');
  assert.equal(accepted.canonical_by, null);
  const unrelated = validateSkill('juss-os', kernel, refs, KERNEL_BLOB, `${originalAcceptance}\nFounder-Canonicalized: 2026-11-17T12:00:00Z | v3.1.1 @ ${'b'.repeat(40)}`);
  assert.equal(unrelated.status, 'draft');
});

test('unauthorized callers cannot fetch source; authenticated routes, version and validation work', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch; globalThis.fetch = gitFetchFor(fixture);
  try {
    let result = await call(env, '/api/v1/skills', { token: null });
    assert.equal(result.response.status, 401);
    result = await call(env, '/api/v1/skills');
    assert.equal(result.response.status, 200);
    assert.equal(result.json.skills.length, 3);
    assert.equal(result.json.kernel_status, 'draft');
    assert.equal(result.json.skills.find(x => x.name === 'juss-os').sha, FIRST);
    assert.equal(JSON.stringify(result.json).includes('SECRET_GITHUB_AUTH'), false);
    result = await call(env, '/api/v1/skills/juss-af-skills-pack/latest');
    assert.equal(result.json.status, 'canonical-first-party');
    assert.equal(result.json.body.skill_md.includes('/MAKEIMAGE'), true);
    assert.equal(result.json.kernel_status, 'draft');
    result = await call(env, `/api/v1/skills/juss-os/sha/${FIRST}`);
    assert.equal(result.json.pinned, true);
    result = await call(env, '/api/v1/skills/juss-os/version/3.1.1');
    assert.equal(result.json.sha, FIRST);
    result = await call(env, '/api/v1/acceptance');
    assert.equal(result.json.kernel.merge_approved, true);
    assert.equal(result.json.kernel.founder_accepted, false);
    result = await call(env, '/api/v1/validate', { method: 'POST', body: { skill_name: 'juss-af-skills-pack', expected_status: 'canonical-first-party', expected_triggers: ['/afvideo', '/makevideo', '/MAKEVIDEO', '/makeimage', '/MAKEIMAGE', '/advertise', '/campaign'], kernel_binding_required: true } });
    assert.equal(result.json.valid, true);
    result = await call(env, '/api/v1/validate', { method: 'POST', body: { skill_name: 'juss-af-skills-pack', expected_triggers: ['/makevideo'] } });
    assert.equal(result.json.valid, false);
    result = await call(env, '/api/v1/skills/juss-os/sha/abc1234');
    assert.equal(result.response.status, 400);
    result = await call(env, '/api/v1/skills/unknown/latest');
    assert.equal(result.response.status, 404);
    result = await call(env, '/api/v1/skills', { headers: { Origin: 'https://untrusted.example.test' } });
    assert.equal(result.response.headers.get('Access-Control-Allow-Origin'), null);
    result = await call(env, '/api/v1/skills', { headers: { Origin: 'https://council.example.test' } });
    assert.equal(result.response.headers.get('Access-Control-Allow-Origin'), 'https://council.example.test');
  } finally { globalThis.fetch = original; }
});

test('dedicated FCR inventory token is read-only and never substitutes for council or admin authority', async () => {
  const fixture = makeFixture();
  const env = makeEnv();
  const fcrToken = 'fcr-distribution-read-token-abcdefghijklmnopqrstuvwxyz';
  env.FCR_DISTRIBUTION_CLIENT_TOKEN = fcrToken;
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    // Existing council client remains supported without changing its JSON map.
    let result = await call(env, '/api/v1/skills', { token: TOKEN });
    assert.equal(result.response.status, 200);
    assert.equal(Object.keys(JSON.parse(env.COUNCIL_API_TOKENS_JSON)).join(','), 'chatgpt');

    result = await call(env, '/api/v1/skills', { token: fcrToken });
    assert.equal(result.response.status, 200);
    assert.equal(result.response.headers.get('X-Distribution-State'), 'current');
    assert.equal(result.json.repo_sha, FIRST);
    assert.deepEqual(result.json.skills.map(s => s.name).sort(), ['juss-af-skills-pack', 'juss-os', 'truthmode']);
    assert.equal(JSON.stringify(result.json).includes(fcrToken), false);
    assert.equal(JSON.stringify(result.json).includes('body'), false);

    for (const path of [
      '/api/v1/acceptance',
      '/api/v1/skills/juss-os/latest',
      `/api/v1/skills/juss-os/sha/${FIRST}`,
      '/api/v1/skills/juss-os/version/3.1.1'
    ]) {
      result = await call(env, path, { token: fcrToken });
      assert.equal(result.response.status, 401, 'FCR token must not access ' + path);
    }

    for (const path of ['/api/v1/validate', '/api/v1/invalidate']) {
      result = await call(env, path, {
        method: 'POST',
        token: fcrToken,
        body: path.endsWith('invalidate')
          ? { repo_sha: FIRST }
          : { skill_name: 'juss-os' }
      });
      assert.equal(result.response.status, 401, 'FCR token must not mutate ' + path);
    }

    result = await call(env, '/api/v1/skills', { token: 'another-invalid-client-token-abcdefghi' });
    assert.equal(result.response.status, 401);
    result = await call({ ...env, FCR_DISTRIBUTION_CLIENT_TOKEN: '' }, '/api/v1/skills', { token: fcrToken });
    assert.equal(result.response.status, 401);
    result = await call({ ...env, FCR_DISTRIBUTION_CLIENT_TOKEN: 'short' }, '/api/v1/skills', { token: 'short' });
    assert.equal(result.response.status, 401);
    result = await call({ ...env, FCR_DISTRIBUTION_CLIENT_TOKEN: 'bad token with whitespace that is long' }, '/api/v1/skills', { token: 'bad token with whitespace that is long' });
    assert.equal(result.response.status, 401);

    // Read-only FCR access is independent of an unrelated council-token-map binding.
    result = await call({ ...env, COUNCIL_API_TOKENS_JSON: undefined }, '/api/v1/skills', { token: fcrToken });
    assert.equal(result.response.status, 200);
    result = await call({ ...env, COUNCIL_API_TOKENS_JSON: undefined }, '/api/v1/acceptance', { token: fcrToken });
    assert.equal(result.response.status, 503);
  } finally {
    globalThis.fetch = original;
  }
});

test('signed founder package can canonicalize through a verified webhook while preserving historical SHA', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch; globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    let denied = await worker.fetch(pushRequest(SECOND, { tamper: true }), env);
    assert.equal(denied.status, 401);
    signFounderFixture(fixture, env);
    fixture.head = SECOND;
    const accepted = await worker.fetch(pushRequest(SECOND), env);
    assert.equal(accepted.status, 200);
    let result = await call(env, '/api/v1/acceptance');
    assert.equal(result.json.kernel.founder_accepted, true);
    assert.equal(result.json.kernel.status, 'canonical');
    result = await call(env, '/api/v1/skills/juss-os/version/3.1.1');
    assert.equal(result.json.sha, SECOND);
    result = await call(env, `/api/v1/skills/juss-os/sha/${FIRST}`);
    assert.equal(result.json.status, 'draft');
  } finally { globalThis.fetch = original; }
});

test('a bad new source cannot be published; clients see explicit stale marker', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch; globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.files.get('.claude/skills/juss-os/SKILL.md').content = kernel.replace('name: juss-os', 'name: another-os');
    fixture.files.get('.claude/skills/juss-os/SKILL.md').sha = 'c'.repeat(40);
    fixture.head = SECOND;
    const bad = await worker.fetch(pushRequest(SECOND), env);
    assert.equal(bad.status, 422);
    const result = await call(env, '/api/v1/skills');
    assert.equal(result.response.headers.get('X-Distribution-State'), 'stale');
    assert.equal(result.json.repo_sha, FIRST);
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, FIRST);
  } finally { globalThis.fetch = original; }
});

test('admin invalidation rejects wrong revision and missing security bindings fail closed', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch; globalThis.fetch = gitFetchFor(fixture);
  try {
    let result = await call(env, '/api/v1/invalidate', { method: 'POST', body: { repo_sha: FIRST } });
    assert.equal(result.response.status, 401);
    result = await call(env, '/api/v1/invalidate', { method: 'POST', token: ADMIN, body: { repo_sha: SECOND } });
    assert.equal(result.response.status, 409);
    result = await call(env, '/api/v1/invalidate', { method: 'POST', token: ADMIN, body: { repo_sha: FIRST } });
    assert.equal(result.response.status, 200);
    const badEnv = { ...env, RATE_LIMITER: null };
    result = await call(badEnv, '/api/v1/skills');
    assert.equal(result.response.status, 503);
    const limited = { ...env, RATE_LIMITER: { async limit() { return { success: false }; } } };
    result = await call(limited, '/api/v1/skills');
    assert.equal(result.response.status, 429);
    const options = await call(env, '/api/v1/skills', { method: 'OPTIONS', token: null, headers: { Origin: 'https://council.example.test' } });
    assert.equal(options.response.status, 204);
  } finally { globalThis.fetch = original; }
});

test('reading an older pinned SHA does not roll the active version pointer backward', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch; globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.head = SECOND;
    signFounderFixture(fixture, env);
    await refreshCurrent(env);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, SECOND);
    await env.SKILL_CACHE.delete(`snapshot:${FIRST}`); // Force a historical immutable refetch.
    const pinned = await call(env, `/api/v1/skills/juss-os/sha/${FIRST}`);
    assert.equal(pinned.response.status, 200);
    assert.equal(pinned.json.repo_sha, FIRST);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, SECOND);
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, SECOND);
  } finally { globalThis.fetch = original; }
});

test('explicit inheritance text binds to juss-os without accepting a mere mention', () => {
  const source = [
    '---',
    'name: futureyou-me-v10',
    'description: Founder intake and routing.',
    'version: 10.2.0',
    '---',
    '# FutureYou',
    '## Inheritance',
    'Read the agent instructions, then load the `juss-os` skill when available. The stricter rule wins.',
  ].join('\n');
  assert.equal(validateSkill('futureyou-me-v10', source, {}, KERNEL_BLOB).validation.passed, true);
  assert.throws(() => validateSkill('futureyou-me-v10', source.replace('load the `juss-os` skill', 'mention the `juss-os` skill'), {}, KERNEL_BLOB), /validation_law_binding_exists/);
  assert.throws(() => validateSkill('futureyou-me-v10', source.replace('The stricter rule wins.', 'The local rule is optional.'), {}, KERNEL_BLOB), /validation_law_binding_exists/);
  assert.throws(() => validateSkill('futureyou-me-v10', source.replace('## Inheritance', '## Notes'), {}, KERNEL_BLOB), /validation_law_binding_exists/);
});

test('repository URL bindings normalize safely and reject untrusted paths', () => {
  assert.equal(normalizeGithubRepo('jussray/ULTRATHINK-'), 'jussray/ULTRATHINK-');
  assert.equal(normalizeGithubRepo('https://github.com/jussray/ULTRATHINK-'), 'jussray/ULTRATHINK-');
  assert.equal(normalizeGithubRepo('https://github.com/jussray/ULTRATHINK-/'), 'jussray/ULTRATHINK-');
  for (const rejected of [
    'https://github.evil.test/jussray/ULTRATHINK-',
    'https://github.com@evil.test/jussray/ULTRATHINK-',
    'https://github.com/jussray/ULTRATHINK-?token=secret',
    'https://github.com/jussray/ULTRATHINK-/subpath',
    'jussray/../ULTRATHINK-', 'https://github.com/jussray/..',
    'http://github.com/jussray/ULTRATHINK-'
  ]) {
    assert.throws(() => normalizeGithubRepo(rejected), /invalid_repo_configuration/, rejected);
  }
});

test('full GitHub URL binding handles matching signed webhook without exposing URL in snapshot identity', async () => {
  const fixture = makeFixture();
  const env = { ...makeEnv(), GITHUB_REPO: 'https://github.com/jussray/ULTRATHINK-' };
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    const response = await worker.fetch(pushRequest(FIRST), env);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.repo_sha, FIRST);
    const current = await call(env, '/api/v1/skills');
    assert.equal(current.response.status, 200);
    assert.equal(current.json.repo, 'jussray/ULTRATHINK-');
    assert.equal(current.json.repo_sha, FIRST);
  } finally {
    globalThis.fetch = original;
  }
});

test('validation does not certify a stale last-known-good snapshot as current', async () => {
  const fixture = makeFixture();
  const env = makeEnv();
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.files.get('.claude/skills/juss-os/SKILL.md').content = kernel.replace('name: juss-os', 'name: another-os');
    fixture.files.get('.claude/skills/juss-os/SKILL.md').sha = 'c'.repeat(40);
    fixture.head = SECOND;
    assert.equal((await worker.fetch(pushRequest(SECOND), env)).status, 422);
    const result = await call(env, '/api/v1/validate', {
      method: 'POST', body: { skill_name: 'juss-os', expected_status: 'draft' }
    });
    assert.equal(result.response.status, 503);
    assert.equal(result.response.headers.get('X-Distribution-State'), 'stale');
    assert.equal(result.json.valid, false);
    assert.equal(result.json.stale, true);
    assert.equal(result.json.repo_sha, FIRST);
  } finally { globalThis.fetch = original; }
});

test('outdated refresh requests do not mark a validated current snapshot degraded', async () => {
  const fixture = makeFixture();
  const env = makeEnv();
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    fixture.head = SECOND;
    await refreshCurrent(env);
    assert.equal((await worker.fetch(pushRequest(FIRST), env)).status, 409);
    const admin = await call(env, '/api/v1/invalidate', {
      method: 'POST', token: ADMIN, body: { repo_sha: FIRST }
    });
    assert.equal(admin.response.status, 409);
    const current = await call(env, '/api/v1/skills');
    assert.equal(current.response.headers.get('X-Distribution-State'), 'current');
    assert.equal(current.json.repo_sha, SECOND);
    const validation = await call(env, '/api/v1/validate', {
      method: 'POST', body: { skill_name: 'juss-os', expected_status: 'draft' }
    });
    assert.equal(validation.response.status, 200);
    assert.equal(validation.json.valid, true);
  } finally { globalThis.fetch = original; }
});

test('unsigned repository text cannot authorize a canonical kernel on the serving path', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    fixture.files.get('.claude/skills/juss-os/references/acceptance.md').content += '\nFounder-Canonicalized: 2026-11-17T12:00:00Z | v3.1.1 @ ' + KERNEL_BLOB;
    await refreshCurrent(env);
    const result = await call(env, '/api/v1/acceptance');
    assert.equal(result.response.status, 200);
    assert.equal(result.json.kernel.status, 'draft');
    assert.equal(result.json.kernel.founder_accepted, false);
  } finally { globalThis.fetch = original; }
});

test('revoked repository revisions cannot be served through current, version, or pinned paths', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    env.REVOKED_REPO_SHAS_JSON = JSON.stringify([FIRST]);
    for (const path of ['/api/v1/skills', '/api/v1/acceptance', '/api/v1/skills/juss-os/latest', '/api/v1/skills/juss-os/version/3.1.1', '/api/v1/skills/juss-os/sha/' + FIRST]) {
      const result = await call(env, path);
      assert.equal(result.response.status, 410, path);
      assert.equal(result.json.error, 'revision_revoked');
      assert.equal(result.json.body, undefined);
    }
    const validated = await call(env, '/api/v1/validate', { method: 'POST', body: { skill_name: 'juss-os' } });
    assert.equal(validated.response.status, 410);
    assert.equal(validated.json.valid, undefined);
    await assert.rejects(refreshCurrent(env), /revision_revoked/);
  } finally { globalThis.fetch = original; }
});

test('malformed revocation policy fails closed instead of serving cached content', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    env.REVOKED_REPO_SHAS_JSON = '["invalid-sha"]';
    const result = await call(env, '/api/v1/skills/juss-os/latest');
    assert.equal(result.response.status, 503);
    assert.equal(result.json.error, 'invalid_revocation_configuration');
  } finally { globalThis.fetch = original; }
});

test('FCR credential cannot accidentally become a full council or admin credential', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    env.FCR_DISTRIBUTION_CLIENT_TOKEN = TOKEN;
    const result = await call(env, '/api/v1/skills/juss-os/latest');
    assert.equal(result.response.status, 503);
    assert.equal(result.json.error, 'credential_scope_collision');
    env.FCR_DISTRIBUTION_CLIENT_TOKEN = ADMIN;
    const admin = await call(env, '/api/v1/invalidate', { method: 'POST', token: ADMIN, body: { repo_sha: FIRST } });
    assert.equal(admin.response.status, 503);
    assert.equal(admin.json.error, 'credential_scope_collision');
  } finally { globalThis.fetch = original; }
});

test('a founder signature binds every non-acceptance reference and is rechecked for cached reads', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    signFounderFixture(fixture, env);
    await refreshCurrent(env);
    assert.equal((await call(env, '/api/v1/acceptance')).json.kernel.status, 'canonical');
    env.FOUNDER_ACCEPTANCE_PUBLIC_JWK = JSON.stringify(generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' }));
    assert.equal((await call(env, '/api/v1/acceptance')).json.kernel.status, 'draft');
    assert.equal((await call(env, '/api/v1/skills/juss-os/sha/' + FIRST)).json.status, 'draft');
    const changed = makeFixture(); const newEnv = makeEnv();
    signFounderFixture(changed, newEnv);
    changed.files.get('.claude/skills/juss-os/references/os.md').content += '\nChanged reference.';
    globalThis.fetch = gitFetchFor(changed);
    await refreshCurrent(newEnv);
    assert.equal((await call(newEnv, '/api/v1/acceptance')).json.kernel.status, 'draft');
  } finally { globalThis.fetch = original; }
});

test('package revocation follows identical content across revisions and denies cached historical reads', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.head = SECOND;
    await refreshCurrent(env);
    const digest = createHash('sha256').update(JSON.stringify({ skill_md: truthmode, references: {} })).digest('hex');
    env.REVOKED_PACKAGE_SHA256_JSON = JSON.stringify([digest]);
    for (const path of ['/api/v1/skills', '/api/v1/acceptance', '/api/v1/skills/truthmode/latest', '/api/v1/skills/truthmode/version/1', '/api/v1/skills/juss-os/sha/' + FIRST, '/api/v1/skills/truthmode/sha/' + SECOND]) {
      const result = await call(env, path);
      assert.equal(result.response.status, 410, path);
      assert.equal(result.json.error, 'package_revoked');
      assert.equal(result.json.body, undefined);
    }
    await assert.rejects(refreshCurrent(env), /package_revoked/);
    env.REVOKED_PACKAGE_SHA256_JSON = '["bad"]';
    const bad = await call(env, '/api/v1/skills');
    assert.equal(bad.response.status, 503);
    assert.equal(bad.json.error, 'invalid_package_revocation_configuration');
  } finally { globalThis.fetch = original; }
});

test('duplicate signed webhooks do not refresh again, including concurrent delivery and coordinator restart', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  let reads = 0;
  const fetchFixture = gitFetchFor(fixture);
  globalThis.fetch = async (...args) => { reads++; return fetchFixture(...args); };
  try {
    const responses = await Promise.all([worker.fetch(pushRequest(FIRST), env), worker.fetch(pushRequest(FIRST), env)]);
    const results = await Promise.all(responses.map(r => r.json()));
    assert.equal(results.filter(r => r.refreshed === true).length, 1);
    assert.equal(results.filter(r => r.duplicate === true).length, 1);
    const count = reads;
    env.restartCoordinator?.();
    const repeated = await worker.fetch(pushRequest(FIRST), env);
    assert.equal(repeated.status, 200);
    assert.equal((await repeated.json()).duplicate, true);
    assert.equal(reads, count);
  } finally { globalThis.fetch = original; }
});

test('a failed signed refresh can be retried, and missing coordination fails closed', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    fixture.head = SECOND;
    const first = await worker.fetch(pushRequest(FIRST), env);
    assert.equal(first.status, 409);
    fixture.head = FIRST;
    assert.equal((await worker.fetch(pushRequest(FIRST), env)).status, 200);
    assert.equal((await worker.fetch(pushRequest(FIRST), { ...env, RELEASE_COORDINATOR: undefined })).status, 503);
  } finally { globalThis.fetch = original; }
});

test('publication failure cannot advance visible current or version pointers, and webhook retry commits both together', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.head = SECOND;
    const oldPut = env.SKILL_CACHE.put.bind(env.SKILL_CACHE);
    env.SKILL_CACHE.put = async (key, value) => {
      if (key === 'snapshot:' + SECOND) throw new Error('injected snapshot storage failure');
      return oldPut(key, value);
    };
    assert.equal((await worker.fetch(pushRequest(SECOND), env)).status, 500);
    const current = await call(env, '/api/v1/skills');
    assert.equal(current.json.repo_sha, FIRST);
    assert.equal(current.response.headers.get('X-Distribution-State'), 'stale');
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, FIRST);
    env.SKILL_CACHE.put = oldPut;
    assert.equal((await worker.fetch(pushRequest(SECOND), env)).status, 200);
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, SECOND);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, SECOND);
    env.restartCoordinator();
    const replay = await worker.fetch(pushRequest(SECOND), env);
    assert.equal((await replay.json()).duplicate, true);
  } finally { globalThis.fetch = original; }
});

test('mutable KV pointers cannot override the authoritative publication after a coordinator refresh', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.head = SECOND;
    await refreshCurrent(env);
    await env.SKILL_CACHE.put('snapshot:current', FIRST);
    await env.SKILL_CACHE.put('version:juss-os:3.1.1', JSON.stringify({ repo_sha: FIRST }));
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, SECOND);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, SECOND);
    env.restartCoordinator();
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, SECOND);
  } finally { globalThis.fetch = original; }
});

test('an aborted publication transaction leaves current, version and receipt uncommitted', async () => {
  const fixture = makeFixture(); const env = makeEnv(); const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    fixture.head = SECOND;
    env.failPublicationTransaction = true;
    assert.equal((await worker.fetch(pushRequest(SECOND), env)).status, 500);
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, FIRST);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, FIRST);
    env.failPublicationTransaction = false;
    env.restartCoordinator();
    const retry = await worker.fetch(pushRequest(SECOND), env);
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).duplicate, false);
    assert.equal((await call(env, '/api/v1/skills')).json.repo_sha, SECOND);
    assert.equal((await call(env, '/api/v1/skills/juss-os/version/3.1.1')).json.repo_sha, SECOND);
  } finally { globalThis.fetch = original; }
});


test('public repository refresh falls back from a rejected token and verifies pinned GitHub blobs', async () => {
  const fixture = makeFixture();
  fixture.rejectToken = true;
  const env = makeEnv();
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await refreshCurrent(env);
    assert.ok(fixture.unauthenticatedApiRequests >= 2);
    assert.ok(fixture.unauthenticatedApiRequests > 2);
    const inventory = await call(env, '/api/v1/skills');
    assert.equal(inventory.response.status, 200);
    assert.equal(inventory.json.repo_sha, FIRST);
    assert.equal(inventory.response.headers.get('X-Distribution-State'), 'current');
  } finally {
    globalThis.fetch = original;
  }
});

test('private repository refresh still requires an authenticated GitHub token', async () => {
  const fixture = makeFixture();
  const env = makeEnv();
  env.GITHUB_REPO = 'private-owner/private-repo';
  env.GITHUB_TOKEN = '';
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await assert.rejects(refreshCurrent(env), error => {
      assert.equal(error.code, 'missing_github_token');
      return true;
    });
  } finally {
    globalThis.fetch = original;
  }
});


test('GitHub upstream failures expose only safe status diagnostics and retain no response body', async () => {
  const fixture = makeFixture();
  const env = makeEnv();
  const original = globalThis.fetch;
  try {
    globalThis.fetch = gitFetchFor(fixture);
    await refreshCurrent(env);
    const cases = [
      { status: 401, headers: {}, code: 'github_auth_failed' },
      { status: 403, headers: { 'x-ratelimit-remaining': '0', 'retry-after': '60' }, code: 'github_rate_limited' },
      { status: 403, headers: {}, code: 'github_forbidden' },
      { status: 429, headers: { 'retry-after': '60' }, code: 'github_rate_limited' },
      { status: 503, headers: {}, code: 'github_upstream_error' }
    ];
    for (const item of cases) {
      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'private upstream response must not be retained' }), {
        status: item.status,
        headers: item.headers
      });
      await assert.rejects(refreshCurrent(env), error => {
        assert.equal(error.code, item.code);
        assert.equal(error.details.upstream_status, item.status);
        assert.equal(JSON.stringify(error.details).includes('private upstream response'), false);
        assert.equal(JSON.stringify(error.details).includes('SECRET_GITHUB_AUTH'), false);
        return true;
      });
      const stale = await call(env, '/api/v1/skills');
      assert.equal(stale.response.status, 200);
      assert.equal(stale.response.headers.get('X-Distribution-State'), 'stale');
      assert.equal(stale.json.repo_sha, FIRST);
    }
    globalThis.fetch = async () => { throw new Error('private network exception text'); };
    await assert.rejects(refreshCurrent(env), error => {
      assert.equal(error.code, 'github_network_error');
      assert.deepEqual(error.details, { upstream_status: null });
      return true;
    });
    const stale = await call(env, '/api/v1/skills');
    assert.equal(stale.response.headers.get('X-Distribution-State'), 'stale');
    assert.equal(stale.json.repo_sha, FIRST);
  } finally {
    globalThis.fetch = original;
  }
});


test('a rejected token for a private repository never retries without credentials', async () => {
  const fixture = makeFixture();
  fixture.rejectToken = true;
  const env = makeEnv();
  env.GITHUB_REPO = 'private-owner/private-repo';
  const original = globalThis.fetch;
  globalThis.fetch = gitFetchFor(fixture);
  try {
    await assert.rejects(refreshCurrent(env), error => {
      assert.equal(error.code, 'github_auth_failed');
      assert.equal(error.details.upstream_status, 401);
      return true;
    });
    assert.equal(fixture.unauthenticatedApiRequests, 0);
  } finally {
    globalThis.fetch = original;
  }
});
