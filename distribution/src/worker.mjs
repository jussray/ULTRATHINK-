// Juss Distribution Service v1.0. No GitHub credential or skill body is ever embedded in client code.
// Publication moves only validated, source-pinned snapshots; canonicalization requires a trusted founder signature.
const DEFAULT_REPO = 'jussray/ULTRATHINK-';
const API = '/api/v1';
const VERSION = '1.0.0';
const FULL_SHA = /^[0-9a-f]{40}$/;
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AF_TRIGGERS = ['/afvideo', '/makevideo', '/MAKEVIDEO', '/makeimage', '/MAKEIMAGE', '/advertise', '/campaign'];
const MAX_FILES = 120;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_BODY_BYTES = 64 * 1024;

export class ServiceError extends Error {
  constructor(code, status = 500, details = null) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function safeGithubDiagnostics(error) {
  const details = error?.details;
  if (!details || typeof details !== 'object') return null;
  const safe = {};
  if (details.upstream_status === null || Number.isInteger(details.upstream_status)) safe.upstream_status = details.upstream_status;
  if (typeof details.rate_limit_remaining === 'string') safe.rate_limit_remaining = details.rate_limit_remaining;
  if (typeof details.retry_after === 'string') safe.retry_after = details.retry_after;
  if (typeof details.request_id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(details.request_id)) safe.request_id = details.request_id;
  return Object.keys(safe).length ? safe : null;
}

function json(data, status = 200, options = {}) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...(options.headers || {}) };
  return new Response(JSON.stringify(data), { status, headers });
}

