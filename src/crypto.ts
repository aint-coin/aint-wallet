// Minimal, quantum-safe crypto for the wallet.
// Replaces @waves/ts-lib-crypto, which pulled unused Curve25519/Ed25519 and RSA
// implementations into the bundle. Everything here is symmetric (SHA-256,
// BLAKE2b, Keccak, AES) plus base58 — no Shor-breakable primitives.

import { sha256 } from '@noble/hashes/sha2.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex, utf8ToBytes, concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { cbc } from '@noble/ciphers/aes.js';
import { seedWordsList } from './seed-words';

export function stringToBytes(str: string): Uint8Array {
    return utf8ToBytes(str);
}

// ---- base58 (Bitcoin alphabet) ----
const B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58_MAP = (() => {
    const m = new Int16Array(128).fill(-1);
    for (let i = 0; i < B58_ALPHABET.length; i++) m[B58_ALPHABET.charCodeAt(i)] = i;
    return m;
})();

export function base58Encode(input: Uint8Array): string {
    const digits: number[] = [0];
    for (let i = 0; i < input.length; i++) {
        let carry = input[i];
        for (let j = 0; j < digits.length; j++) {
            carry += digits[j] << 8;
            digits[j] = carry % 58;
            carry = (carry / 58) | 0;
        }
        while (carry > 0) {
            digits.push(carry % 58);
            carry = (carry / 58) | 0;
        }
    }
    let str = '';
    for (let i = 0; i < input.length && input[i] === 0; i++) str += '1';
    for (let i = digits.length - 1; i >= 0; i--) str += B58_ALPHABET[digits[i]];
    return str;
}

export function base58Decode(input: string): Uint8Array {
    const bytes: number[] = [];
    for (let i = 0; i < input.length; i++) {
        const d = B58_MAP[input.charCodeAt(i)];
        if (d === -1) throw new Error(`There is no character "${input[i]}" in the Base58 sequence!`);
        let carry = d;
        for (let j = 0; j < bytes.length; j++) {
            carry += bytes[j] * 58;
            bytes[j] = carry & 0xff;
            carry >>= 8;
        }
        while (carry > 0) {
            bytes.push(carry & 0xff);
            carry >>= 8;
        }
    }
    let zeros = 0;
    while (zeros < input.length && input[zeros] === '1') zeros++;
    const out = new Uint8Array(zeros + bytes.length);
    for (let i = 0; i < bytes.length; i++) out[zeros + i] = bytes[bytes.length - 1 - i];
    return out;
}

// ---- hashing (all symmetric) ----
export function keccak(input: Uint8Array): Uint8Array {
    return keccak_256(input);
}

export function blake2b256(input: Uint8Array): Uint8Array {
    return blake2b(input, { dkLen: 32 });
}

export function sha256Bytes(input: Uint8Array): Uint8Array {
    return sha256(input);
}

function secureHash(input: Uint8Array): Uint8Array {
    return keccak_256(blake2b(input, { dkLen: 32 }));
}

// Address = base58([version(1), chainId, secureHash(pk)[0:20], checksum(4)])
export function buildAddress(publicKeyBytes: Uint8Array, chainId: number): Uint8Array {
    const prefix = new Uint8Array([1, chainId]);
    const hashPart = secureHash(publicKeyBytes).slice(0, 20);
    const raw = concatBytes(prefix, hashPart);
    const checksum = secureHash(raw).slice(0, 4);
    return concatBytes(raw, checksum);
}

// ---- random seed (15 BIP39 words) ----
export function randomSeed(): string {
    const words: string[] = [];
    for (let i = 0; i < 15; i++) {
        const r = randomBytes(4);
        const x = ((r[0] << 24) | (r[1] << 16) | (r[2] << 8) | r[3]) >>> 0;
        words.push(seedWordsList[x % seedWordsList.length]);
    }
    return words.join(' ');
}

// ---- seed encryption (AES-256-CBC, compatible with the original wallet format) ----
function base64Encode(bytes: Uint8Array): string {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function base64Decode(str: string): Uint8Array {
    const binary = atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function strengthenPassword(password: string, rounds: number = 5000): string {
    let p = password;
    while (rounds-- > 0) p = bytesToHex(sha256(utf8ToBytes(p)));
    return p;
}

// OpenSSL EVP_BytesToKey (MD5) — kept for backward compatibility with stored seeds.
function evpKdf(passphrase: Uint8Array, salt: Uint8Array, outputLen: number = 48): Uint8Array {
    const passPlusSalt = concatBytes(passphrase, salt);
    const out = new Uint8Array(outputLen);
    let key = new Uint8Array(0);
    let off = 0;
    while (off < outputLen) {
        key = md5(concatBytes(key, passPlusSalt));
        const n = Math.min(key.length, outputLen - off);
        out.set(key.subarray(0, n), off);
        off += n;
    }
    return out;
}

export function encryptSeed(seed: string, password: string, rounds: number = 5000): string {
    const passphrase = strengthenPassword(password, rounds);
    const salt = randomBytes(8);
    const keyIv = evpKdf(utf8ToBytes(passphrase), salt);
    const cipher = cbc(keyIv.slice(0, 32), keyIv.slice(32, 48));
    const encrypted = cipher.encrypt(utf8ToBytes(seed));
    return base64Encode(concatBytes(utf8ToBytes('Salted__'), salt, encrypted));
}

export function decryptSeed(encryptedSeed: string, password: string, rounds: number = 5000): string {
    const passphrase = strengthenPassword(password, rounds);
    const encBytes = base64Decode(encryptedSeed);
    const salt = encBytes.slice(8, 16);
    const keyIv = evpKdf(utf8ToBytes(passphrase), salt);
    const cipher = cbc(keyIv.slice(0, 32), keyIv.slice(32, 48));
    const decrypted = cipher.decrypt(encBytes.slice(16));
    return new TextDecoder().decode(decrypted);
}

