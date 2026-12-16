import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { createServerApp } from '../serverApp.ts';
import {
  AI_PROTOCOL_VERSION,
  AI_SERVICE_NAME,
  redactSecrets,
  verifyFirebaseIdToken,
} from '../serverSecurity.ts';
import {
  nextUserGeminiKeyOnAuthChange,
  postProtectedAiRequest,
  resolveAiBackendTarget,
  verifyAiBackendCapabilities,
} from '../src/services/aiBackendClient.ts';
import { analyzeProductPhoto, lookupProductByBarcode } from '../src/services/barcodeService.ts';
import {
  FORMAT_UPC_A,
  getBarcodeLookupCandidates,
  normalizeScannedBarcode,
} from '../src/services/barcodeNormalizer.ts';
import { parseBulkText, parsePriceNumber } from '../src/services/csvPriceBookParser.ts';
import { resolveProductDocId } from '../src/services/ledgerService.ts';

const FAKE_USER_KEY_A = 'TEST_SYNTHETIC_GEMINI_KEY_ALICE_0001';
const FAKE_USER_KEY_B = 'TEST_SYNTHETIC_GEMINI_KEY_BOB_0002';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function withServer(
  app: ReturnType<typeof createServerApp>,
  fn: (baseUrl: string) => Promise<void>
) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('RS256 Firebase ID token verification validates signature, claims, and expiry', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const now = 1_765_000_000;
  const signJwt = (payloadOverrides: Record<string, unknown> = {}) => {
    const header = base64Url(JSON.stringify({ alg: 'RS256', kid: 'kid-test-1' }));
    const payload = base64Url(
      JSON.stringify({
        aud: 'hi-ai-system',
        iss: 'https://securetoken.google.com/hi-ai-system',
        sub: 'uid-alice-123',
        email: 'alice@example.com',
        iat: now - 10,
        auth_time: now - 10,
        exp: now + 3600,
        ...payloadOverrides,
      })
    );
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    signer.end();
    const sig = base64Url(signer.sign(privateKey));
    return `${header}.${payload}.${sig}`;
  };

  const fetchCerts = async () => ({ 'kid-test-1': publicKey });

  const verified = await verifyFirebaseIdToken(signJwt(), 'hi-ai-system', {
    fetchCerts,
    nowSec: now,
  });
  assert.equal(verified.uid, 'uid-alice-123');
  assert.equal(verified.email, 'alice@example.com');

  await assert.rejects(() =>
    verifyFirebaseIdToken(signJwt({ exp: now - 1 }), 'hi-ai-system', { fetchCerts, nowSec: now })
  );
  await assert.rejects(() =>
    verifyFirebaseIdToken(signJwt({ aud: 'other-project' }), 'hi-ai-system', {
      fetchCerts,
      nowSec: now,
    })
  );
});