function scalar(value) {
  const x = (value ?? '').trim();
  if (/^(?:[!&*]|\[|\{)/.test(x)) throw new ServiceError('unsupported_yaml_syntax', 422);
  if ((x.startsWith('"') && x.endsWith('"')) || (x.startsWith("'") && x.endsWith("'"))) return x.slice(1, -1);
  return x;
}

// Deliberately restricted, fail-closed YAML frontmatter subset that matches this repository:
// UTF-8 scalar mappings, two-space metadata mappings, trigger arrays, and folded descriptions.
// No YAML tags, aliases, anchors or executable constructors. Unsupported YAML is quarantined.
export function parseFrontmatter(source) {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  if (lines[0] !== '---') throw new ServiceError('frontmatter_missing', 422);
  const end = lines.indexOf('---', 1);
  if (end < 2) throw new ServiceError('frontmatter_not_terminated', 422);
  const output = {};
  let current = null;
  for (const line of lines.slice(1, end)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (line.includes('\t')) throw new ServiceError('unsupported_yaml_syntax', 422);
    const top = /^([a-zA-Z][a-zA-Z0-9-]*):(?:\s+(.*))?$/.exec(line);
    if (top) {
      current = top[1];
      if (Object.hasOwn(output, current)) throw new ServiceError('duplicate_yaml_key', 422);
      const value = top[2] || '';
      if (value === '>') output[current] = '';
      else if (value === '|') output[current] = '';
      else if (!value && (current === 'metadata' || current === 'triggers')) output[current] = current === 'triggers' ? [] : {};
      else output[current] = scalar(value);
      continue;
    }
    const field = /^  ([a-zA-Z][a-zA-Z0-9-]*):(?:\s+(.*))?$/.exec(line);
    if (current === 'metadata' && field) {
      if (Object.hasOwn(output.metadata, field[1])) throw new ServiceError('duplicate_yaml_key', 422);
      output.metadata[field[1]] = scalar(field[2]);
      continue;
    }
    const item = /^  - (.+)$/.exec(line);
    if (current === 'triggers' && item) {
      output.triggers.push(scalar(item[1]));
      continue;
    }
    if (current === 'description' && /^\s{2,}\S/.test(line) && typeof output.description === 'string') {
      output.description += `${output.description ? ' ' : ''}${line.trim()}`;
      continue;
    }
    throw new ServiceError('unsupported_yaml_syntax', 422);
  }
  return output;
}

function normalizedVersion(front) {
  const v = String(front.version || front.metadata?.version || '').trim();
  if (!/^v?\d+(?:\.\d+){0,3}$/.test(v)) throw new ServiceError('invalid_skill_version', 422);
  return v.replace(/^v/, '');
}

function normalizedStatus(front) {
  const raw = String(front.status || front.metadata?.status || 'draft').toLowerCase();
  if (raw === 'canonical' || raw === 'canonical-first-party') return raw;
  if (raw.includes('draft') || raw.includes('merge-approved') || raw === '') return 'draft';
  throw new ServiceError('invalid_skill_status', 422);
}

function pathEntries(tree) {
  if (!Array.isArray(tree?.tree) || tree.truncated) throw new ServiceError('incomplete_repository_tree', 502);
  if (tree.tree.length > 3000) throw new ServiceError('repository_tree_too_large', 502);
  const candidates = tree.tree.filter(item => item.type === 'blob' && /^\.claude\/skills\/[a-z0-9-]+\/(SKILL\.md|references\/[a-zA-Z0-9._-]+\.md)$/.test(item.path));
  if (candidates.length > MAX_FILES) throw new ServiceError('too_many_skill_files', 502);
  return candidates;
}

function asUtf8Base64(value) {
  const binary = atob(value.replaceAll('\n', ''));
  if (binary.length > MAX_FILE_BYTES) throw new ServiceError('skill_file_too_large', 422);
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

export function normalizeGithubRepo(value = DEFAULT_REPO) {
  // Only GitHub owner/repo or the exact HTTPS repository URL is accepted.
  // Do not allow arbitrary hosts, credentials, query strings, or API path injection.
  const match = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)\/?$/i.exec(String(value || DEFAULT_REPO));
  if (!match || match[2] === '.' || match[2] === '..') throw new ServiceError('invalid_repo_configuration');
  return `${match[1]}/${match[2]}`;
}

async function github(env, resource) {
  const repo = normalizeGithubRepo(env.GITHUB_REPO);
  const publicDefaultRepo = repo === DEFAULT_REPO;
  if (!env.GITHUB_TOKEN && !publicDefaultRepo) throw new ServiceError('missing_github_token', 503);
  const url = `https://api.github.com/repos/${repo}/${resource}`;
  const publicHeaders = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'juss-distribution-worker'
  };
  const headers = env.GITHUB_TOKEN
    ? { ...publicHeaders, Authorization: `Bearer ${env.GITHUB_TOKEN}` }
    : publicHeaders;
  let response;
  try {
    response = await fetch(url, { headers });
    // The default source repository is public. If its stored token is rejected,
    // retry only that allowlisted repository without credentials.
    if (response.status === 401 && publicDefaultRepo && env.GITHUB_TOKEN) {
      console.warn('distribution GitHub token rejected; retrying public repository read', repo);
      response = await fetch(url, { headers: publicHeaders });
    }
  } catch {
    throw new ServiceError('github_network_error', 502, { upstream_status: null });
  }
  if (!response.ok) {
    const status = response.status;
    const remaining = response.headers.get('x-ratelimit-remaining');
    const retryAfter = response.headers.get('retry-after');
    const code = status === 401 ? 'github_auth_failed'
      : status === 403 ? (remaining === '0' || retryAfter ? 'github_rate_limited' : 'github_forbidden')
      : status === 429 ? 'github_rate_limited'
      : status === 404 ? 'source_revision_not_found'
      : status >= 500 ? 'github_upstream_error'
      : 'github_unavailable';
    throw new ServiceError(code, status === 404 ? 404 : 502, {
      upstream_status: status,
      rate_limit_remaining: remaining,
      retry_after: retryAfter,
      request_id: response.headers.get('x-github-request-id')
    });
  }
  return response.json();
}
async function gitBlobSha(bytes) {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const payload = new Uint8Array(header.byteLength + bytes.byteLength);
  payload.set(header);
  payload.set(bytes, header.byteLength);
  const digest = await crypto.subtle.digest('SHA-1', payload);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function readTreeFile(env, file, repoSha) {
  if (!FULL_SHA.test(file.sha || '') || !FULL_SHA.test(repoSha || '')) throw new ServiceError('invalid_source_blob_sha', 502);
  const repo = normalizeGithubRepo(env.GITHUB_REPO);
  if (repo === DEFAULT_REPO) {
    const path = file.path.split('/').map(encodeURIComponent).join('/');
    let response;
    try {
      response = await fetch(`https://raw.githubusercontent.com/${repo}/${repoSha}/${path}`, {
        headers: { Accept: 'text/plain', 'User-Agent': 'juss-distribution-worker' }
      });
    } catch {
      throw new ServiceError('github_raw_network_error', 502, { upstream_status: null });
    }
    if (!response.ok) throw new ServiceError(response.status === 404 ? 'source_revision_not_found' : 'github_raw_upstream_error', response.status === 404 ? 404 : 502, { upstream_status: response.status });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_FILE_BYTES || await gitBlobSha(bytes) !== file.sha) throw new ServiceError('invalid_source_blob', 502);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ServiceError('invalid_source_blob', 502);
    }
  }
  const object = await github(env, `git/blobs/${file.sha}`);
  if (object.encoding !== 'base64' || typeof object.content !== 'string' || object.size > MAX_FILE_BYTES) throw new ServiceError('invalid_source_blob', 502);
  return asUtf8Base64(object.content);
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
}

function founderRecord(acceptanceText, version, blobSha) {
  const lines = acceptanceText.split(/\r?\n/);
  const prefix = /^Founder-Canonicalized:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\s*\|\s*v?(\d+(?:\.\d+){0,3})\s*@\s*([0-9a-f]{40})$/;
  for (const line of lines) {
    const match = prefix.exec(line.trim());
    if (match && match[2] === version && match[3] === blobSha && !Number.isNaN(Date.parse(match[1]))) return match[1];
  }
  return null;
}

