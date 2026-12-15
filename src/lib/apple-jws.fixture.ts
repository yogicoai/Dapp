/**
 * 시험용 가짜 애플 인증서 사슬(뿌리 → 중간 → 잎)과 그 사슬로 서명한 JWS — apple-jws.test · app-store-server.test 가 쓴다.
 * openssl 로 그때그때 만든다(키를 저장소에 두지 않는다). openssl 이 없으면 null — 시험이 건너뛴다.
 * 파일 이름이 .test.ts 가 아니라 시험 목록(src/lib/*.test.ts)에는 따로 잡히지 않는다.
 */
import { execFileSync } from "node:child_process";
import { X509Certificate, sign as cryptoSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type JwsOptions = { leaf?: string; key?: string; alg?: string; x5c?: string[] };

export type FakeAppleChain = {
  root: string;
  mid: string;
  leaf: string;
  leafKey: string;
  /** 애플 표시(OID)가 없는 잎 */
  bareLeaf: string;
  bareLeafKey: string;
  makeJws(payload: Record<string, unknown>, o?: JwsOptions): string;
  cleanup(): void;
};

export const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
export const der = (pem: string) => new X509Certificate(pem).raw.toString("base64");

export function makeFakeAppleChain(): FakeAppleChain | null {
  try {
    execFileSync("openssl", ["version"], { stdio: "pipe" });
  } catch {
    return null;
  }
  const dir = mkdtempSync(join(tmpdir(), "apple-jws-"));
  const openssl = (args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  writeFileSync(join(dir, "mid.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n1.2.840.113635.100.6.2.1=DER:05:00\n");
  writeFileSync(join(dir, "leaf.ext"), "basicConstraints=critical,CA:FALSE\n1.2.840.113635.100.6.11.1=DER:05:00\n");
  writeFileSync(join(dir, "bare.ext"), "basicConstraints=critical,CA:FALSE\n");
  openssl(["ecparam", "-name", "secp384r1", "-genkey", "-noout", "-out", "root.key"]);
  openssl(["req", "-x509", "-new", "-key", "root.key", "-subj", "/CN=Test Root", "-days", "3650", "-out", "root.pem",
    "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign"]);
  openssl(["ecparam", "-name", "secp384r1", "-genkey", "-noout", "-out", "mid.key"]);
  openssl(["req", "-new", "-key", "mid.key", "-subj", "/CN=Test WWDR", "-out", "mid.csr"]);
  openssl(["x509", "-req", "-in", "mid.csr", "-CA", "root.pem", "-CAkey", "root.key", "-CAcreateserial", "-days", "3650",
    "-out", "mid.pem", "-extfile", "mid.ext"]);
  for (const [name, ext] of [["leaf", "leaf.ext"], ["bare", "bare.ext"]]) {
    openssl(["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", `${name}.key`]);
    openssl(["req", "-new", "-key", `${name}.key`, "-subj", `/CN=Test ${name}`, "-out", `${name}.csr`]);
    openssl(["x509", "-req", "-in", `${name}.csr`, "-CA", "mid.pem", "-CAkey", "mid.key", "-CAcreateserial", "-days", "3650",
      "-out", `${name}.pem`, "-extfile", ext]);
  }
  const read = (f: string) => readFileSync(join(dir, f), "utf8");
  const root = read("root.pem");
  const mid = read("mid.pem");
  const leaf = read("leaf.pem");
  const leafKey = read("leaf.key");
  return {
    root,
    mid,
    leaf,
    leafKey,
    bareLeaf: read("bare.pem"),
    bareLeafKey: read("bare.key"),
    makeJws(payload, o = {}) {
      const header = { alg: o.alg ?? "ES256", x5c: o.x5c ?? [der(o.leaf ?? leaf), der(mid), der(root)] };
      const h = b64url(JSON.stringify(header));
      const p = b64url(JSON.stringify(payload));
      const sig = cryptoSign("sha256", Buffer.from(`${h}.${p}`), { key: o.key ?? leafKey, dsaEncoding: "ieee-p1363" });
      return `${h}.${p}.${b64url(sig)}`;
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