test('Server blocks missing token, missing user key, and never falls back to env key', async () => {
  const prevEnvKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'TEST_ENV_KEY_SHOULD_NEVER_BE_USED_999';

  let geminiCalled = 0;
  const app = createServerApp({
    firebaseProjectId: 'hi-ai-system',
    verifyToken: async (token) => {
      if (token === 'valid-token-alice') return { uid: 'uid-alice' };
      throw new Error('invalid token');
    },
    createGeminiClient: () => ({
      models: {
        generateContent: async () => {
          geminiCalled += 1;
          return { text: '{"found":true,"name":"Test","unitPrice":1000}' };
        },
      },
    }),
    fetchOpenDb: async () => ({ found: false }),
  });

  try {
    await withServer(app, async (baseUrl) => {
      // 1. Capabilities check without auth/key
      const capRes = await fetch(`${baseUrl}/api/ai-capabilities`);
      assert.equal(capRes.status, 200);
      const capJson = (await capRes.json()) as Record<string, unknown>;
      assert.equal(capJson.service, AI_SERVICE_NAME);
      assert.equal(capJson.protocolVersion, AI_PROTOCOL_VERSION);
      assert.equal(capJson.usesSharedOperatorKey, false);
      assert.equal(capJson.requiresFirebaseAuth, true);
      assert.equal(capJson.requiresUserGeminiKey, true);

      // 2. Missing auth token -> 401
      const noAuthRes = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Gemini-Api-Key': FAKE_USER_KEY_A,
        },
        body: JSON.stringify({ barcode: '8801043014809' }),
      });
      assert.equal(noAuthRes.status, 401);
      assert.equal(geminiCalled, 0);

      // 3. Valid token but missing user key -> 400 (NO fallback to process.env.GEMINI_API_KEY)
      const noKeyRes = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token-alice',
        },
        body: JSON.stringify({ barcode: '8801043014809' }),
      });
      assert.equal(noKeyRes.status, 400);
      assert.equal(geminiCalled, 0);

      // 4. Image analysis without key -> 400
      const imgNoKeyRes = await fetch(`${baseUrl}/api/ai/analyze-product-image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token-alice',
        },
        body: JSON.stringify({ imageBase64: 'ZmFrZQ==', mimeType: 'image/jpeg' }),
      });
      assert.equal(imgNoKeyRes.status, 400);
      assert.equal(geminiCalled, 0);
    });
  } finally {
    if (prevEnvKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnvKey;
  }
});

test('Rate limiting, per-user AI cache isolation, CORS restriction, and secret redaction', async () => {
  const seenKeys: string[] = [];
  const app = createServerApp({
    firebaseProjectId: 'hi-ai-system',
    isProd: true,
    allowedCorsOrigins: 'https://allowed-user.github.io',
    rateLimitMax: 2,
    rateLimitWindowMs: 60_000,
    verifyToken: async (token) => {
      if (token === 'token-alice') return { uid: 'uid-alice' };
      if (token === 'token-bob') return { uid: 'uid-bob' };
      throw new Error('bad token');
    },
    createGeminiClient: (apiKey) => {
      seenKeys.push(apiKey);
      return {
        models: {
          generateContent: async () => {
            if (apiKey === FAKE_USER_KEY_B) {
              throw new Error(`API_KEY_INVALID for key ${FAKE_USER_KEY_B}`);
            }
            return {
              text: '```json\n{"found":true,"name":"테스트상품","brand":"브랜드","category":"식품","spec":"100g","unitPrice":1500}\n```',
            };
          },
        },
      };
    },
    fetchOpenDb: async () => ({ found: false }),
  });

  await withServer(app, async (baseUrl) => {
    // Disallowed Origin -> 403
    const badCors = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-alice',
        'X-Gemini-Api-Key': FAKE_USER_KEY_A,
      },
      body: JSON.stringify({ barcode: '8801111111111' }),
    });
    assert.equal(badCors.status, 403);

    // Allowed GitHub Pages origin -> exact origin echoed, never '*'
    const aliceRes1 = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
      method: 'POST',
      headers: {
        Origin: 'https://allowed-user.github.io',
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-alice',
        'X-Gemini-Api-Key': FAKE_USER_KEY_A,
      },
      body: JSON.stringify({ barcode: '8801111111111' }),
    });
    assert.equal(aliceRes1.status, 200);
    assert.equal(aliceRes1.headers.get('access-control-allow-origin'), 'https://allowed-user.github.io');

    // Bob queries SAME barcode: must NOT get Alice's cached AI result, uses Bob's key & error is redacted
    const bobRes = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-bob',
        'X-Gemini-Api-Key': FAKE_USER_KEY_B,
      },
      body: JSON.stringify({ barcode: '8801111111111' }),
    });
    assert.equal(bobRes.status, 401);
    const bobText = await bobRes.text();
    assert.equal(bobText.includes(FAKE_USER_KEY_B), false);
    assert.deepEqual(seenKeys, [FAKE_USER_KEY_A, FAKE_USER_KEY_B]);

    // Free lookup endpoint after Alice's AI call must NOT leak Alice's AI result
    const freeRes = await fetch(`${baseUrl}/api/lookup-barcode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ barcode: '8801111111111' }),
    });
    assert.equal(freeRes.status, 200);
    const freeData = (await freeRes.json()) as { found: boolean; source: string };
    assert.equal(freeData.found, false);
    assert.equal(freeData.source, 'manual');

    // Alice 2nd request (different barcode) succeeds, 3rd request hits rate limit 429
    const aliceRes2 = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-alice',
        'X-Gemini-Api-Key': FAKE_USER_KEY_A,
      },
      body: JSON.stringify({ barcode: '8802222222222' }),
    });
    assert.equal(aliceRes2.status, 200);

    const aliceRes3 = await fetch(`${baseUrl}/api/ai/lookup-barcode`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-alice',
        'X-Gemini-Api-Key': FAKE_USER_KEY_A,
      },
      body: JSON.stringify({ barcode: '8803333333333' }),
    });
    assert.equal(aliceRes3.status, 429);
    assert.ok(aliceRes3.headers.get('retry-after'));
  });

  // Redact utility strips synthetic and AIza-style keys
  const redacted = redactSecrets(`Failed with AIzaSyDummyTestKey1234567890 and ${FAKE_USER_KEY_A}`, FAKE_USER_KEY_A);
  assert.equal(redacted.includes('AIzaSyDummyTestKey'), false);
  assert.equal(redacted.includes(FAKE_USER_KEY_A), false);
});