function assertRevisionAllowed(env, repoSha) {
  let revoked;
  try { revoked = JSON.parse(env.REVOKED_REPO_SHAS_JSON ?? '[]'); }
  catch { throw new ServiceError('invalid_revocation_configuration', 503); }
  if (!Array.isArray(revoked) || revoked.length > 10000 || !revoked.every(s => typeof s === 'string' && FULL_SHA.test(s))) {
    throw new ServiceError('invalid_revocation_configuration', 503);
  }
  if (!FULL_SHA.test(repoSha || '')) throw new ServiceError('invalid_cached_revision', 503);
  if (revoked.includes(repoSha)) throw new ServiceError('revision_revoked', 410);
}

async function assertPackagePolicy(env, snapshot) {
  let revoked;
  try { revoked = JSON.parse(env.REVOKED_PACKAGE_SHA256_JSON ?? '[]'); }
  catch { throw new ServiceError('invalid_package_revocation_configuration', 503); }
  if (!Array.isArray(revoked) || revoked.length > 10000 || !revoked.every(value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))) {
    throw new ServiceError('invalid_package_revocation_configuration', 503);
  }
  if (!revoked.length) return;
  const blocked = new Set(revoked);
  for (const skill of Object.values(snapshot.skills)) {
    const refs = Object.fromEntries(Object.keys(skill.body.references).filter(name => name !== 'acceptance.md').sort().map(name => [name, skill.body.references[name]]));
    const digest = await sha256(JSON.stringify({ skill_md: skill.body.skill_md, references: refs }));
    if (blocked.has(digest)) throw new ServiceError('package_revoked', 410);
  }
}

async function verifyFounderAuthority(env, skill, repo) {
  // The public verification key is controlled outside the source repository.
  // Missing, malformed or mismatched authority can never promote a kernel.
  const acceptance = skill.body?.references?.['acceptance.md'] || '';
  const timestamp = founderRecord(acceptance, skill.version, skill.source_sha);
  if (!timestamp || !env.FOUNDER_ACCEPTANCE_PUBLIC_JWK) return null;
  const signatures = [...acceptance.matchAll(/^Founder-Signature:[ \t]*([A-Za-z0-9_-]{86})[ \t]*\r?$/gm)];
  if (signatures.length !== 1) return null;
  try {
    const jwk = JSON.parse(env.FOUNDER_ACCEPTANCE_PUBLIC_JWK);
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string' || Object.hasOwn(jwk, 'd')) return null;
    const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const refs = Object.fromEntries(Object.keys(skill.body.references).filter(name => name !== 'acceptance.md').sort().map(name => [name, skill.body.references[name]]));
    const digest = await sha256(JSON.stringify({ skill_md: skill.body.skill_md, references: refs }));
    const message = JSON.stringify(['juss-founder-acceptance-v1', repo.toLowerCase(), 'juss-os', skill.version, skill.source_sha, digest, timestamp]);
    const encoded = signatures[0][1].replaceAll('-', '+').replaceAll('_', '/');
    const signature = Uint8Array.from(atob(encoded + '=='), x => x.charCodeAt(0));
    if (signature.byteLength !== 64) return null;
    const verified = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, new TextEncoder().encode(message));
    return verified ? { timestamp, digest } : null;
  } catch { return null; }
}

async function applyFounderSkill(env, skill, repo) {
  if (skill.name !== 'juss-os') return;
  const authority = await verifyFounderAuthority(env, skill, repo);
  skill.status = authority ? 'canonical' : 'draft';
  skill.canonical_by = authority?.timestamp || null;
  skill.founder_signature_verified = !!authority;
  skill.signed_package_sha256 = authority?.digest || null;
  skill.validation.checks = skill.validation.checks.filter(c => c.name !== 'founder_signature_verified' && c.name !== 'canonicalization_exact_founder_record');
  skill.validation.checks.push({ name: 'founder_signature_verified', result: authority ? 'pass' : 'not-accepted' });
}

async function applySnapshotAuthority(env, snapshot) {
  assertRevisionAllowed(env, snapshot.repo_sha);
  await assertPackagePolicy(env, snapshot);
  const kernel = snapshot.skills['juss-os'];
  await applyFounderSkill(env, kernel, snapshot.repo);
  const text = kernel.body.references['acceptance.md'];
  snapshot.acceptance = acceptanceState(kernel, text, snapshot.repo_sha);
  snapshot.acceptance.kernel.evidence.acceptance_md_content_hash = 'sha256:' + await sha256(text);
  snapshot.acceptance.kernel.evidence.founder_signature_verified = kernel.founder_signature_verified;
  snapshot.acceptance.kernel.evidence.signed_package_sha256 = kernel.signed_package_sha256;
  return snapshot;
}

