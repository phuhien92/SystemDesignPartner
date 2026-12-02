import { createPublicKey, createVerify, type JsonWebKey } from "node:crypto";
import { ChatgptPlanError } from "./errors";

export type Jwks = { keys: Array<JsonWebKey & { kid?: string; use?: string }> };

export type IdTokenClaims = {
  sub: string;
  email?: string;
  iss: string;
  aud: string | string[];
  exp: number;
  nonce?: string;
};

export type IdTokenExpectations = {
  jwks: Jwks;
  issuer: string;
  /** The issued client id, never dynamic_agent_client. */
  audience: string;
  nonce: string;
  nowSeconds: number;
};

function reject(reason: string): never {
  throw new ChatgptPlanError("sign-in-failed", `ChatGPT sign-in could not be verified (${reason}).`);
}

function decodeSegment<T>(segment: string): T {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as T;
  } catch {
    return reject("malformed token");
  }
}

export function verifyIdToken(idToken: string, expected: IdTokenExpectations): IdTokenClaims {
  const parts = idToken.split(".");
  if (parts.length !== 3) reject("malformed token");
  const [headerPart, payloadPart, signaturePart] = parts;

  const header = decodeSegment<{ alg?: string; kid?: string }>(headerPart);
  // RS256 is the only algorithm accepted; refusing "none" and symmetric algorithms
  // keeps a forged token from choosing its own verification method.
  if (header.alg !== "RS256") reject("unsupported signing algorithm");

  const jwk = expected.jwks.keys.find(
    (key) => key.kty === "RSA" && key.kid === header.kid && (!key.use || key.use === "sig"),
  );
  if (!jwk) reject("unknown signing key");

  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${headerPart}.${payloadPart}`);
  const signatureOk = verifier.verify(
    createPublicKey({ key: jwk, format: "jwk" }),
    Buffer.from(signaturePart, "base64url"),
  );
  if (!signatureOk) reject("bad signature");

  const claims = decodeSegment<IdTokenClaims>(payloadPart);
  if (claims.iss !== expected.issuer) reject("wrong issuer");
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(expected.audience)) reject("wrong audience");
  if (typeof claims.exp !== "number" || claims.exp <= expected.nowSeconds) reject("expired");
  if (claims.nonce !== expected.nonce) reject("wrong nonce");
  if (typeof claims.sub !== "string" || !claims.sub) reject("missing subject");
  return claims;
}
