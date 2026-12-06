import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { libs } from '@waves/waves-transactions';

// Post-quantum Waves node compatibility (FIPS 204 ML-DSA-87 / Dilithium).
//
// The node replaced Curve25519/Ed25519 with ML-DSA-87:
//   - public key  : 2592 bytes (rho || t1)
//   - signature   : 4627 bytes
//   - private key seed: 32 bytes = SHA-256(seed)
// Address derivation is unchanged: base58([1, chainId, secureHash(pk)[0:20], checksum[0:4]])
// where secureHash = keccak256(blake2b256(x)).
//
// This class mirrors the @waves/signer API (transfer/invoke/alias/getBalance/login) so the
// rest of the wallet keeps working, but signs with ML-DSA and uses the 2592-byte public key.

const NODE_URL = 'http://localhost:6869';

const TX_TYPE = {
    TRANSFER: 4,
    ALIAS: 10,
    INVOKE_SCRIPT: 16,
} as const;

function normalizeAssetId(assetId: any): string | null {
    assetId = assetId || null;
    return assetId === 'WAVES' ? null : assetId;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
        out.set(a, offset);
        offset += a.length;
    }
    return out;
}

function shortBytes(len: number): Uint8Array {
    return Uint8Array.from([(len >> 8) & 0xff, len & 0xff]);
}

interface TxParams {
    amount?: number;
    recipient?: string;
    assetId?: string;
    feeAssetId?: string;
    fee?: number;
    attachment?: string;
    alias?: string;
    dApp?: string;
    call?: { function: string; args?: any[] };
    payment?: Array<{ assetId: string; amount: number }>;
    timestamp?: number;
}

export class PqSigner {
    public address: string;
    public publicKey: string;

    private chainId: number;
    private keyPair: { secretKey: Uint8Array; publicKey: Uint8Array };

    constructor(seed: string, chainId: number = 55) {
        this.chainId = chainId;

        // The node's genesis generator derives accounts from a 15-word seed-text via
        // Wallet.generateNewAccount(utf8(seedText), nonce=0):
        //   accountSeed  = keccak256(blake2b256([nonce(4) + utf8(seedText)]))
        //   keygen seed  = sha256(accountSeed)
        //   publicKey    = ML-DSA keygen(keygen seed)
        const seedBytes = libs.crypto.stringToBytes(seed);
        const withNonce = concatBytes(Uint8Array.from([0, 0, 0, 0]), seedBytes);
        const accountSeed = libs.crypto.keccak(libs.crypto.blake2b(withNonce));
        const xi = libs.crypto.sha256(accountSeed);
        this.keyPair = ml_dsa87.keygen(xi);

        this.publicKey = libs.crypto.base58Encode(this.keyPair.publicKey);
        this.address = libs.crypto.base58Encode(
            libs.crypto.buildAddress(this.keyPair.publicKey, chainId)
        );
    }

    login(): Promise<{ address: string; publicKey: string }> {
        return Promise.resolve({ address: this.address, publicKey: this.publicKey });
    }

    transfer(params: TxParams) {
        return this.makeTx('transfer', params);
    }

    invoke(params: TxParams) {
        return this.makeTx('invoke', params);
    }

    alias(params: TxParams) {
        return this.makeTx('alias', params);
    }

    async getBalance(): Promise<Array<{ assetId: string; amount: string; [k: string]: any }>> {
        const [waves, assets] = await Promise.all([
            this.get(`/addresses/balance/details/${this.address}`),
            this.get(`/assets/balance/${this.address}`),
        ]);

        const wavesBalance = {
            assetId: 'WAVES',
            assetName: 'Waves',
            decimals: 8,
            amount: String(waves.available),
        };

        const assetBalances = (assets.balances || []).map((b: any) => ({
            assetId: b.assetId,
            assetName: b.issueTransaction ? b.issueTransaction.name : undefined,
            decimals: b.issueTransaction ? b.issueTransaction.decimals : undefined,
            amount: String(b.balance),
        }));

        return [wavesBalance, ...assetBalances];
    }

    private makeTx(kind: 'transfer' | 'invoke' | 'alias', params: TxParams) {
        const self = this;
        return {
            broadcast: async (): Promise<any[]> => {
                const tx = self.buildTx(kind, params);
                const body = libs.marshall.binary.serializeTx(tx);
                const signature = ml_dsa87.sign(body, self.keyPair.secretKey, { extraEntropy: false });
                tx.proofs = [libs.crypto.base58Encode(signature)];
                tx.id = self.txId(kind, tx, body);
                const result = await self.post('/transactions/broadcast', tx);
                return [result];
            },
        };
    }

    private buildTx(kind: 'transfer' | 'invoke' | 'alias', params: TxParams): any {
        const common = {
            senderPublicKey: this.publicKey,
            timestamp: params.timestamp || Date.now(),
        };

        if (kind === 'transfer') {
            return {
                type: TX_TYPE.TRANSFER,
                version: 2,
                ...common,
                assetId: normalizeAssetId(params.assetId),
                feeAssetId: normalizeAssetId(params.feeAssetId),
                amount: params.amount,
                fee: params.fee || 100000,
                recipient: params.recipient,
                attachment: params.attachment || '',
            };
        }

        if (kind === 'alias') {
            return {
                type: TX_TYPE.ALIAS,
                version: 2,
                ...common,
                alias: params.alias,
                chainId: this.chainId,
                fee: params.fee || 100000,
            };
        }

        // invoke script (binary v1)
        return {
            type: TX_TYPE.INVOKE_SCRIPT,
            version: 1,
            chainId: this.chainId,
            senderPublicKey: this.publicKey,
            timestamp: params.timestamp || Date.now(),
            dApp: params.dApp,
            call: params.call ? { function: params.call.function, args: params.call.args || [] } : null,
            payment: (params.payment || []).map((p) => ({
                amount: p.amount,
                assetId: normalizeAssetId(p.assetId),
            })),
            fee: params.fee || 500000,
            feeAssetId: normalizeAssetId(params.feeAssetId),
        };
    }

    private txId(kind: 'transfer' | 'invoke' | 'alias', tx: any, body: Uint8Array): string {
        if (kind === 'alias') {
            // Legacy Waves alias id: blake2b256([type] + alias.bytes)
            const aliasNameBytes = libs.crypto.stringToBytes(tx.alias);
            const aliasBytes = concatBytes(
                Uint8Array.from([2]),
                Uint8Array.from([this.chainId]),
                shortBytes(aliasNameBytes.length),
                aliasNameBytes
            );
            return libs.crypto.base58Encode(
                libs.crypto.blake2b(concatBytes(Uint8Array.from([TX_TYPE.ALIAS]), aliasBytes))
            );
        }
        return libs.crypto.base58Encode(libs.crypto.blake2b(body));
    }

    private async get(url: string): Promise<any> {
        const resp = await fetch(NODE_URL + url);
        if (!resp.ok) {
            const err: any = new Error(resp.statusText);
            err.error = resp.status;
            throw err;
        }
        return resp.json();
    }

    private async post(url: string, body: any): Promise<any> {
        const resp = await fetch(NODE_URL + url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            const err: any = new Error(data.message || resp.statusText);
            err.error = data.error;
            throw err;
        }
        return data;
    }
}