export function validateSkill(name, source, references, sourceSha, acceptance = '') {
  if (!SKILL_NAME.test(name) || !FULL_SHA.test(sourceSha)) throw new ServiceError('invalid_skill_identity', 422);
  const front = parseFrontmatter(source);
  const checks = [];
  function test(check, passes) {
    checks.push({ name: check, result: passes ? 'pass' : 'fail' });
    if (!passes) throw new ServiceError(`validation_${check}`, 422);
  }
  test('frontmatter_valid', !!front.name && !!front.description && !!(front.version || front.metadata?.version));
  test('skill_identity_match', front.name === name);
  const version = normalizedVersion(front);
  let status = normalizedStatus(front);
  const canonicalBy = null; // Syntax validation alone is never founder authority.
  if (name === 'juss-os') {
    for (const file of ['os.md', 'runtime-first-class.md', 'acceptance.md', 'operator-addendum.md', 'public-technical-reply-evidence-gate.md']) {
      test(`required_${file}`, typeof references[file] === 'string' && references[file].length > 0);
    }
    status = 'draft';
  } else {
    // Inheritance may be expressed in the skill's explicit contract rather than frontmatter.
    // Require both an affirmative kernel load and a strict precedence rule; a name mention is not binding.
    const inheritanceSection = source.split(/^## Inheritance\s*$/m)[1]?.split(/^## /m)[0] || '';
    const explicitLoad = /\bload the [`']juss-os[`'] skill\b/i.test(inheritanceSection) &&
      /\bstricter rule wins\b/i.test(inheritanceSection);
    const bound = (front.metadata?.parent === 'juss-os') ||
      /under [`']?juss-os[`']?/i.test(source) ||
      /subordinate.+juss-os/i.test(source) ||
      explicitLoad;
    test('law_binding_exists', bound);
  }
  if (name === 'juss-af-skills-pack') {
    const triggers = front.triggers;
    test('triggers_exact_set', Array.isArray(triggers) && triggers.length === AF_TRIGGERS.length && new Set(triggers).size === AF_TRIGGERS.length && triggers.every(t => AF_TRIGGERS.includes(t)));
    test('no_generic_ultrathink', !triggers.some(t => t.toLowerCase() === '/ultrathink'));
    test('kernel_boundary_contract', source.includes('cannot override `juss-os` authority, phase, evidence, state, receipt, merge/deploy, or verification gates.'));
  }
  checks.push({ name: 'canonicalization_exact_founder_record', result: 'not-accepted' });
  return { name, version, status, sha: sourceSha, canonical_by: canonicalBy, triggers: front.triggers || [], body: { skill_md: source, references }, validation: { passed: true, checks } };
}

function acceptanceState(kernel, acceptanceText, repoSha) {
  const evidence = /as\s+([0-9a-f]{40})/.exec(acceptanceText);
  const mergeApproved = !!(evidence && /Merge approval is VERIFIED|Merge approval is \*\*VERIFIED\*\*/i.test(acceptanceText));
  return {
    kernel: {
      name: kernel.name, version: kernel.version, sha: kernel.sha, repo_sha: repoSha,
      status: kernel.status,
      merge_approved: mergeApproved, merge_approved_at: null,
      founder_accepted: !!kernel.canonical_by, founder_accepted_at: kernel.canonical_by,
      canonical_by: kernel.canonical_by,
      evidence: { merge_commit: mergeApproved ? evidence[1] : null, acceptance_md_content_hash: null }
    }
  };
}

export async function assembleSnapshot(env, ref = null) {
  const requestedRef = ref || env.GITHUB_REF || 'main';
  if (ref && !FULL_SHA.test(ref)) throw new ServiceError('invalid_revision', 400);
  const commit = await github(env, `commits/${requestedRef}`);
  const repoSha = commit.sha;
  const treeSha = commit.commit?.tree?.sha;
  if (!FULL_SHA.test(repoSha || '') || !FULL_SHA.test(treeSha || '') || (ref && repoSha !== ref)) throw new ServiceError('invalid_github_commit', 502);
  assertRevisionAllowed(env, repoSha);
  const files = pathEntries(await github(env, `git/trees/${treeSha}?recursive=1`));
  const groups = new Map();
  for (const f of files) {
    const match = /^\.claude\/skills\/([a-z0-9-]+)\/(.+)$/.exec(f.path);
    if (!match) continue;
    if (!groups.has(match[1])) groups.set(match[1], { skill: null, references: [] });
    if (match[2] === 'SKILL.md') groups.get(match[1]).skill = f;
    else groups.get(match[1]).references.push(f);
  }
  if (!groups.has('juss-os') || !groups.get('juss-os').skill) throw new ServiceError('kernel_missing', 422);
  const allFiles = [...groups.values()].flatMap(g => g.skill ? [g.skill, ...g.references] : []);
  const contents = new Map();
  // Concurrent but bounded GitHub reads; any source file failure prevents publication.
  for (let start = 0; start < allFiles.length; start += 8) {
    const chunk = allFiles.slice(start, start + 8);
    const fetched = await Promise.all(chunk.map(f => readTreeFile(env, f, repoSha)));
    chunk.forEach((f, i) => contents.set(f.path, fetched[i]));
  }
  const kernelGroup = groups.get('juss-os');
  const acceptanceFile = kernelGroup.references.find(f => f.path.endsWith('/acceptance.md'));
  const acceptanceText = acceptanceFile ? contents.get(acceptanceFile.path) : '';
  const skills = {};
  const quarantined = [];
  for (const [name, group] of groups) {
    if (!group.skill) continue;
    const refs = Object.fromEntries(group.references.map(f => [f.path.split('/').at(-1), contents.get(f.path)]));
    try {
      const skill = validateSkill(name, contents.get(group.skill.path), refs, group.skill.sha, acceptanceText);
      skill.source_sha = skill.sha;
      skill.sha = repoSha; // Commit SHA pins SKILL.md plus every required reference atomically.
      skill.repo_sha = repoSha;
      const identityRefs = Object.fromEntries(Object.entries(skill.body.references).filter(([key]) => key !== 'acceptance.md'));
      skill.package_sha256 = await sha256(JSON.stringify({ skill_md: skill.body.skill_md, references: identityRefs }));
      skill.fetched_at = new Date().toISOString();
      skills[name] = skill;
    } catch (e) {
      if (name === 'juss-os') throw e;
      quarantined.push({ skill: name, code: e.code || 'validation_failed' });
    }
  }
  for (const issue of quarantined) console.error('distribution quarantine', issue.skill, issue.code);
  return applySnapshotAuthority(env, { repo: normalizeGithubRepo(env.GITHUB_REPO), repo_sha: repoSha, service_version: VERSION, skills, quarantined });
}


async function storeSnapshot(env, snapshot) {
  if (!env.SKILL_CACHE) throw new ServiceError('missing_kv_binding', 503);
  const { repo_sha: repoSha, skills } = snapshot;
  assertRevisionAllowed(env, repoSha);
  await env.SKILL_CACHE.put(`snapshot:${repoSha}`, JSON.stringify(snapshot));
  for (const skill of Object.values(skills)) {
    await env.SKILL_CACHE.put(`skill:${skill.name}:${repoSha}`, JSON.stringify(skill));
  }
}

// The immutable snapshot cache may lag across locations. Never substitute a
// different revision: recover the exact GitHub revision or return an error.
async function loadSnapshot(env, repoSha) {
  assertRevisionAllowed(env, repoSha);
  if (!env.SKILL_CACHE) throw new ServiceError('missing_kv_binding', 503);
  let snapshot = await env.SKILL_CACHE.get(`snapshot:${repoSha}`, 'json');
  if (!snapshot) {
    snapshot = await assembleSnapshot(env, repoSha);
    await storeSnapshot(env, snapshot);
  }
  if (snapshot.repo_sha !== repoSha) throw new ServiceError('invalid_cached_revision', 503);
  return applySnapshotAuthority(env, snapshot);
}

const RELEASE_STATE = 'release:state';
const VERSION_PREFIX = 'version:';

// Import legacy version mappings once, before any authoritative publication.
// Existing mutable KV pointers are not consulted after this migration.
async function legacyVersions(env) {
  if (!env.SKILL_CACHE?.list) throw new ServiceError('legacy_version_listing_unavailable', 503);
  const entries = new Map();
  let cursor;
  do {
    const page = await env.SKILL_CACHE.list({ prefix: VERSION_PREFIX, ...(cursor ? { cursor } : {}) });
    for (const { name } of page.keys) {
      if (!/^version:[a-z0-9-]+:\d+(?:\.\d+){0,3}$/.test(name)) throw new ServiceError('invalid_legacy_version_key', 503);
      const value = await env.SKILL_CACHE.get(name, 'json');
      if (!value || !FULL_SHA.test(value.repo_sha || '') || !/^[0-9a-f]{64}$/.test(value.package_sha256 || '')) {
        throw new ServiceError('invalid_legacy_version_mapping', 503);
      }
      entries.set(name, value);
      if (entries.size > 10000) throw new ServiceError('legacy_version_limit', 503);
    }
    if (page.list_complete) break;
    if (!page.cursor || page.cursor === cursor) throw new ServiceError('legacy_version_listing_incomplete', 503);
    cursor = page.cursor;
  } while (true);
  return entries;
}

// Only the Worker service binding can reach this coordinator. The authoritative
// current pointer, version index, degraded state and webhook receipt are stored
// transactionally in one repository/branch-scoped SQLite-backed object.
export class ReleaseCoordinator {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.tail = Promise.resolve();
  }

  fetch(request) {
    const job = this.tail.then(() => this.handle(request));
    this.tail = job.then(() => {}, () => {});
    return job;
  }

  async publish(requestedSha, fingerprint) {
    const storage = this.state.storage;
    const state = await storage.get(RELEASE_STATE);
    const receiptKey = fingerprint ? 'webhook:' + fingerprint : null;
    if (requestedSha) assertRevisionAllowed(this.env, requestedSha);
    if (receiptKey) {
      const prior = await storage.get(receiptKey);
      if (prior) {
        if (prior.repo_sha !== requestedSha) throw new ServiceError('webhook_receipt_mismatch', 503);
        return { duplicate: true, ...prior };
      }
    }
    try {
      const snapshot = await assembleSnapshot(this.env);
      if (requestedSha && snapshot.repo_sha !== requestedSha) throw new ServiceError('repository_head_mismatch', 409);
      const imported = state ? new Map() : await legacyVersions(this.env);
      const updates = new Map(imported);
      for (const skill of Object.values(snapshot.skills)) {
        const key = `version:${skill.name}:${skill.version}`;
        const previous = state ? await storage.get(key) : imported.get(key);
        if (previous && previous.package_sha256 !== skill.package_sha256) {
          throw new ServiceError('version_requires_bump', 409, { skill: skill.name });
        }
        updates.set(key, { repo_sha: snapshot.repo_sha, package_sha256: skill.package_sha256 });
      }
      // Cache immutable data before committing any visible release metadata.
      await storeSnapshot(this.env, snapshot);
      const head = await github(this.env, `commits/${this.env.GITHUB_REF || 'main'}`);
      if (head.sha !== snapshot.repo_sha) throw new ServiceError('repository_head_mismatch', 409);
      const receipt = { repo_sha: snapshot.repo_sha, published_skills: Object.keys(snapshot.skills).length };
      // No external I/O in the transaction. A crash cannot commit the current
      // pointer without the matching versions and successful delivery receipt.
      storage.transactionSync(() => {
        for (const [key, value] of updates) storage.kv.put(key, value);
        storage.kv.put(RELEASE_STATE, { repo_sha: snapshot.repo_sha, degraded: false });
        if (receiptKey) storage.kv.put(receiptKey, receipt);
      });
      return receiptKey ? { duplicate: false, ...receipt } : { snapshot };
    } catch (error) {
      if (state && error.code !== 'repository_head_mismatch') {
        await storage.put(RELEASE_STATE, { ...state, degraded: true });
      }
      throw error;
    }
  }

  async handle(request) {
    try {
      const path = new URL(request.url).pathname;
      if (request.method !== 'POST') throw new ServiceError('not_found', 404);
      const body = await request.json();
      if (path === '/current') {
        const state = await this.state.storage.get(RELEASE_STATE);
        if (!state) return json({ snapshot: (await this.publish(null, null)).snapshot, stale: false });
        return json({ snapshot: await loadSnapshot(this.env, state.repo_sha), stale: state.degraded });
      }
      if (path === '/version') {
        if (!SKILL_NAME.test(body.name || '') || !/^\d+(?:\.\d+){0,3}$/.test(body.version || '')) throw new ServiceError('invalid_version', 400);
        if (!await this.state.storage.get(RELEASE_STATE)) await this.publish(null, null);
        const lookup = await this.state.storage.get(`version:${body.name}:${body.version}`);
        if (!lookup) throw new ServiceError('skill_version_not_found', 404);
        const snapshot = await loadSnapshot(this.env, lookup.repo_sha);
        const skill = snapshot.skills[body.name];
        if (!skill || skill.version !== body.version || skill.package_sha256 !== lookup.package_sha256) throw new ServiceError('invalid_version_mapping', 503);
        return json({ snapshot });
      }
      if (path !== '/refresh') throw new ServiceError('not_found', 404);
      const requestedSha = body.requestedSha ?? null;
      const fingerprint = body.fingerprint ?? null;
      if (requestedSha !== null && (typeof requestedSha !== 'string' || !FULL_SHA.test(requestedSha))) throw new ServiceError('invalid_revision', 400);
      if (fingerprint !== null && (!requestedSha || typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint))) throw new ServiceError('invalid_webhook_fingerprint', 400);
      return json(await this.publish(requestedSha, fingerprint));
    } catch (error) {
      const details = safeGithubDiagnostics(error);
      return json({
        error: error instanceof ServiceError ? error.code : 'internal_error',
        ...(details ? { details } : {})
      }, error instanceof ServiceError ? error.status : 500);
    }
  }
}

async function coordinatorRequest(env, path, body) {
  if (!env.RELEASE_COORDINATOR) throw new ServiceError('missing_release_coordinator', 503);
  const identity = normalizeGithubRepo(env.GITHUB_REPO).toLowerCase() + ':' + (env.GITHUB_REF || 'main');
  const stub = env.RELEASE_COORDINATOR.get(env.RELEASE_COORDINATOR.idFromName(identity));
  const response = await stub.fetch(new Request('https://release-coordinator.internal' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }));
  const result = await response.json();
  if (!response.ok) throw new ServiceError(result.error || 'release_coordinator_failure', response.status, safeGithubDiagnostics({ details: result.details }));
  return result;
}

