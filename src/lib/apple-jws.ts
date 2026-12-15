/**
 * 애플이 서명한 글(JWS) 확인 — StoreKit 2 거래(jwsRepresentation)·App Store 서버 알림(signedPayload) (서버 전용).
 *
 * 바깥 라이브러리 없이 node:crypto 로, 애플 공식 라이브러리(app-store-server-library)와 같은 순서로 본다.
 *   ① 머리글: alg = ES256, x5c 인증서 3장(잎 · 중간 · 뿌리)
 *   ② 뿌리 = 애플 Root CA - G3 — 우리가 박아 둔 인증서와 바이트까지 같아야 한다
 *   ③ 잎은 중간이, 중간은 뿌리가 서명했나 + 애플 표시(OID): 잎 1.2.840.113635.100.6.11.1 · 중간 1.2.840.113635.100.6.2.1
 *   ④ 서명한 날(signedDate, 없으면 지금)에 세 장 모두 유효 기간 안
 *   ⑤ 잎의 공개 키로 서명 확인(ES256 — r||s 64바이트)
 * 온라인 폐기 확인(OCSP)은 하지 않는다(애플 라이브러리에서도 끌 수 있는 단계).
 *
 * 꾸민 글은 ②·③·⑤ 에서 걸린다 — 애플의 비밀 키 없이는 이 셋을 함께 맞출 수 없다.
 * 시험(apple-jws.test.ts)은 openssl 로 만든 가짜 인증서 사슬을 roots 로 넣어 돌린다.
 * 상대 경로만 쓴다 — node --test 가 @/ 별칭을 못 읽는다.
 */
import { X509Certificate, verify as cryptoVerify } from "node:crypto";

/**
 * 애플 Root CA - G3 (https://www.apple.com/certificateauthority/AppleRootCA-G3.cer, 2014-04-30 ~ 2039-04-30)
 * SHA-256 지문 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79
 */
export const APPLE_ROOT_CA_G3_PEM = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;

export const APPLE_ROOT_CA_G3_SHA256 =
  "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";

/** 애플 표시(OID) — DER 로 적힌 모양 그대로(06 0A …) */
const OID_LEAF = Buffer.from("060a2a864886f76364060b01", "hex"); // 1.2.840.113635.100.6.11.1
const OID_INTERMEDIATE = Buffer.from("060a2a864886f76364060201", "hex"); // 1.2.840.113635.100.6.2.1

/** 서명 글 길이 상한 — 애플 거래 JWS 는 보통 5~7천 자(인증서 셋이 머리에 든다) */
export const APPLE_JWS_MAX = 20_000;
/** 애플 서버 알림(signedPayload) 상한 — 안에 거래·갱신 JWS 가 하나씩 더 들어 2만 자를 넘는다 */
export const APPLE_NOTIFICATION_MAX = 100_000;

export type AppleJwsCode = "format" | "alg" | "chain" | "root" | "oid" | "expired" | "signature";

export class AppleJwsError extends Error {
  readonly code: AppleJwsCode;
  constructor(code: AppleJwsCode) {
    super(`apple-jws:${code}`);
    this.name = "AppleJwsError";
    this.code = code;
  }
}

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function jsonPart(s: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(b64urlDecode(s).toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function partsOf(jws: unknown, max = APPLE_JWS_MAX): [string, string, string] | null {
  if (typeof jws !== "string" || jws.length < 20 || jws.length > max) return null;
  const parts = jws.split(".");
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return null;
  return parts as [string, string, string];
}

/**
 * 서명을 보지 않고 내용만 읽는다 — **믿으면 안 된다.** 로컬 시험(Xcode) 거래인지 보고 바로 답할 때만 쓴다
 * (Xcode 거래는 애플이 아니라 Mac 이 서명해 ② 에서 늘 걸린다).
 */
export function peekJwsPayload(jws: unknown): Record<string, unknown> | null {
  const parts = partsOf(jws);
  return parts ? jsonPart(parts[1]) : null;
}

/**
 * 인증서 기간 안인가 — validFrom/validTo 글("Apr 30 18:19:06 2014 GMT")을 읽는다.
 * validFromDate 는 새 Node(22.10+)에만 있어 쓰지 않는다(서버 Node 가 낮으면 모든 확인이 실패한다). 못 읽으면 밖으로 본다.
 */
function within(c: X509Certificate, at: number): boolean {
  const from = Date.parse(c.validFrom);
  const to = Date.parse(c.validTo);
  return Number.isFinite(from) && Number.isFinite(to) && at >= from && at <= to;
}

/**
 * 애플 서명 확인 → 내용(payload). 맞지 않으면 AppleJwsError.
 * roots: 믿는 뿌리 인증서(PEM) — 시험만 바꾼다. now: 서명한 날이 없을 때 쓰는 지금(시험이 고정한다).
 * maxLength: 글 길이 상한(기본 APPLE_JWS_MAX — 애플 서버 알림은 APPLE_NOTIFICATION_MAX).
 */
export function verifyAppleJws(
  jws: unknown,
  opts: { roots?: readonly string[]; now?: number; maxLength?: number } = {},
): Record<string, unknown> {
  const parts = partsOf(jws, opts.maxLength);
  if (!parts) throw new AppleJwsError("format");
  const header = jsonPart(parts[0]);
  const payload = jsonPart(parts[1]);
  if (!header || !payload) throw new AppleJwsError("format");
  if (header.alg !== "ES256") throw new AppleJwsError("alg");

  const x5c = header.x5c;
  if (!Array.isArray(x5c) || x5c.length !== 3 || !x5c.every((c) => typeof c === "string" && c.length < 8000)) {
    throw new AppleJwsError("chain");
  }
  let leaf: X509Certificate, mid: X509Certificate, root: X509Certificate;
  try {
    [leaf, mid, root] = x5c.map((c: string) => new X509Certificate(Buffer.from(c, "base64")));
  } catch {
    throw new AppleJwsError("chain");
  }

  const trusted = (opts.roots ?? [APPLE_ROOT_CA_G3_PEM]).map((p) => new X509Certificate(p));
  if (!trusted.some((t) => t.raw.equals(root.raw))) throw new AppleJwsError("root");

  const linked =
    mid.ca &&
    !leaf.ca &&
    leaf.checkIssued(mid) &&
    mid.checkIssued(root) &&
    leaf.verify(mid.publicKey) &&
    mid.verify(root.publicKey) &&
    root.verify(root.publicKey);
  if (!linked) throw new AppleJwsError("chain");
  if (!leaf.raw.includes(OID_LEAF) || !mid.raw.includes(OID_INTERMEDIATE)) throw new AppleJwsError("oid");

  const signedDate = typeof payload.signedDate === "number" && Number.isFinite(payload.signedDate) ? payload.signedDate : null;
  const at = signedDate ?? opts.now ?? Date.now();
  if (![leaf, mid, root].every((c) => within(c, at))) throw new AppleJwsError("expired");

  const sig = b64urlDecode(parts[2]);
  if (sig.length !== 64) throw new AppleJwsError("signature");
  const ok = cryptoVerify(
    "sha256",
    Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
    { key: leaf.publicKey, dsaEncoding: "ieee-p1363" },
    sig,
  );
  if (!ok) throw new AppleJwsError("signature");
  return payload;
}