test('Client never sends key to GitHub Pages static host or unverified backend, and clears key on logout/account switch', async () => {
  let networkCalls = 0;
  const trackingFetch: typeof fetch = async () => {
    networkCalls += 1;
    return new Response('<html>404</html>', {
      status: 404,
      headers: { 'content-type': 'text/html' },
    });
  };

  // 1. GitHub Pages with no VITE_AI_BACKEND_URL -> blocked BEFORE any fetch
  const ghTarget = resolveAiBackendTarget({
    envBackendUrl: '',
    currentHostname: 'yahgong.github.io',
    currentProtocol: 'https:',
  });
  assert.equal(ghTarget.trustedTarget, false);

  const ghVerification = await verifyAiBackendCapabilities(trackingFetch, ghTarget);
  assert.equal(ghVerification.status, 'static_no_backend');
  assert.equal(networkCalls, 0);

  // Attempting protected AI request with static verification must fail locally with 0 fetch calls
  await assert.rejects(() =>
    postProtectedAiRequest({
      endpoint: '/api/ai/lookup-barcode',
      verification: ghVerification,
      idToken: 'valid-token',
      userGeminiKey: FAKE_USER_KEY_A,
      body: { barcode: '8801043014809' },
      fetchFn: trackingFetch,
    })
  );
  assert.equal(networkCalls, 0);

  // 2. Non-HTTPS remote backend URL is rejected before any fetch
  const httpTarget = resolveAiBackendTarget({
    envBackendUrl: 'http://my-backend.example.com',
    currentHostname: 'yahgong.github.io',
    currentProtocol: 'https:',
  });
  assert.equal(httpTarget.trustedTarget, false);
  assert.equal(httpTarget.reason, 'insecure_backend_url');

  // 3. Old backend returning usesSharedOperatorKey: true or old protocol fails capability check
  const oldServerVerification = await verifyAiBackendCapabilities(
    async () =>
      new Response(
        JSON.stringify({
          service: AI_SERVICE_NAME,
          protocolVersion: 'legacy-v0',
          aiEnabled: true,
          requiresFirebaseAuth: true,
          requiresUserGeminiKey: true,
          usesSharedOperatorKey: true,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
    { trustedTarget: true, baseUrl: 'https://trusted-api.example.com' }
  );
  assert.equal(oldServerVerification.status, 'protocol_mismatch');

  await assert.rejects(() =>
    analyzeProductPhoto('ZmFrZQ==', 'image/jpeg', {
      aiVerification: oldServerVerification,
      idToken: 'token-alice',
      userGeminiKey: FAKE_USER_KEY_A,
      fetchFn: trackingFetch,
    })
  );
  assert.equal(networkCalls, 0);

  // 4. Logout & Google account switch wipe in-memory key
  assert.equal(nextUserGeminiKeyOnAuthChange(FAKE_USER_KEY_A, 'uid-a', null), '');
  assert.equal(nextUserGeminiKeyOnAuthChange(FAKE_USER_KEY_A, 'uid-a', 'uid-b'), '');
  assert.equal(nextUserGeminiKeyOnAuthChange(FAKE_USER_KEY_A, 'uid-a', 'uid-a'), FAKE_USER_KEY_A);

  // 5. Free lookup on GitHub Pages still works without key or login
  const freeResult = await lookupProductByBarcode('8801043014809', null, {
    useAi: false,
    aiVerification: ghVerification,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          status: 1,
          product: { product_name_ko: '신라면', brands: '농심', quantity: '120g' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });
  assert.equal(freeResult.found, true);
  assert.equal(freeResult.name, '신라면');
  assert.equal(freeResult.source, 'openfoodfacts');
});

test('Barcode normalizer restores leading zero when UPC-A omits EAN-13 leading 0', () => {
  // 0 013227318162 scanned as UPC-A (12 digits: 013227318162) -> 0013227318162
  assert.equal(normalizeScannedBarcode('013227318162', FORMAT_UPC_A), '0013227318162');
  // Manual spaced entry "0 013227318162"
  assert.equal(normalizeScannedBarcode('0 013227318162'), '0013227318162');
  // Already 13-digit EAN-13 stays unchanged
  assert.equal(normalizeScannedBarcode('0013227318162', 9), '0013227318162');
  // Non-UPC-A 12-digit barcode (e.g., CODE_128 = 5) is NOT prefixed with 0
  assert.equal(normalizeScannedBarcode('013227318162', 5), '013227318162');
  // Lookup candidates cover both 13-digit and 12-digit forms
  assert.deepEqual(getBarcodeLookupCandidates('0013227318162'), [
    '0013227318162',
    '013227318162',
  ]);
});

test('Cretec export CSV separates productCode from barcode across all 234 rows with Firestore-safe fields', () => {
  const csvPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/_______2026-09-18_2026-12-16_673ab879.csv'
  );
  const rawCsv = fs.readFileSync(csvPath, 'utf8');
  const rows = parseBulkText(rawCsv);

  assert.equal(rows.length, 234);

  // Row 1: 상품코드 stored in productCode, barcode stays empty (not misclassified as barcode)
  assert.deepEqual(rows[0], {
    barcode: '',
    productCode: 'C 522-0326',
    name: '4날SDS MAX비트',
    brand: '태양파워',
    category: '공구/자재',
    spec: '17.5-320',
    purchasePrice: 24004,
    supplier: '크레텍',
    salePrice: 35300,
    customer: '',
  });
  assert.equal(resolveProductDocId(rows[0].barcode, rows[0].productCode), 'PC_C522-0326');

  // Row 12: multi-pack item uses 공급단가 (7475), NOT 공급가격 (74750)
  const gasTorch = rows.find((r) => r.productCode === 'C 137-0049');
  assert.ok(gasTorch);
  assert.equal(gasTorch.barcode, '');
  assert.equal(gasTorch.name, '가스토치(다목적)');
  assert.equal(gasTorch.purchasePrice, 7475);
  assert.equal(gasTorch.salePrice, 11500);

  // Row 15: quoted field containing comma
  const grease = rows.find((r) => r.productCode === 'C 118-2462');
  assert.ok(grease);
  assert.equal(grease.spec, 'SB-CG400(400CC,SB-TGG500D포함 범용)');
  assert.equal(grease.purchasePrice, 5472);

  // Row 25: doubled quotes inside quoted CSV field
  const shackle = rows.find((r) => r.productCode === 'C 520-7732');
  assert.ok(shackle);
  assert.equal(shackle.spec, '19mm (3/4")');

  // Hybrid CSV with both 바코드 and 상품코드 keeps both separated
  const hybridRows = parseBulkText(
    '바코드,상품코드,품명,공급단가,표준가격\n8801234567890,C 522-0326,4날SDS MAX비트,24004,35300'
  );
  assert.equal(hybridRows.length, 1);
  assert.equal(hybridRows[0].barcode, '8801234567890');
  assert.equal(hybridRows[0].productCode, 'C 522-0326');
  assert.equal(resolveProductDocId(hybridRows[0].barcode, hybridRows[0].productCode), '8801234567890');

  // Verify Firestore rules constraints across all 234 rows
  for (const row of rows) {
    assert.equal(row.barcode, '');
    assert.match(row.productCode, /^[a-zA-Z0-9 _-]{1,64}$/);
    const docId = resolveProductDocId(row.barcode, row.productCode);
    assert.match(docId, /^PC_[a-zA-Z0-9_-]{1,61}$/);
    assert.ok(row.name.length >= 1 && row.name.length <= 120);
    assert.ok((row.brand ?? '').length <= 80);
    assert.ok((row.spec ?? '').length <= 80);
    assert.ok((row.category ?? '').length <= 60);
    assert.ok((row.supplier ?? '').length <= 80);
    assert.ok((row.customer ?? '').length <= 80);
    assert.ok(row.purchasePrice >= 0 && row.salePrice >= 0);
  }

  // Price parsing handles commas, currency units, and decimals cleanly
  assert.equal(parsePriceNumber('24,004.00'), 24004);
  assert.equal(parsePriceNumber('7,475원'), 7475);

  // Cretec code lookup normalization supports spaced, hyphenated, compact, and lowercase variants
  assert.equal(normalizeScannedBarcode('C 522-0326'), 'C522-0326');
  assert.ok(getBarcodeLookupCandidates('C5220326').includes('C522-0326'));
  assert.ok(getBarcodeLookupCandidates('c522-0326').includes('C522-0326'));
  assert.ok(getBarcodeLookupCandidates('C522-0326').includes('C5220326'));
});