async function coordinateRefresh(env, requestedSha = null, fingerprint = null) {
  return coordinatorRequest(env, '/refresh', { requestedSha, fingerprint });
}

export async function refreshCurrent(env, requestedSha = null) {
  return (await coordinateRefresh(env, requestedSha)).snapshot;
}

async function currentSnapshot(env) {
  const { snapshot, stale } = await coordinatorRequest(env, '/current', {});
  return { snapshot: await applySnapshotAuthority(env, snapshot), stale };
}

function skillList(snapshot) {
  return {
    skills: Object.values(snapshot.skills).map(s => ({
      name: s.name, status: s.status, version: s.version, sha: s.sha, source_sha: s.source_sha,
      repo_sha: snapshot.repo_sha, canonical_by: s.canonical_by, last_validated: s.fetched_at,
      endpoint: `${API}/skills/${s.name}/latest`
    })).sort((a, b) => a.name.localeCompare(b.name)),
    repo: snapshot.repo, repo_sha: snapshot.repo_sha, kernel_status: snapshot.acceptance.kernel.status, service_version: VERSION
  };
}

function compareFixedTime(a, b) {
  const left = new Uint8Array(a); const right = new Uint8Array(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

async function tokenMatch(request, expected) {
  if (!expected) return false;
  const match = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') || '');
  if (!match) return false;
  const [given, correct] = await Promise.all([crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1])), crypto.subtle.digest('SHA-256', new TextEncoder().encode(expected))]);
  return compareFixedTime(given, correct);
}

