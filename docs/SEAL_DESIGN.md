# Ed25519 Asymmetric Approval Seal Design

## 1. Motivation
The legacy approval seal uses HMAC-SHA256 (`v1-hmac`) with a symmetric key stored locally in `signing.key` (or `$SHIPSHOW_SIGNING_KEY`). This presents two core security limitations:
1. **No verification without secret material**: Verifying approvals (e.g., in CI or by collaborators) requires access to the private signing secret.
2. **Reviewer identity ambiguity**: The seal binds reviewed content and timestamp, but reviewer identity is not cryptographically bound to an asymmetric key identity.

The `v2-ed25519` design upgrades ShipShow approval seals to asymmetric cryptography using Ed25519 (RFC 8032) while preserving backward compatibility for legacy `v1-hmac` storyboards and adding strict downgrade prevention.

---

## 2. Key Storage and Formats

### 2.1 Private Key (`reviewer.ed25519`)
- **Default location**: `~/.shipshow/reviewer.ed25519` (or `$SHIPSHOW_KEY_DIR/reviewer.ed25519`).
- **Format**: PKCS#8 PEM string (or 32-byte raw private key / hex).
- **Filesystem Permissions**: Strictly hardened using existing `hardenFilePermissions`:
  - Windows: Stripped inherited ACLs, exclusive Full Control `(F)` to current user.
  - POSIX: Mode `0600` (`-rw-------`).

### 2.2 Public Key (`reviewer.pub`)
- **Default location**: `~/.shipshow/reviewer.pub` (or `$SHIPSHOW_KEY_DIR/reviewer.pub`).
- **Format**: SPKI PEM (SubjectPublicKeyInfo) format:
  ```pem
  -----BEGIN PUBLIC KEY-----
  MCowBQYDK2VwAyEA...
  -----END PUBLIC KEY-----
  ```
- **Filesystem Permissions**: Mode `0644` (`-rw-r--r--`).

### 2.3 Key Fingerprint
- The **Key Fingerprint** is the hexadecimal SHA-256 digest of the DER-encoded SPKI public key buffer:
  `fingerprint = sha256(spkiDerBuffer).hex()` (64 hex characters).

### 2.4 Authorized Keys File (`authorized_keys`)
Used by teams and CI to verify approvals without holding private keys.
- **Format**: One entry per line. Blank lines and lines starting with `#` are ignored.
- **Line syntax**: `<fingerprint> <reviewer-label>` OR `<spki-pem-or-base64> <reviewer-label>`:
  ```text
  # ShipShow Authorized Reviewers
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 alice@example.com
  f4c8996fb92427ae41e4649b934ca495991b7852b855e3b0c44298fc1c149afb bob@example.com
  ```

---

## 3. Storyboard Payload & Seal Structure

### 3.1 Storyboard `review_summary` Fields
For a `v2-ed25519` seal, `storyboard.review_summary` contains:
```json
{
  "status": "approved",
  "render_ready": true,
  "reviewed_at": "2026-11-12T15:20:00.000Z",
  "seal_version": "v2-ed25519",
  "reviewer": "alice@example.com",
  "key_fingerprint": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "public_key": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
  "approval_signature": "<128-hex-char Ed25519 signature>"
}
```

### 3.2 Canonical Signed Payload
When computing the Ed25519 signature (`crypto.sign(null, canonicalBytes, privateKey)`):
```json
{
  "schema_version": "1.0.0",
  "tool": { "name": "...", "version": "..." },
  "metadata": { ... },
  "review": {
    "reviewed_at": "2026-11-12T15:20:00.000Z",
    "seal_version": "v2-ed25519",
    "reviewer": "alice@example.com",
    "key_fingerprint": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  },
  "scenes": [ ... ],
  "unresolved_items": [ ... ],
  "warnings": [ ... ],
  "exclusions": [ ... ]
}
```
*Note*: The reviewer string, `key_fingerprint`, and `seal_version` are embedded directly inside `review` in the signed payload. Any tampering with the reviewer name, fingerprint, or seal version invalidates the cryptographic signature.

---

## 4. Verification and Downgrade Protection

### 4.1 Verification Logic
- If `storyboard.review_summary.seal_version === "v2-ed25519"`:
  - Extract public key from `options.publicKey`, `options.authorizedKeys`, or embedded `public_key`.
  - Validate that `sha256(publicKeyDer)` strictly matches `review.key_fingerprint`.
  - Reconstruct the canonical signed payload and verify the Ed25519 signature using `crypto.verify`.
- If `storyboard.review_summary.seal_version === "v1-hmac"` (or omitted on legacy storyboards):
  - If `--authorized-keys` or `--require-reviewer` is specified:
    - **FAIL CLOSED**: Reject `v1-hmac` outright with error `DOWNGRADE_ATTACK_REJECTED`.
  - Otherwise:
    - Fallback to legacy HMAC verification using local `signing.key` with a deprecation notice.

### 4.2 Reviewer Authorization
- When `--authorized-keys <path>` is configured:
  - The storyboard's `key_fingerprint` MUST exist in the authorized keys file.
  - The reviewer name in the authorized keys file is the authoritative identity; the storyboard's `reviewer` field is treated as a self-asserted label.
- When `--require-reviewer <id>` is passed:
  - The authorized identity resolved from the key fingerprint MUST match the required reviewer.

---

## 5. Migration: `shipshow reseal`
To migrate existing `v1-hmac` storyboards without re-running full planning:
```bash
shipshow reseal <storyboard.json> [--reviewer <id>] [--key-dir <dir>]
```
1. Verifies that the storyboard currently passes `v1-hmac` verification (or existing valid `v2-ed25519`).
2. Checks that no unresolved blockers exist.
3. Signs with the local Ed25519 private key, attaching `seal_version: "v2-ed25519"`, `reviewer`, `key_fingerprint`, and the Ed25519 `approval_signature`.