function assertCredentialScopes(env) {
  let council;
  try { council = JSON.parse(env.COUNCIL_API_TOKENS_JSON || '{}'); }
  catch { council = {}; } // authenticate handles malformed council configuration.
  const tokens = [env.ADMIN_API_TOKEN, env.FCR_DISTRIBUTION_CLIENT_TOKEN,
    ...Object.values(council && typeof council === 'object' && !Array.isArray(council) ? council : {})]
    .filter(value => typeof value === 'string' && value.length > 0);
  if (new Set(tokens).size !== tokens.length) throw new ServiceError('credential_scope_collision', 503);
}

async function authenticate(request, env, admin = false) {
  if (admin) return await tokenMatch(request, env.ADMIN_API_TOKEN);
  let tokens;
  try { tokens = JSON.parse(env.COUNCIL_API_TOKENS_JSON || '{}'); } catch { throw new ServiceError('invalid_auth_configuration', 503); }
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens) || !Object.keys(tokens).length) throw new ServiceError('missing_council_tokens', 503);
  for (const [client, secret] of Object.entries(tokens)) {
    if (typeof secret !== 'string' || secret.length < 24) throw new ServiceError('invalid_auth_configuration', 503);
    if (await tokenMatch(request, secret)) return client;
  }
  return false;
}

async function limitRequest(request, env) {
  if (!env.RATE_LIMITER) throw new ServiceError('missing_rate_limit_binding', 503);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const outcome = await env.RATE_LIMITER.limit({ key: `ip:${ip}` });
  if (!outcome.success) throw new ServiceError('rate_limited', 429);
}

async function parseJsonBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY_BYTES) throw new ServiceError('body_too_large', 413);
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) throw new ServiceError('body_too_large', 413);
  try { return JSON.parse(body); }
  catch { throw new ServiceError('invalid_json', 400); }
}

async function verifyWebhook(request, env) {
  if (!env.GITHUB_WEBHOOK_SECRET) throw new ServiceError('missing_webhook_secret', 503);
  const header = request.headers.get('X-Hub-Signature-256') || '';
  if (!/^sha256=[0-9a-f]{64}$/.test(header)) return null;
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY_BYTES) throw new ServiceError('body_too_large', 413);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.GITHUB_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = await crypto.subtle.sign('HMAC', key, raw);
  const given = Uint8Array.from(header.slice(7).match(/.{2}/g), x => parseInt(x, 16));
  if (!compareFixedTime(expected, given)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(raw));
    const digest = await crypto.subtle.digest('SHA-256', raw);
    const fingerprint = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
    return { payload, fingerprint };
  } catch { throw new ServiceError('invalid_json', 400); }
}

function withCors(response, origin, env) {
  const origins = (env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
  if (origin && origins.includes(origin)) {
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type');
    headers.set('Vary', 'Origin');
    return new Response(response.body, { status: response.status, headers });
  }
  return response;
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  await limitRequest(request, env);
  if (request.method === 'POST' && path === `${API}/webhooks/github`) {
    const verified = await verifyWebhook(request, env);
    if (!verified) throw new ServiceError('invalid_webhook_signature', 401);
    const { payload, fingerprint } = verified;
    if (request.headers.get('X-GitHub-Event') !== 'push' || payload.ref !== `refs/heads/${env.GITHUB_REF || 'main'}` || payload.repository?.full_name?.toLowerCase() !== normalizeGithubRepo(env.GITHUB_REPO).toLowerCase()) return json({ ignored: true }, 202);
    if (!FULL_SHA.test(payload.after || '')) throw new ServiceError('invalid_webhook_revision', 400);
    const result = await coordinateRefresh(env, payload.after, fingerprint);
    return json({ refreshed: !result.duplicate, duplicate: result.duplicate, repo_sha: result.repo_sha, published_skills: result.published_skills });
  }
  assertCredentialScopes(env);
  if (request.method === 'POST' && path === `${API}/invalidate`) {
    if (!await authenticate(request, env, true)) throw new ServiceError('unauthorized', 401);
    const body = await parseJsonBody(request);
    if (!FULL_SHA.test(body?.repo_sha || '')) throw new ServiceError('invalid_revision', 400);
    const { snapshot } = await coordinateRefresh(env, body.repo_sha);
    return json({ refreshed: true, repo_sha: snapshot.repo_sha, published_skills: Object.keys(snapshot.skills).length });
  }
  // Dedicated, optional server-to-server read capability for FCR. It is not a
  // council token and grants no acceptance, skill body, validation, or admin access.
  const fcrReadToken = env.FCR_DISTRIBUTION_CLIENT_TOKEN;
  const fcrInventoryOnly = request.method === 'GET'
    && path === `${API}/skills`
    && typeof fcrReadToken === 'string'
    && fcrReadToken.length >= 24
    && !/\s/.test(fcrReadToken)
    && await tokenMatch(request, fcrReadToken);
  if (!fcrInventoryOnly && !await authenticate(request, env)) throw new ServiceError('unauthorized', 401);
  if (request.method === 'GET' && (path === `${API}/skills` || path === `${API}/acceptance` || path.endsWith('/latest'))) {
    const { snapshot, stale } = await currentSnapshot(env);
    const headers = stale ? { 'X-Distribution-State': 'stale', 'X-Served-Repo-SHA': snapshot.repo_sha } : { 'X-Distribution-State': 'current' };
    if (path === `${API}/skills`) return json(skillList(snapshot), 200, { headers });
    if (path === `${API}/acceptance`) return json(snapshot.acceptance, 200, { headers });
    const m = /^\/api\/v1\/skills\/([a-z0-9-]+)\/latest$/.exec(path);
    if (!m) throw new ServiceError('not_found', 404);
    const skill = snapshot.skills[m[1]];
    if (!skill) throw new ServiceError('skill_not_found', 404);
    return json({ ...skill, kernel_status: snapshot.acceptance.kernel.status, stale }, 200, { headers });
  }
  const pinned = /^\/api\/v1\/skills\/([a-z0-9-]+)\/(sha|version)\/([A-Za-z0-9.\-]+)$/.exec(path);
  if (request.method === 'GET' && pinned) {
    const [, name, mode, selector] = pinned;
    if (!SKILL_NAME.test(name)) throw new ServiceError('invalid_skill_identity', 400);
    let snapshot;
    if (mode === 'sha') {
      if (!FULL_SHA.test(selector)) throw new ServiceError('invalid_revision', 400);
      snapshot = await loadSnapshot(env, selector);
    } else {
      if (!/^\d+(?:\.\d+){0,3}$/.test(selector)) throw new ServiceError('invalid_version', 400);
      ({ snapshot } = await coordinatorRequest(env, '/version', { name, version: selector }));
      await applySnapshotAuthority(env, snapshot);
    }
    const skill = snapshot.skills[name];
    if (!skill) throw new ServiceError('skill_not_found', 404);
    if (skill.repo_sha !== snapshot.repo_sha) throw new ServiceError('invalid_cached_revision', 503);
    return json({ ...skill, pinned: true });
  }
  if (request.method === 'POST' && path === `${API}/validate`) {
    const body = await parseJsonBody(request);
    if (!body || typeof body.skill_name !== 'string' || !SKILL_NAME.test(body.skill_name)) throw new ServiceError('invalid_skill_identity', 400);
    const { snapshot, stale } = await currentSnapshot(env);
    if (stale) {
      return json({ valid: false, stale: true, skill: body.skill_name, repo_sha: snapshot.repo_sha, kernel_status: snapshot.acceptance.kernel.status, checks: [{ check: 'snapshot_freshness', result: 'fail' }] }, 503, {
        headers: { 'X-Distribution-State': 'stale', 'X-Served-Repo-SHA': snapshot.repo_sha }
      });
    }
    const skill = snapshot.skills[body.skill_name];
    if (!skill) throw new ServiceError('skill_not_found', 404);
    const checks = [];
    function compare(check, passes) { checks.push({ check, result: passes ? 'pass' : 'fail' }); }
    compare('name_matches', skill.name === body.skill_name);
    if (body.expected_status !== undefined) compare('status_matches', skill.status === body.expected_status);
    if (body.expected_triggers !== undefined) {
      if (!Array.isArray(body.expected_triggers) || !body.expected_triggers.every(x => typeof x === 'string')) throw new ServiceError('invalid_triggers', 400);
      compare('triggers_exact_set', body.expected_triggers.length === skill.triggers.length && new Set(body.expected_triggers).size === body.expected_triggers.length && body.expected_triggers.every(x => skill.triggers.includes(x)));
    }
    if (body.kernel_binding_required) compare('kernel_boundary_contract', skill.name !== 'juss-os' && skill.validation.checks.some(x => x.name === 'law_binding_exists' && x.result === 'pass'));
    if (body.skill_name === 'juss-af-skills-pack') compare('no_generic_ultrathink', !skill.triggers.some(t => t.toLowerCase() === '/ultrathink'));
    return json({ valid: checks.every(c => c.result === 'pass'), stale: false, skill: skill.name, repo_sha: snapshot.repo_sha, kernel_status: snapshot.acceptance.kernel.status, checks }, 200, { headers: { 'X-Distribution-State': 'current' } });
  }
  throw new ServiceError('not_found', 404);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    try { return withCors(await route(request, env), origin, env); }
    catch (error) {
      const code = error instanceof ServiceError ? error.code : 'internal_error';
      const status = error instanceof ServiceError ? error.status : 500;
      console.error('distribution request failure', code, error.details || null);
      return withCors(json({ error: code }, status), origin, env);
    }
  },
  async scheduled(_event, env) {
    try { await coordinateRefresh(env); }
    catch (error) { console.error('distribution scheduled refresh failed', error.code || 'internal_error', error.details || null); }
  }
};
